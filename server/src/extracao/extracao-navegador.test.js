import assert from "node:assert/strict";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { deflateSync } from "node:zlib";
import { after, before, describe, it } from "node:test";

/**
 * A extração de ponta a ponta, com o Chrome de verdade, contra um site de exemplo
 * servido nesta máquina: a API do painel, a leitura das páginas, as imagens, os
 * documentos e o material que o motor Claude recebe. Nada sai da máquina. Onde
 * não há Chrome (o CI), fica de fora.
 */

const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "painel-extracao-"));
process.env.PANEL_DATA_DIR = dataDir;
process.env.PANEL_ACCESS_TOKEN = "";
process.env.PREVIEW_WATCH_INTERVAL_MS = "0";

const { acharNavegador } = await import("../copia/servico.js");
const { aguardarExtracoes, usarDependenciasDaExtracao } = await import("./servico.js");
const { createApp } = await import("../app.js");
const { pacoteDoMaterial } = await import("../engines/claude/material.js");
const { getLocalProject } = await import("../store/local-projects.js");
const { resumoDaExtracao } = await import("./servico.js");

const executavel = acharNavegador();

/** Um PNG de verdade, de uma cor só, no tamanho pedido. */
function png(largura, altura) {
  const tabela = new Int32Array(256).map((_, n) => {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c;
  });
  const crc = (bytes) => {
    let c = -1;
    for (const byte of bytes) c = tabela[(c ^ byte) & 0xff] ^ (c >>> 8);
    return (c ^ -1) >>> 0;
  };
  const pedaco = (tipo, dados) => {
    const tamanho = Buffer.alloc(4);
    tamanho.writeUInt32BE(dados.length);
    const corpo = Buffer.concat([Buffer.from(tipo, "latin1"), dados]);
    const soma = Buffer.alloc(4);
    soma.writeUInt32BE(crc(corpo));
    return Buffer.concat([tamanho, corpo, soma]);
  };
  const cabecalho = Buffer.alloc(13);
  cabecalho.writeUInt32BE(largura, 0);
  cabecalho.writeUInt32BE(altura, 4);
  cabecalho[8] = 8;
  cabecalho[9] = 2;
  const linha = Buffer.concat([Buffer.from([0]), Buffer.alloc(largura * 3, 0x80)]);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pedaco("IHDR", cabecalho),
    pedaco("IDAT", deflateSync(Buffer.concat(Array.from({ length: altura }, () => linha)))),
    pedaco("IEND", Buffer.alloc(0)),
  ]);
}

/** O site de exemplo: cabeçalho com logo e menu, conteúdo com foto em srcset, foto preguiçosa, acordeão, botão, formulário e rodapé. */
function criarOriginal() {
  /** @type {Array<{ metodo: string, caminho: string }>} */
  const pedidos = [];
  const pagina = (titulo, corpo) => `<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8"><title>${titulo} — Exemplo</title>
<meta name="description" content="Limpeza de estofados em Joinville.">
<link rel="apple-touch-icon" sizes="180x180" href="/img/icone.png">
<style>body{font-family:Georgia,serif;margin:0;background:#fafafa}h1{font-family:Arial,sans-serif}.btn{background:#123456;color:#ffffff;padding:8px}</style>
</head><body>
<header class="site-header"><a href="/" class="logo"><img src="/img/marca.png" alt="Exemplo Limpeza"></a>
<nav><ul>
<li><a href="/">Início</a></li>
<li><a href="/sobre/">Sobre</a></li>
<li><a href="#">Serviços</a><ul><li><a href="/servicos/limpeza/">Limpeza</a></li></ul></li>
</ul></nav></header>
<main>${corpo}</main>
<footer><p>Rua das Flores, 100 — Joinville</p><p><a href="tel:+554733334444">(47) 3333-4444</a> · <a href="https://www.instagram.com/exemplo/">Instagram</a></p>
<img src="/img/seta.png" width="16" height="16" alt=""></footer>
<div class="cookie-notice">Usamos cookies para melhorar sua experiência.</div>
</body></html>`;
  const servidor = http.createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://local");
    pedidos.push({ metodo: req.method ?? "", caminho: url.pathname });
    const responder = (status, tipo, corpo) => {
      res.writeHead(status, { "Content-Type": tipo });
      res.end(corpo);
    };
    if (req.method !== "GET") return responder(405, "text/plain", "não");
    switch (url.pathname) {
      case "/":
        return responder(200, "text/html; charset=utf-8", pagina("Início", `<h1>Bem-vindo à Exemplo</h1>
<p>Limpamos <strong>sofás</strong> e colchões há 20 anos.</p>
<img src="/img/fachada-300x150.png" srcset="/img/fachada-300x150.png 300w, /img/fachada.png 600w" alt="Fachada da loja">
<div class="faq"><button aria-expanded="false">Abre aos sábados?</button><div style="display:none"><p>Atendemos aos sábados até o meio-dia.</p></div></div>
<div style="height:1600px"></div>
<img class="lazy" data-src="/img/equipe.png" alt="Nossa equipe">
<div class="wrap"><a class="btn" href="https://wa.me/5547999998888">Fale no WhatsApp</a></div>
<p><a href="/cardapio.pdf">Tabela de preços</a></p>
<form method="post"><label for="n">Nome</label><input id="n" name="n" required><input type="email" placeholder="Seu e-mail"><button>Enviar</button></form>
<script>new IntersectionObserver((e,o)=>{if(e[0].isIntersecting){const i=document.querySelector("img.lazy");i.src=i.dataset.src;o.disconnect()}}).observe(document.querySelector("img.lazy"))</script>`));
      case "/sobre/":
        return responder(200, "text/html; charset=utf-8", pagina("Sobre", "<h1>Sobre nós</h1><p>Empresa familiar fundada em 2005.</p><ul><li>Equipe treinada</li><li>Produtos certificados</li></ul>"));
      case "/servicos/limpeza/":
        return responder(200, "text/html; charset=utf-8", pagina("Limpeza", '<h1>Limpeza de sofá</h1><section style="background-image:url(/img/sofa.png);height:300px"><p>Seu sofá como novo.</p></section>'));
      case "/img/fachada.png":
        return responder(200, "image/png", png(600, 300));
      case "/img/fachada-300x150.png":
        return responder(200, "image/png", png(300, 150));
      case "/img/equipe.png":
        return responder(200, "image/png", png(400, 300));
      case "/img/sofa.png":
        return responder(200, "image/png", png(800, 400));
      case "/img/marca.png":
        return responder(200, "image/png", png(240, 80));
      case "/img/icone.png":
        return responder(200, "image/png", png(180, 180));
      case "/img/seta.png":
        return responder(200, "image/png", png(16, 16));
      case "/cardapio.pdf":
        return responder(200, "application/pdf", Buffer.from("%PDF-1.4\n%%EOF\n"));
      default:
        return responder(404, "text/html", "<h1>404</h1>");
    }
  });
  return {
    pedidos,
    subir: () =>
      new Promise((pronto) => {
        servidor.listen(0, "127.0.0.1", () => {
          const endereco = servidor.address();
          pronto(typeof endereco === "object" && endereco ? endereco.port : 0);
        });
      }),
    fechar: () =>
      new Promise((pronto) => {
        servidor.closeAllConnections?.();
        servidor.close(() => pronto(undefined));
      }),
  };
}

describe("a extração de conteúdo de ponta a ponta", { skip: !executavel && "sem Chrome nesta máquina" }, () => {
  const original = criarOriginal();
  let porta = 0;
  let painel;
  let api = "";

  const pedir = async (metodo, caminho, corpo) => {
    const resposta = await fetch(`${api}${caminho}`, {
      method: metodo,
      headers: corpo ? { "Content-Type": "application/json" } : {},
      body: corpo ? JSON.stringify(corpo) : undefined,
    });
    const texto = await resposta.text();
    return { status: resposta.status, corpo: texto ? JSON.parse(texto) : null };
  };

  before(async () => {
    porta = /** @type {number} */ (await original.subir());
    usarDependenciasDaExtracao({ permitirRedeLocal: true });
    const app = createApp();
    await new Promise((pronto) => {
      painel = app.listen(0, "127.0.0.1", () => pronto(undefined));
    });
    api = `http://127.0.0.1:${painel.address().port}`;
  });

  after(async () => {
    await aguardarExtracoes();
    await original.fechar();
    painel.closeAllConnections?.();
    await new Promise((pronto) => painel.close(() => pronto(undefined)));
    await fs.rm(dataDir, { recursive: true, force: true, maxRetries: 3 }).catch(() => undefined);
  });

  let projeto = "";
  let conteudo = "";
  /** @type {Record<string, any>} */
  let extracao = {};
  const ler = (relativo) => fs.readFile(path.join(conteudo, ...relativo.split("/")), "utf8");

  it("recusa endereço vazio sem mudar o projeto", async () => {
    const criado = await pedir("POST", "/api/projects", { name: "exemplo.com.br", kind: "site" });
    assert.equal(criado.status, 201);
    projeto = criado.corpo.project.id;
    conteudo = path.join(dataDir, "projetos", projeto, "conteudo-do-site");

    const invalido = await pedir("POST", `/api/projects/${projeto}/extraction`, { url: "" });
    assert.equal(invalido.status, 400);
    assert.equal((await pedir("GET", `/api/projects/${projeto}/extraction`)).corpo.extraction, null);
  });

  it("extrai em segundo plano, e a tela acompanha", async () => {
    const pedido = await pedir("POST", `/api/projects/${projeto}/extraction`, { url: `http://localhost:${porta}/` });
    assert.equal(pedido.status, 202, JSON.stringify(pedido.corpo));
    assert.equal(pedido.corpo.extraction.state, "running");

    const segundo = await pedir("POST", `/api/projects/${projeto}/extraction`, { url: `http://localhost:${porta}/` });
    assert.equal(segundo.status, 409, "um site de cada vez");

    await aguardarExtracoes(240_000);
    extracao = (await pedir("GET", `/api/projects/${projeto}/extraction`)).corpo.extraction;
    assert.equal(extracao.state, "done", extracao.error);
  });

  it("só leu: nenhum pedido além de GET chegou ao site", () => {
    assert.deepEqual(original.pedidos.filter((pedido) => pedido.metodo !== "GET"), []);
  });

  it("guarda uma página por arquivo, a entrada primeiro e o menu na ordem", async () => {
    assert.deepEqual(
      extracao.report.paginas.map((pagina) => pagina.arquivo),
      ["paginas/01-inicio.md", "paginas/02-sobre.md", "paginas/03-servicos-limpeza.md"],
    );
    const inicio = await ler("paginas/01-inicio.md");
    assert.match(inicio, /^# Bem-vindo à Exemplo/);
    assert.match(inicio, /Limpamos sofás e colchões há 20 anos\./);
    assert.match(inicio, /!\[Fachada da loja\]\(\.\.\/imagens\/fachada\.png\)/, "a maior versão do srcset");
    assert.match(inicio, /!\[Nossa equipe\]\(\.\.\/imagens\/equipe\.png\)/, "a foto preguiçosa");
    assert.match(inicio, /Atendemos aos sábados até o meio-dia\./, "o texto escondido do acordeão");
    assert.match(inicio, /\[Botão: Fale no WhatsApp\]\(https:\/\/wa\.me\/5547999998888\)/);
    assert.match(inicio, /\*\*Formulário\*\* — campos Nome \(obrigatório\), Seu e-mail; botão “Enviar”\./);
    assert.doesNotMatch(inicio, /Rua das Flores/, "o rodapé fica no comum.md");
    assert.doesNotMatch(inicio, /cookies/i, "o aviso de cookies não é conteúdo");

    const limpeza = await ler("paginas/03-servicos-limpeza.md");
    assert.match(limpeza, /!\[\]\(\.\.\/imagens\/sofa\.png\) \*\(foto de fundo da seção\)\*/);
  });

  it("guarda o que se repete uma vez só, com o menu apontando para os arquivos", async () => {
    const comum = await ler("comum.md");
    assert.match(comum, /- Serviços\n {2}- Limpeza → `paginas\/03-servicos-limpeza\.md`/);
    assert.match(comum, /Rua das Flores, 100 — Joinville/);
  });

  it("baixa as imagens que contam, sem os ícones de enfeite", async () => {
    const imagens = (await fs.readdir(path.join(conteudo, "imagens"))).sort();
    assert.deepEqual(imagens, ["equipe.png", "fachada.png", "icone-do-site.png", "logo-marca.png", "sofa.png"]);
    assert.equal(extracao.report.logo, "logo-marca.png");
    assert.equal(extracao.report.imagensPequenas, 1);
    const inventario = await ler("imagens.md");
    assert.match(inventario, /\| `imagens\/fachada\.png` \| Fachada da loja \| 600 × 300 \| `paginas\/01-inicio\.md` \|/);
    assert.ok(extracao.samples.some((amostra) => amostra.name === "fachada.png"));
  });

  it("baixa os documentos e resume contatos, cores e fontes no LEIA-PRIMEIRO", async () => {
    assert.deepEqual(await fs.readdir(path.join(conteudo, "documentos")), ["cardapio.pdf"]);
    const leia = await ler("LEIA-PRIMEIRO.md");
    assert.match(leia, /^# Conteúdo extraído de localhost/);
    assert.match(leia, /3 páginas · 5 imagens · 1 documento/);
    assert.match(leia, /- Telefone: \(47\) 3333-4444/);
    assert.match(leia, /- WhatsApp: \(47\) 99999-8888/);
    assert.match(leia, /- Instagram: https:\/\/www\.instagram\.com\/exemplo/);
    assert.match(leia, /Botões: fundo #123456, texto #ffffff/);
    assert.match(leia, /Fontes: títulos em Arial; texto em Georgia/);
    assert.match(leia, /`documentos\/cardapio\.pdf` — “Tabela de preços”/);
  });

  it("vira material do motor Claude, todo recomendado", async () => {
    const pacote = await pacoteDoMaterial(projeto);
    const doConteudo = pacote.files.filter((arquivo) => arquivo.folder?.startsWith("conteudo-do-site"));
    assert.ok(doConteudo.length >= 12, `${doConteudo.length} arquivos`);
    assert.deepEqual(doConteudo.filter((arquivo) => !arquivo.recommended).map((arquivo) => arquivo.name), []);
  });

  // A lista inteira pede o Drive; o resumo que ela leva é este.
  it("a lista de projetos recebe o resumo da extração", async () => {
    assert.deepEqual(resumoDaExtracao(/** @type {any} */ (await getLocalProject(projeto))), { state: "done", url: `http://localhost:${porta}/`, pages: 3, images: 5 });
  });
});
