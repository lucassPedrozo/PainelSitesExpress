import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";
import { semAssinatura, MARCA_SEM_ASSINATURA } from "./assinatura.js";
import { arquivoDaPagina, arquivoDoRecurso, criarRegistroDeArquivos, enderecoRelativo } from "./caminhos.js";
import { chaveDaPagina, classificarLink, deveTrazer, formularioDoServidor, hostsDoSite } from "./captura.js";
import { criarGuardaDeRede, enderecoDaInternet, enderecoDoSite } from "./rede.js";
import { charsetDe, reescreverCss, reescreverHtml, trocarEnderecosNoTexto } from "./reescrita.js";

/** As regras da cópia fiel, sem rede e sem navegador. */

const u = (texto) => new URL(texto);

describe("de um endereço para um arquivo", () => {
  it("a página mantém o caminho do original", () => {
    assert.equal(arquivoDaPagina(u("https://a.com.br/")), "index.html");
    assert.equal(arquivoDaPagina(u("https://a.com.br/sobre/")), "sobre/index.html");
    assert.equal(arquivoDaPagina(u("https://a.com.br/sobre")), "sobre/index.html");
    assert.equal(arquivoDaPagina(u("https://a.com.br/a/b.html")), "a/b.html");
  });

  it("página com query e página .php viram pasta com index.html", () => {
    assert.equal(arquivoDaPagina(u("https://a.com.br/?page_id=12")), "page_id-12/index.html");
    assert.equal(arquivoDaPagina(u("https://a.com.br/contato.php")), "contato-php/index.html");
  });

  it("nada fica com extensão que a hospedagem nova executaria", () => {
    assert.equal(arquivoDoRecurso(u("https://a.com.br/css/estilo.php?v=1"), "text/css"), "css/estilo-php.css");
    assert.equal(arquivoDoRecurso(u("https://a.com.br/x.phtml"), null), "x-phtml.bin");
    assert.equal(arquivoDoRecurso(u("https://a.com.br/.htaccess"), "text/plain"), "_htaccess.txt");
    assert.equal(arquivoDaPagina(u("https://a.com.br/a.asp?x=1")), "a-asp/x-1/index.html");
  });

  it("o que muda o build não vem de um site alheio", () => {
    assert.equal(arquivoDoRecurso(u("https://a.com.br/package.json"), "application/json"), "_package.json");
    assert.equal(arquivoDoRecurso(u("https://a.com.br/vite.config.js"), "text/javascript"), "_vite.config.js");
    assert.equal(arquivoDoRecurso(u("https://a.com.br/.github/workflows/x.yml"), "text/plain"), "_github/workflows/x.yml");
    // Numa subpasta, é só um arquivo.
    assert.equal(arquivoDoRecurso(u("https://a.com.br/lib/package.json"), "application/json"), "lib/package.json");
  });

  it("sem extensão, usa a do tipo que o servidor respondeu", () => {
    assert.equal(arquivoDoRecurso(u("https://fonts.googleapis.com/css2?family=Inter"), "text/css; charset=utf-8", "_externo/fonts.googleapis.com"), "_externo/fonts.googleapis.com/css2.css");
    assert.equal(arquivoDoRecurso(u("https://a.com.br/img/logo"), "image/webp"), "img/logo.webp");
  });

  it("limpa nome que o Windows recusa e sobe de nível o que tentaria sair", () => {
    assert.equal(arquivoDoRecurso(u("https://a.com.br/a%3Ab%7Cc.png"), "image/png"), "a-b-c.png");
    assert.equal(arquivoDoRecurso(u("https://a.com.br/con.png"), "image/png"), "_con.png");
    assert.equal(arquivoDoRecurso(u("https://a.com.br/a/%2e%2e/%2e%2e/b.png"), "image/png"), "b.png");
    assert.equal(arquivoDoRecurso(u("https://a.com.br/a%2F..%2F..%2Fb.png"), "image/png"), "a-..-..-b.png");
  });

  it("arquivos com o mesmo nome: mesmo conteúdo divide, conteúdo diferente ganha sufixo", () => {
    const registro = criarRegistroDeArquivos();
    assert.equal(registro.reservar("x.css", "aaaaaaaaaa").caminho, "x.css");
    assert.equal(registro.reservar("x.css", "aaaaaaaaaa").caminho, "x.css");
    assert.equal(registro.reservar("x.css", "bbbbbbbbbb").caminho, "x-bbbbbbbb.css");
    // Maiúsculas: no Windows seriam o mesmo arquivo.
    assert.equal(registro.reservar("X.CSS", "cccccccccc").caminho, "X-cccccccc.CSS");
  });

  it("o endereço relativo vale em qualquer pasta", () => {
    assert.equal(enderecoRelativo("index.html", "wp/x.png"), "wp/x.png");
    assert.equal(enderecoRelativo("a/b/index.html", "wp/x.png"), "../../wp/x.png");
    assert.equal(enderecoRelativo("index.html", "index.html", "#contato"), "./#contato");
    assert.equal(enderecoRelativo("a/index.html", "index.html"), "../");
    assert.equal(enderecoRelativo("index.html", "sobre/index.html"), "sobre/");
    assert.equal(enderecoRelativo("index.html", "foto de ação.png"), "foto%20de%20a%C3%A7%C3%A3o.png");
  });
});

describe("o que entra na cópia", () => {
  it("www e sem www são o mesmo site", () => {
    assert.deepEqual(hostsDoSite("www.a.com.br"), ["www.a.com.br", "a.com.br"]);
    assert.deepEqual(hostsDoSite("a.com.br"), ["a.com.br", "www.a.com.br"]);
  });

  it("a identidade da página ignora campanha, âncora e barra final", () => {
    assert.equal(chaveDaPagina(u("https://a.com.br/sobre?utm_source=x#topo")), "/sobre/");
    assert.equal(chaveDaPagina(u("https://www.a.com.br/sobre/")), "/sobre/");
    assert.equal(chaveDaPagina(u("https://a.com.br/?page_id=2")), "/?page_id=2");
  });

  it("o painel e o que só existe com o servidor rodando ficam de fora", () => {
    for (const fora of ["/wp-admin/", "/wp-login.php", "/wp-json/x", "/cart/", "/minha-conta/", "/?s=seguro", "/?add-to-cart=3", "/feed/"]) {
      assert.equal(classificarLink(new URL(fora, "https://a.com.br")), "ignorar", fora);
    }
    assert.equal(classificarLink(u("https://a.com.br/sobre/")), "pagina");
    assert.equal(classificarLink(u("https://a.com.br/tabela.pdf")), "arquivo");
    assert.equal(classificarLink(u("https://a.com.br/?page_id=2")), "pagina");
  });

  it("de fora vêm imagem, fonte e biblioteca; script de serviço e medição, não", () => {
    assert.equal(deveTrazer(u("https://a.com.br/x.js"), { doSite: true, ehScript: true }), true);
    assert.equal(deveTrazer(u("https://fonts.gstatic.com/a.woff2"), { doSite: false, ehScript: false }), true);
    assert.equal(deveTrazer(u("https://cdn.jsdelivr.net/npm/x.js"), { doSite: false, ehScript: true }), true);
    assert.equal(deveTrazer(u("https://widget.chat.example/x.js"), { doSite: false, ehScript: true }), false);
    assert.equal(deveTrazer(u("https://www.google-analytics.com/c.gif"), { doSite: false, ehScript: false }), false);
  });

  it("formulário do servidor antigo é apontado; o de outro serviço continua valendo", () => {
    const pagina = u("https://a.com.br/contato/");
    const doSite = (url) => url.hostname === "a.com.br";
    assert.equal(formularioDoServidor({ action: null, method: "post", senha: false }, pagina, doSite), "envio");
    assert.equal(formularioDoServidor({ action: "/?s=", method: "get", senha: false }, pagina, doSite), "busca");
    assert.equal(formularioDoServidor({ action: "/entrar", method: "post", senha: true }, pagina, doSite), "login");
    assert.equal(formularioDoServidor({ action: "https://forms.example/x", method: "post", senha: false }, pagina, doSite), null);
    assert.equal(formularioDoServidor({ action: "mailto:a@a.com", method: "post", senha: false }, pagina, doSite), null);
  });
});

describe("a rede da cópia", () => {
  it("só endereços da internet", () => {
    for (const ip of ["127.0.0.1", "10.0.0.8", "192.168.0.1", "172.16.0.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "::1", "fd00::1", "fe80::1", "::ffff:192.168.0.1"]) {
      assert.equal(enderecoDaInternet(ip), false, ip);
    }
    for (const ip of ["8.8.8.8", "200.160.2.3", "2606:4700:4700::1111", "::ffff:8.8.8.8"]) {
      assert.equal(enderecoDaInternet(ip), true, ip);
    }
  });

  it("a guarda recusa a rede interna, escrita de qualquer jeito", async () => {
    const guarda = criarGuardaDeRede();
    for (const host of ["localhost", "127.0.0.1", "192.168.0.1", "[::1]", "servidor.local", "impressora.lan"]) {
      assert.equal(await guarda.hostPermitido(host), false, host);
    }
  });

  it("o endereço digitado vira URL, ou recusa com a mensagem certa", () => {
    assert.equal(enderecoDoSite("cliente.com.br").href, "https://cliente.com.br/");
    assert.equal(enderecoDoSite(" http://cliente.com.br/a#b ").href, "http://cliente.com.br/a");
    assert.throws(() => enderecoDoSite(""), /Informe o endereço/);
    assert.throws(() => enderecoDoSite("ftp://cliente.com.br"), /http ou https/);
    assert.throws(() => enderecoDoSite("https://x:y@cliente.com.br"), /usuário e senha/);
    assert.throws(() => enderecoDoSite("https://cliente.com.br:3333"), /portas/);
    assert.throws(() => enderecoDoSite("servidor"), /não é válido/);
  });
});

const reescrever = (html, trocas = {}, { pagina = "https://a.com.br/", hosts = ["a.com.br"], charset = "utf-8" } = {}) =>
  reescreverHtml(html, {
    base: new URL(pagina),
    charset,
    hosts,
    trocar: (url) => trocas[url.href] ?? null,
    trocarNoTexto: (url) => trocas[url.href] ?? null,
  });

describe("a reescrita", () => {
  it("só os endereços mudam: o resto do documento fica byte a byte", () => {
    const html = '<!DOCTYPE html>\r\n<HTML>\n<head>  <!-- nota --><title>T&amp;C</title>\n<LINK  REL=stylesheet  HREF="/a.css"  >\n</head>\r\n<body class=x>\n<p>sem fechar\n<img src=\'/b.png\'   alt="não mexe"/>\n</body></HTML>\n';
    const { html: saida } = reescrever(html, { "https://a.com.br/a.css": "a.css", "https://a.com.br/b.png": "img/b.png" });
    assert.equal(
      saida,
      '<!DOCTYPE html>\r\n<HTML>\n<head>  <!-- nota --><title>T&amp;C</title>\n<LINK  REL=stylesheet  HREF="a.css"  >\n</head>\r\n<body class=x>\n<p>sem fechar\n<img src=\'img/b.png\'   alt="não mexe"/>\n</body></HTML>\n',
    );
  });

  it("devolve o texto igual quando não há o que trocar", () => {
    const html = "<!doctype html><html><head><title>x</title></head><body><a href='/x'>y</a></body></html>";
    assert.equal(reescrever(html).html, html);
  });

  it("site em ISO-8859-1: os bytes acentuados voltam iguais, e o endereço acentuado é lido certo", () => {
    const bytes = Buffer.from('<html><head><meta charset="iso-8859-1"></head><body><p>Promoção</p><img src="/foto-ação.png"></body></html>', "latin1");
    assert.equal(charsetDe(bytes, "text/html"), "iso-8859-1");
    const vistos = [];
    const { html } = reescreverHtml(bytes.toString("latin1"), {
      base: u("https://a.com.br/"),
      charset: "iso-8859-1",
      hosts: ["a.com.br"],
      trocar: (url) => {
        vistos.push(decodeURI(url.pathname));
        return "foto-a%C3%A7%C3%A3o.png";
      },
      trocarNoTexto: () => null,
    });
    assert.deepEqual(vistos, ["/foto-ação.png"]);
    const saida = Buffer.from(html, "latin1");
    assert.ok(saida.includes(Buffer.from("Promoção", "latin1")), "o texto continua em ISO-8859-1");
    assert.ok(html.includes('src="foto-a%C3%A7%C3%A3o.png"'));
  });

  it("charset do cabeçalho vale sobre o da marcação", () => {
    assert.equal(charsetDe(Buffer.from('<meta charset="utf-8">'), "text/html; charset=ISO-8859-1"), "iso-8859-1");
    assert.equal(charsetDe(Buffer.from("<p>x</p>"), "text/html"), "utf-8");
  });

  it("srcset, atributo de carregamento preguiçoso e style", () => {
    const html = '<body><img srcset="/a-300.png 300w, /a-600.png 600w" data-lazy-src="/l.jpg" style="background:url(/f.png)"></body>';
    const { html: saida } = reescrever(html, {
      "https://a.com.br/a-300.png": "a-300.png",
      "https://a.com.br/a-600.png": "a-600.png",
      "https://a.com.br/l.jpg": "l.jpg",
      "https://a.com.br/f.png": "f.png",
    });
    assert.match(saida, /srcset="a-300\.png 300w, a-600\.png 600w"/);
    assert.match(saida, /data-lazy-src="l\.jpg"/);
    assert.match(saida, /style="background:url\(&quot;f\.png&quot;\)"/);
  });

  it("endereço com vírgula no srcset não quebra", () => {
    const html = '<img srcset="/w_1,h_2/a.png 1x, /b.png">';
    const vistos = [];
    reescreverHtml(html, {
      base: u("https://a.com.br/"),
      charset: "utf-8",
      hosts: [],
      trocar: (url) => {
        vistos.push(url.pathname);
        return null;
      },
      trocarNoTexto: () => null,
    });
    assert.deepEqual(vistos, ["/w_1,h_2/a.png", "/b.png"]);
  });

  it("a <base> é respeitada e tirada", () => {
    const html = '<head><base href="https://a.com.br/pasta/"></head><body><img src="x.png"></body>';
    const { html: saida } = reescrever(html, { "https://a.com.br/pasta/x.png": "pasta/x.png" });
    assert.ok(!saida.includes("<base"));
    assert.match(saida, /src="pasta\/x\.png"/);
  });

  it("configuração em script e em data-*: troca, nas formas com barra escapada; JSON-LD fica", () => {
    const html = [
      '<script>var c={"url":"https:\\/\\/a.com.br\\/wp\\/x.js","h":"https://a.com.br"};</script>',
      '<script type="application/json">{"f":"https://a.com.br/e.js?ver=7"}</script>',
      '<script type="application/ld+json">{"@id":"https://a.com.br/"}</script>',
      '<div data-settings="{&quot;u&quot;:&quot;https:\\/\\/a.com.br\\/i.png&quot;}"></div>',
      '<a href="https://www.outro-a.com.br/">x</a>',
    ].join("");
    const { html: saida } = reescreverHtml(html, {
      base: u("https://a.com.br/"),
      charset: "utf-8",
      hosts: ["a.com.br"],
      trocar: () => null,
      trocarNoTexto: (url, { semCaminho }) => (semCaminho ? "." : url.pathname.slice(1) + url.search),
    });
    assert.match(saida, /"url":"wp\\\/x\.js","h":"\."/);
    assert.match(saida, /\{"f":"e\.js\?ver=7"\}/);
    assert.match(saida, /\{"@id":"https:\/\/a\.com\.br\/"\}/, "JSON-LD continua com o endereço oficial");
    assert.match(saida, /&quot;u&quot;:&quot;i\.png&quot;/);
    assert.match(saida, /www\.outro-a\.com\.br/, "outro domínio não é tocado");
  });

  it("não confunde domínio parecido nem endereço com porta", () => {
    const trocado = trocarEnderecosNoTexto("https://a.com.br.evil.net/x https://a.com.br:8080/y", ["a.com.br"], (url) => url.pathname.slice(1));
    assert.equal(trocado, "https://a.com.br.evil.net/x y");
  });

  it("canonical e metas ficam; o integrity do CSS sai, porque o arquivo mudou", () => {
    const html = '<link rel="canonical" href="https://a.com.br/"><link rel="stylesheet" href="/a.css" integrity="sha384-x" crossorigin><script src="/j.js" integrity="sha384-y"></script>';
    const { html: saida } = reescrever(html, { "https://a.com.br/": "./", "https://a.com.br/a.css": "a.css", "https://a.com.br/j.js": "j.js" });
    assert.match(saida, /rel="canonical" href="https:\/\/a\.com\.br\/"/);
    assert.ok(!/sha384-x/.test(saida));
    assert.match(saida, /sha384-y/, "o script vai igual: a trava continua valendo");
  });

  it("lista os formulários, com o nome no charset certo", () => {
    const html = Buffer.from('<form method="post" name="Orçamento"><input type="text"></form><form action="/entrar" method=post><input type=password></form>', "utf8").toString("latin1");
    const { formularios } = reescrever(html);
    assert.deepEqual(formularios, [
      { action: null, method: "post", nome: "Orçamento", senha: false },
      { action: "/entrar", method: "post", nome: null, senha: true },
    ]);
  });

  it("CSS: url com e sem aspas, @import, e o que não é endereço fica", () => {
    const css = `@import "/b.css";\n.a{background:url(/x.png)}\n.b{background:url('y.png') no-repeat}\n.c{background:url(data:image/png;base64,AAA)}\n.d{fill:url(#g)}`;
    const saida = reescreverCss(css, "https://a.com.br/css/s.css", (url) => `L${url.pathname}`);
    assert.equal(saida, `@import "L/b.css";\n.a{background:url("L/x.png")}\n.b{background:url("L/css/y.png") no-repeat}\n.c{background:url(data:image/png;base64,AAA)}\n.d{fill:url(#g)}`);
  });
});

describe("a assinatura na cópia", () => {
  const pagina = "<html><head><title>x</title></head><body><main>site</main></body></html>";
  const arquivo = (caminho, texto = pagina) => ({
    path: caminho,
    size: Buffer.byteLength(texto),
    read: async () => Buffer.from(texto),
  });

  it("marca todas as páginas do site sem build, e só o index do site com build", async () => {
    const estatico = semAssinatura([arquivo("index.html"), arquivo("a/b.htm"), arquivo("a.css", "x{}")], "static");
    assert.ok((await estatico[0].read()).includes(MARCA_SEM_ASSINATURA));
    assert.ok((await estatico[1].read()).includes(MARCA_SEM_ASSINATURA));
    assert.equal((await estatico[2].read()).toString(), "x{}");
    assert.equal(estatico[0].size, (await estatico[0].read()).length);

    const comBuild = semAssinatura([arquivo("index.html"), arquivo("public/a.html")], "build");
    assert.ok((await comBuild[0].read()).includes(MARCA_SEM_ASSINATURA));
    assert.ok(!(await comBuild[1].read()).includes(MARCA_SEM_ASSINATURA));
  });

  const temBash = spawnSync("bash", ["-c", "exit 0"]).status === 0;
  const script = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../workflows/scripts/ensure-joinvix-signature.sh");

  it("o passo de verdade do build deixa a página marcada igual", { skip: !temBash }, async () => {
    const raiz = await fs.mkdtemp(path.join(os.tmpdir(), "copia-assinatura-"));
    try {
      const marcada = pagina + MARCA_SEM_ASSINATURA;
      const comLogo = `<html><head></head><body><a href="https://joinvix.com.br"><img src="x.png" style="height:20px"></a></body></html>${MARCA_SEM_ASSINATURA}`;
      await fs.mkdir(path.join(raiz, "dist", "sobre"), { recursive: true });
      await fs.writeFile(path.join(raiz, "dist", "index.html"), marcada);
      await fs.writeFile(path.join(raiz, "dist", "sobre", "index.html"), comLogo);
      await fs.writeFile(path.join(raiz, "logo.png"), "png");
      const resultado = spawnSync("bash", [script], {
        cwd: raiz,
        encoding: "utf8",
        env: { ...process.env, DIST_DIR: "dist", JOINVIX_SIGNATURE_LOGO_FILE: path.join(raiz, "logo.png"), GITHUB_STEP_SUMMARY: "" },
      });
      assert.equal(resultado.status, 0, resultado.stderr);
      assert.equal(await fs.readFile(path.join(raiz, "dist", "index.html"), "utf8"), marcada);
      assert.equal(await fs.readFile(path.join(raiz, "dist", "sobre", "index.html"), "utf8"), comLogo);
      await assert.rejects(fs.access(path.join(raiz, "dist", "joinvix-assinatura.png")));
    } finally {
      await fs.rm(raiz, { recursive: true, force: true });
    }
  });

  it("sem a marca, o mesmo passo continua pondo a assinatura", { skip: !temBash }, async () => {
    const raiz = await fs.mkdtemp(path.join(os.tmpdir(), "copia-assinatura-"));
    try {
      await fs.mkdir(path.join(raiz, "dist"), { recursive: true });
      await fs.writeFile(path.join(raiz, "dist", "index.html"), pagina);
      await fs.writeFile(path.join(raiz, "logo.png"), "png");
      const resultado = spawnSync("bash", [script], {
        cwd: raiz,
        encoding: "utf8",
        env: { ...process.env, DIST_DIR: "dist", JOINVIX_SIGNATURE_LOGO_FILE: path.join(raiz, "logo.png"), GITHUB_STEP_SUMMARY: "" },
      });
      assert.equal(resultado.status, 0, resultado.stderr);
      assert.match(await fs.readFile(path.join(raiz, "dist", "index.html"), "utf8"), /id="joinvix-assinatura"/);
    } finally {
      await fs.rm(raiz, { recursive: true, force: true });
    }
  });
});
