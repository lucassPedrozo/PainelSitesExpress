import assert from "node:assert/strict";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";

/**
 * A cópia de ponta a ponta, com o Chrome de verdade, contra um site de exemplo
 * servido nesta máquina: a API do painel, a captura, a comparação e o envio ao
 * GitHub (de mentira). Nada sai da máquina. Onde não há Chrome (o CI), fica de fora.
 */

const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "painel-copia-"));
process.env.PANEL_DATA_DIR = dataDir;
process.env.PANEL_ACCESS_TOKEN = "";
process.env.PREVIEW_WATCH_INTERVAL_MS = "0";

const { acharNavegador, aguardarCopias, usarDependenciasDaCopia } = await import("./servico.js");
const { createApp } = await import("../app.js");
const { walkFiles } = await import("../local/storage.js");

const executavel = acharNavegador();

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAYAAACNMs+9AAAAFUlEQVR42mNkYPhfz0AEYBxVSF+FAAhKDveksOjmAAAAAElFTkSuQmCC",
  "base64",
);

/** O site de exemplo: duas páginas, imagem preguiçosa, fonte em CSS, config em script e um formulário. */
function criarOriginal() {
  /** @type {Array<{ metodo: string, caminho: string }>} */
  const pedidos = [];
  let porta = 0;
  const pagina = (titulo, corpo) => `<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8"><title>${titulo}</title>
<link rel="canonical" href="http://localhost:${porta}/">
<meta property="og:image" content="http://localhost:${porta}/og.png">
<link rel="stylesheet" href="/css/site.css?ver=3">
<script>window.cfg={"assets":"http:\\/\\/localhost:${porta}\\/js\\/","ajax":"http://localhost:${porta}/wp-admin/admin-ajax.php"};</script>
<script src="/js/app.js?ver=3" defer></script>
</head><body>
<nav><a href="/">Início</a> <a href="http://localhost:${porta}/sobre/">Sobre</a> <a href="/wp-admin/">Painel</a> <a href="/tabela.pdf">Tabela</a> <a href="https://externo.example/">Fora</a></nav>
${corpo}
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
        return responder(200, "text/html; charset=utf-8", pagina("Início", `<h1>Bem-vindo</h1><div style="height:1500px"></div>
<img class="lazy" data-src="/img/depois.png" width="100" height="100" alt="">
<form method="post" name="Orçamento"><input name="n"><button>Enviar</button></form>`));
      case "/sobre/":
        return responder(200, "text/html; charset=utf-8", pagina("Sobre", '<h1>Sobre nós</h1><img src="/img/foto.png" srcset="/img/foto.png 1x, /img/foto-2x.png 2x" alt="">'));
      case "/sobre":
        res.writeHead(301, { Location: "/sobre/" });
        return res.end();
      case "/css/site.css":
        return responder(200, "text/css", `@font-face{font-family:F;src:url(../fonts/f.woff2) format("woff2")}
body{margin:0;font-family:sans-serif;background:#fff url(/img/fundo.png) repeat}
a:hover{background:url(/img/hover.png)}`);
      case "/js/app.js":
        return responder(200, "text/javascript", `window.addEventListener("DOMContentLoaded",()=>{
const s=document.createElement("script");s.src=window.cfg.assets+"extra.js";document.head.append(s);
const i=document.querySelector("img.lazy");if(!i)return;
new IntersectionObserver((e,o)=>{if(e[0].isIntersecting){i.src=i.dataset.src;o.disconnect()}}).observe(i)});`);
      case "/js/extra.js":
        return responder(200, "text/javascript", `document.documentElement.dataset.extra="ok";`);
      case "/og.png":
      case "/img/depois.png":
      case "/img/foto.png":
      case "/img/foto-2x.png":
      case "/img/fundo.png":
      case "/img/hover.png":
        return responder(200, "image/png", PNG);
      case "/fonts/f.woff2":
        return responder(200, "font/woff2", Buffer.from("fonte"));
      case "/tabela.pdf":
        return responder(200, "application/pdf", Buffer.from("%PDF-1.4"));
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
          porta = typeof endereco === "object" && endereco ? endereco.port : 0;
          pronto(porta);
        });
      }),
    fechar: () =>
      new Promise((pronto) => {
        servidor.closeAllConnections?.();
        servidor.close(() => pronto(undefined));
      }),
  };
}

describe("a cópia de ponta a ponta", { skip: !executavel && "sem Chrome nesta máquina" }, () => {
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
    usarDependenciasDaCopia({ permitirRedeLocal: true });
    const app = createApp();
    await new Promise((pronto) => {
      painel = app.listen(0, "127.0.0.1", () => pronto(undefined));
    });
    api = `http://127.0.0.1:${painel.address().port}`;
  });

  after(async () => {
    await aguardarCopias();
    await original.fechar();
    painel.closeAllConnections?.();
    await new Promise((pronto) => painel.close(() => pronto(undefined)));
    await fs.rm(dataDir, { recursive: true, force: true, maxRetries: 3 }).catch(() => undefined);
  });

  let projeto = "";
  let site = "";
  /** @type {Record<string, any>} */
  let copia = {};

  it("recusa endereço sem site e não muda o projeto", async () => {
    const criado = await pedir("POST", "/api/projects", { name: "copia.com.br", kind: "site" });
    assert.equal(criado.status, 201);
    projeto = criado.corpo.project.id;
    site = path.join(dataDir, "projetos", projeto, "site");

    const invalido = await pedir("POST", `/api/projects/${projeto}/copy`, { url: "" });
    assert.equal(invalido.status, 400);
    assert.match(invalido.corpo.error, /Informe o endereço/);
  });

  it("copia pelo endereço, em segundo plano, e a tela acompanha", async () => {
    const pedido = await pedir("POST", `/api/projects/${projeto}/copy`, { url: `http://localhost:${porta}/` });
    assert.equal(pedido.status, 202, JSON.stringify(pedido.corpo));
    assert.equal(pedido.corpo.copy.state, "running");

    const segundo = await pedir("POST", `/api/projects/${projeto}/copy`, { url: `http://localhost:${porta}/` });
    assert.equal(segundo.status, 409, "um site de cada vez");

    await aguardarCopias(240_000);
    copia = (await pedir("GET", `/api/projects/${projeto}/copy`)).corpo.copy;
    assert.equal(copia.state, "done", copia.error);
  });

  it("só leu: nenhum pedido que não fosse GET ou HEAD chegou ao original", () => {
    const escritas = original.pedidos.filter((pedido) => pedido.metodo !== "GET" && pedido.metodo !== "HEAD");
    assert.deepEqual(escritas, []);
    assert.ok(!original.pedidos.some((pedido) => pedido.caminho.startsWith("/wp-admin")), "o painel do site fica de fora");
  });

  it("trouxe o que o navegador pediu e o que nem chegou a pedir", async () => {
    const arquivos = new Set((await walkFiles(projeto, "site")).map((arquivo) => arquivo.path));
    for (const esperado of [
      "index.html",
      "sobre/index.html",
      "css/site.css",
      "js/app.js",
      "js/extra.js", // pedido só por script, com endereço montado na hora
      "img/depois.png", // preguiçosa
      "img/foto-2x.png", // só no srcset
      "img/hover.png", // só no :hover
      "fonts/f.woff2", // fonte sem uso na tela
      "og.png", // só na meta
      "tabela.pdf", // só no link
    ]) {
      assert.ok(arquivos.has(esperado), `falta ${esperado}; veio ${[...arquivos].join(", ")}`);
    }
    assert.ok(![...arquivos].some((nome) => nome.startsWith("wp-admin")));
  });

  it("os endereços ficaram relativos; o oficial e o de fora, como estavam", async () => {
    const inicio = await fs.readFile(path.join(site, "index.html"), "utf8");
    const interna = await fs.readFile(path.join(site, "sobre", "index.html"), "utf8");
    assert.match(inicio, /href="css\/site\.css"/);
    assert.match(interna, /href="\.\.\/css\/site\.css"/);
    assert.match(inicio, /href="sobre\/"/);
    assert.match(interna, /srcset="\.\.\/img\/foto\.png 1x, \.\.\/img\/foto-2x\.png 2x"/);
    assert.match(inicio, /"assets":"js\\\/"/);
    assert.match(interna, /"assets":"\.\.\\\/js\\\/"/);
    assert.match(inicio, /"ajax":"wp-admin\/admin-ajax\.php"/);
    assert.match(inicio, /rel="canonical" href="http:\/\/localhost:\d+\/"/);
    assert.match(inicio, /href="https:\/\/externo\.example\/"/);
    const css = await fs.readFile(path.join(site, "css", "site.css"), "utf8");
    assert.match(css, /url\("\.\.\/img\/fundo\.png"\)/);
    assert.match(css, /url\("\.\.\/fonts\/f\.woff2"\)/);
  });

  it("mediu a cópia contra o original, e achou igual", () => {
    const { comparison, capture } = copia.report;
    assert.equal(comparison.identica, true, JSON.stringify(comparison, null, 1));
    assert.equal(comparison.fidelidade, 1);
    assert.deepEqual(comparison.dependencias, []);
    assert.deepEqual(comparison.faltando, []);
    assert.equal(comparison.previa.ok, true, "abre também dentro de uma pasta");
    assert.deepEqual(new Set(comparison.telas.map((tela) => tela.dispositivo)), new Set(["computador", "celular"]));
    assert.equal(capture.paginasCopiadas, 2);
    assert.deepEqual(capture.formularios, [{ pagina: "/", nome: "Orçamento", tipo: "envio" }]);
  });

  it("as telas da comparação abrem pela API", async () => {
    const tela = copia.report.comparison.telas[0];
    const resposta = await fetch(`${api}${tela.imagens.copia}`);
    assert.equal(resposta.status, 200);
    assert.match(resposta.headers.get("content-type") ?? "", /image\/jpeg/);
  });

  it("o site vira uma origem de envio ao GitHub, sem oferecer cada página como outro site", async () => {
    const fontes = (await pedir("GET", `/api/projects/${projeto}/site-sources`)).corpo;
    assert.equal(fontes.sources.length, 1);
    assert.equal(fontes.sources[0].path, "site");
    assert.equal(fontes.sources[0].kind, "static");
  });

  it("copiar de novo troca a pasta, e cancelar deixa tudo como estava", async () => {
    const marca = path.join(site, "arquivo-velho.txt");
    await fs.writeFile(marca, "velho");

    const pedido = await pedir("POST", `/api/projects/${projeto}/copy`, { url: `http://localhost:${porta}/` });
    assert.equal(pedido.status, 202);
    assert.equal((await pedir("DELETE", `/api/projects/${projeto}/copy`)).status, 204);
    await aguardarCopias(120_000);
    assert.equal((await pedir("GET", `/api/projects/${projeto}/copy`)).corpo.copy.state, "canceled");
    assert.equal(await fs.readFile(marca, "utf8"), "velho", "cancelada, nada mudou");
    await assert.rejects(fs.access(path.join(dataDir, "projetos", ".copias", projeto)), "sem sobra de trabalho");
  });

  it("por arquivos: compara o site enviado com o original, e aponta o que difere", async () => {
    const criado = await pedir("POST", "/api/projects", { name: "por-arquivos.com.br", kind: "site" });
    const id = criado.corpo.project.id;
    const enviar = (caminho, conteudo) =>
      fetch(`${api}/api/projects/${id}/files?path=${encodeURIComponent(caminho)}`, {
        method: "PUT",
        headers: { "Content-Type": "application/octet-stream" },
        body: conteudo,
      });
    await enviar("site/index.html", '<!doctype html><html><head><title>Outro</title></head><body style="background:#000"><h1 style="color:#fff">Outro site</h1></body></html>');

    const pedido = await pedir("POST", `/api/projects/${id}/copy`, { origin: "files", sourcePath: "site", url: `http://localhost:${porta}/` });
    assert.equal(pedido.status, 202, JSON.stringify(pedido.corpo));
    await aguardarCopias(120_000);
    const resultado = (await pedir("GET", `/api/projects/${id}/copy`)).corpo.copy;
    assert.equal(resultado.state, "done", resultado.error);
    assert.equal(resultado.report.comparison.identica, false);
    assert.ok(resultado.report.comparison.fidelidade < 0.9);
  });

  it("por arquivos, sem endereço: confere o site e encerra na hora", async () => {
    const criado = await pedir("POST", "/api/projects", { name: "sem-endereco.com.br", kind: "site" });
    const id = criado.corpo.project.id;
    await fetch(`${api}/api/projects/${id}/files?path=${encodeURIComponent("site/index.html")}`, {
      method: "PUT",
      headers: { "Content-Type": "application/octet-stream" },
      body: "<!doctype html><title>x</title>",
    });
    const pedido = await pedir("POST", `/api/projects/${id}/copy`, { origin: "files", sourcePath: "site" });
    assert.equal(pedido.status, 202);
    assert.equal(pedido.corpo.copy.state, "done");
    assert.equal(pedido.corpo.copy.report.comparacaoIndisponivel, "sem-endereco");
  });

  it("site em React: rotas e pedaços carregados na hora vêm juntos, e a prévia em subpasta é avisada", async () => {
    // Como sai um site do Lovable: um HTML só, módulos com caminho absoluto no script,
    // e o servidor entregando o mesmo HTML em qualquer rota.
    let portaDoSpa = 0;
    const pedidos = [];
    const casca = `<!doctype html><html><head><meta charset="utf-8"><title>SPA</title><link rel="stylesheet" href="/assets/index-a1.css"><script type="module" src="/assets/index-b2.js"></script></head><body><div id="root"></div></body></html>`;
    const spa = http.createServer((req, res) => {
      const { pathname } = new URL(req.url ?? "/", "http://local");
      pedidos.push(pathname);
      if (pathname === "/assets/index-a1.css") {
        res.writeHead(200, { "Content-Type": "text/css" });
        return res.end("body{margin:0;background:#fff}h1{color:#123}");
      }
      if (pathname === "/assets/index-b2.js") {
        res.writeHead(200, { "Content-Type": "text/javascript" });
        return res.end(`const r=document.getElementById("root");
const rota=location.pathname.replace(/(.)\\/$/,"$1");
if(rota==="/"){r.innerHTML='<h1>Início</h1><a href="/servicos">Serviços</a><img src="/assets/logo-c3.png" width="50" height="50">'}
else if(rota==="/servicos"){import("/assets/servicos-d4.js").then(m=>{r.innerHTML=m.default})}
else{r.innerHTML="<h1>Página não encontrada</h1>"}`);
      }
      if (pathname === "/assets/servicos-d4.js") {
        res.writeHead(200, { "Content-Type": "text/javascript" });
        return res.end(`export default "<h1>Nossos serviços</h1>";`);
      }
      if (pathname === "/assets/logo-c3.png") {
        res.writeHead(200, { "Content-Type": "image/png" });
        return res.end(PNG);
      }
      res.writeHead(200, { "Content-Type": "text/html" });
      return res.end(casca);
    });
    await new Promise((pronto) => spa.listen(0, "127.0.0.1", () => pronto(undefined)));
    const endereco = spa.address();
    portaDoSpa = typeof endereco === "object" && endereco ? endereco.port : 0;
    try {
      const id = (await pedir("POST", "/api/projects", { name: "spa.com.br", kind: "site" })).corpo.project.id;
      const pedido = await pedir("POST", `/api/projects/${id}/copy`, { url: `http://localhost:${portaDoSpa}/` });
      assert.equal(pedido.status, 202, JSON.stringify(pedido.corpo));
      await aguardarCopias(240_000);
      const resultado = (await pedir("GET", `/api/projects/${id}/copy`)).corpo.copy;
      assert.equal(resultado.state, "done", resultado.error);

      const arquivos = new Set((await walkFiles(id, "site")).map((arquivo) => arquivo.path));
      assert.ok(arquivos.has("servicos/index.html"), "a rota vira página");
      assert.ok(arquivos.has("assets/servicos-d4.js"), "o pedaço carregado só naquela rota vem junto");
      assert.ok(arquivos.has("assets/logo-c3.png"));

      const { comparison } = resultado.report;
      assert.equal(comparison.identica, true, JSON.stringify(comparison, null, 1));
      // Na raiz é igual; numa subpasta, o caminho de rota do próprio script não bate.
      assert.equal(comparison.previa.ok, false, "a prévia em subpasta precisa ser avisada");
    } finally {
      spa.closeAllConnections?.();
      await new Promise((pronto) => spa.close(() => pronto(undefined)));
    }
  });

  it("WordPress em arquivos: recusa e diz o caminho", async () => {
    const criado = await pedir("POST", "/api/projects", { name: "wp.com.br", kind: "site" });
    const id = criado.corpo.project.id;
    await fetch(`${api}/api/projects/${id}/files?path=${encodeURIComponent("site/wp-config.php")}`, {
      method: "PUT",
      headers: { "Content-Type": "application/octet-stream" },
      body: "<?php define('DB_PASSWORD','x');",
    });
    await fetch(`${api}/api/projects/${id}/files?path=${encodeURIComponent("site/index.php")}`, {
      method: "PUT",
      headers: { "Content-Type": "application/octet-stream" },
      body: "<?php",
    });
    const pedido = await pedir("POST", `/api/projects/${id}/copy`, { origin: "files", sourcePath: "site" });
    assert.equal(pedido.status, 422);
    assert.match(pedido.corpo.error, /cópia pelo endereço/);
  });
});
