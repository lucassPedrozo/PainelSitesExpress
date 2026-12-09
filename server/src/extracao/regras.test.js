import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  blocosEmMarkdown,
  chaveDaImagem,
  contatosDoSite,
  dimensoesDaImagem,
  formatoDaImagem,
  menuEmMarkdown,
  nomeDaImagem,
  separarComum,
  slugDaPagina,
} from "./regras.js";

const PNG_10x10 = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAYAAACNMs+9AAAAFUlEQVR42mNkYPhfz0AEYBxVSF+FAAhKDveksOjmAAAAAElFTkSuQmCC",
  "base64",
);

describe("nomes", () => {
  it("dá a cada página um nome pelo caminho", () => {
    assert.equal(slugDaPagina(new URL("https://exemplo.com.br/")), "inicio");
    assert.equal(slugDaPagina(new URL("https://exemplo.com.br/servicos/limpeza-de-sofa/")), "servicos-limpeza-de-sofa");
    assert.equal(slugDaPagina(new URL("https://exemplo.com.br/Sobre%20N%C3%B3s.html")), "sobre-nos");
    assert.equal(slugDaPagina(new URL("https://exemplo.com.br/index.php")), "inicio");
    assert.equal(slugDaPagina(new URL("https://exemplo.com.br/?page_id=12")), "inicio-page-id-12");
  });

  it("nomeia a imagem pelo arquivo, e pelo texto alternativo quando o arquivo não diz nada", () => {
    const usados = new Set();
    assert.equal(nomeDaImagem({ endereco: "https://exemplo.com.br/wp-content/uploads/Fachada-Loja-1024x683.JPG", formato: "jpg" }, usados), "fachada-loja.jpg");
    assert.equal(nomeDaImagem({ endereco: "https://exemplo.com.br/a/fachada-loja.jpg", formato: "jpg" }, usados), "fachada-loja-2.jpg");
    assert.equal(nomeDaImagem({ endereco: "https://cdn.exemplo.com/8f14e45fceea167a5a36dedd4bea2543", formato: "webp", alt: "Equipe reunida" }, usados), "equipe-reunida.webp");
    assert.equal(nomeDaImagem({ endereco: "https://exemplo.com.br/_next/image?url=%2Fimg%2Fhero.png&w=1080", formato: "png" }, usados), "hero.png");
    assert.equal(nomeDaImagem({ endereco: "https://exemplo.com.br/img/marca.svg", formato: "svg", logo: true }, usados), "logo-marca.svg");
    assert.equal(nomeDaImagem({ endereco: "https://exemplo.com.br/image.png", formato: "png", pagina: "sobre" }, usados), "imagem-sobre.png");
  });
});

describe("imagens", () => {
  it("junta as versões de tamanho de uma mesma foto", () => {
    const original = chaveDaImagem("https://www.exemplo.com.br/wp-content/uploads/foto.jpg");
    assert.equal(chaveDaImagem("https://exemplo.com.br/wp-content/uploads/foto-300x200.jpg"), original);
    assert.equal(chaveDaImagem("https://exemplo.com.br/wp-content/uploads/foto-scaled.jpg"), original);
    assert.equal(chaveDaImagem("https://exemplo.com.br/_next/image?url=%2Fwp-content%2Fuploads%2Ffoto.jpg&w=640"), original);
    assert.notEqual(chaveDaImagem("https://exemplo.com.br/wp-content/uploads/outra.jpg"), original);
  });

  it("reconhece o formato pelos bytes, e não pelo que o servidor diz", () => {
    assert.equal(formatoDaImagem(PNG_10x10), "png");
    assert.equal(formatoDaImagem(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1])), "jpg");
    assert.equal(formatoDaImagem(Buffer.from('<?xml version="1.0"?>\n<svg xmlns="http://www.w3.org/2000/svg"></svg>')), "svg");
    assert.equal(formatoDaImagem(Buffer.from("<!doctype html><html><body>404</body></html>")), null);
  });

  it("lê largura e altura do cabeçalho do arquivo", () => {
    assert.deepEqual(dimensoesDaImagem(PNG_10x10), { largura: 10, altura: 10 });
    const jpeg = Buffer.from([
      0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x00, 0x00,
      0xff, 0xc0, 0x00, 0x0b, 0x08, 0x01, 0x2c, 0x02, 0x58, 0x01, 0x01, 0x11, 0x00,
    ]);
    assert.deepEqual(dimensoesDaImagem(jpeg), { largura: 600, altura: 300 });
  });
});

describe("contatos", () => {
  it("acha telefone, WhatsApp, e-mail, redes e mapa, sem os botões de compartilhar", () => {
    const contatos = contatosDoSite(
      [
        { href: "tel:+554733334444" },
        { href: "https://wa.me/5547999998888?text=Ol%C3%A1" },
        { href: "https://api.whatsapp.com/send?phone=5547999998888" },
        { href: "mailto:contato@exemplo.com.br?subject=Oi" },
        { href: "https://www.instagram.com/exemplo/" },
        { href: "https://www.instagram.com/" },
        { href: "https://www.facebook.com/sharer/sharer.php?u=https://exemplo.com.br" },
        { href: "https://www.facebook.com/exemplo" },
        { href: "https://www.google.com/maps/place/Exemplo" },
      ],
      ["Ligue (47) 3333-4444 ou escreva para vendas@exemplo.com.br"],
    );
    assert.deepEqual(contatos.telefones, ["(47) 3333-4444"]);
    assert.deepEqual(contatos.whatsapp, ["(47) 99999-8888"]);
    assert.deepEqual(contatos.emails, ["contato@exemplo.com.br", "vendas@exemplo.com.br"]);
    assert.deepEqual(
      contatos.redes.map((rede) => rede.nome),
      ["Instagram", "Facebook"],
    );
    assert.equal(contatos.mapas.length, 1);
  });
});

describe("o que se repete", () => {
  const texto = (regiao, valor, tipo = "paragrafo") => ({ tipo, texto: valor, regiao });
  const paginas = [
    { blocos: [texto("cabecalho", "Ligue já"), texto("conteudo", "Bem-vindo"), texto("conteudo", "Bem-vindo"), texto("conteudo", "Fale conosco"), texto("rodape", "© Exemplo")] },
    { blocos: [texto("cabecalho", "Ligue já"), texto("conteudo", "Sobre nós"), texto("conteudo", "Fale conosco"), texto("menu", "Início", "item"), texto("rodape", "© Exemplo")] },
    { blocos: [texto("conteudo", "Serviços"), texto("conteudo", "Fale conosco"), texto("rodape", "© Exemplo")] },
  ];

  it("guarda cabeçalho, rodapé e o trecho de toda página uma vez só, e tira a repetição da página", () => {
    const { paginas: separadas, comum } = separarComum(paginas);
    assert.deepEqual(separadas[0].proprios.map((bloco) => bloco.texto), ["Bem-vindo"]);
    assert.deepEqual(separadas[1].proprios.map((bloco) => bloco.texto), ["Sobre nós"]);
    assert.deepEqual(comum.cabecalho.map((bloco) => bloco.texto), ["Ligue já"]);
    assert.deepEqual(comum.rodape.map((bloco) => bloco.texto), ["© Exemplo"]);
    assert.deepEqual(comum.repetidos.map((bloco) => bloco.texto), ["Fale conosco"]);
  });

  it("com menos de três páginas não há como saber o que é repetição", () => {
    const { paginas: separadas, comum } = separarComum(paginas.slice(0, 2));
    assert.deepEqual(separadas[0].proprios.map((bloco) => bloco.texto), ["Bem-vindo", "Fale conosco"]);
    assert.equal(comum.repetidos.length, 0);
  });
});

describe("markdown", () => {
  it("escreve cada bloco, com as fotos no lugar e as listas coladas", () => {
    const blocos = [
      { tipo: "titulo", nivel: 1, texto: "Quem somos" },
      { tipo: "paragrafo", texto: "Linha um\nLinha dois" },
      { tipo: "imagem", enderecos: ["https://exemplo.com.br/a.jpg"], alt: "Fachada", fundo: false },
      { tipo: "imagem", enderecos: ["https://exemplo.com.br/fora.jpg"], alt: "", fundo: false },
      { tipo: "item", texto: "Um" },
      { tipo: "item", texto: "Dois" },
      { tipo: "botao", texto: "Fale conosco", href: "https://wa.me/5547999998888" },
      { tipo: "formulario", campos: ["Nome (obrigatório)", "E-mail"], botao: "Enviar" },
      { tipo: "tabela", linhas: [["Plano", "Preço"], ["Básico", "R$ 10 | mês"]] },
      { tipo: "incorporado", endereco: "https://www.youtube.com/embed/abc" },
    ];
    const imagem = (bloco) => (bloco.enderecos[0] === "https://exemplo.com.br/a.jpg" ? { arquivo: "fachada.jpg", alt: "" } : null);
    assert.equal(
      blocosEmMarkdown(blocos, imagem, "../imagens/"),
      [
        "## Quem somos",
        "",
        "Linha um  \nLinha dois",
        "",
        "![Fachada](../imagens/fachada.jpg)",
        "",
        "- Um\n- Dois",
        "",
        "[Botão: Fale conosco](https://wa.me/5547999998888)",
        "",
        "**Formulário** — campos Nome (obrigatório), E-mail; botão “Enviar”.",
        "",
        "| Plano | Preço |\n| --- | --- |\n| Básico | R$ 10 \\| mês |",
        "",
        "Vídeo incorporado: https://www.youtube.com/embed/abc",
      ].join("\n"),
    );
  });

  it("escreve o menu com o arquivo de cada página extraída", () => {
    const menu = [
      { texto: "Início", href: "https://exemplo.com.br/", filhos: [] },
      { texto: "Serviços", href: "#", filhos: [{ texto: "Limpeza", href: "https://exemplo.com.br/limpeza/", filhos: [] }] },
    ];
    const arquivo = (href) => ({ "https://exemplo.com.br/": "paginas/01-inicio.md", "https://exemplo.com.br/limpeza/": "paginas/02-limpeza.md" })[href] ?? null;
    assert.equal(menuEmMarkdown(menu, arquivo), "- Início → `paginas/01-inicio.md`\n- Serviços\n  - Limpeza → `paginas/02-limpeza.md`");
  });
});
