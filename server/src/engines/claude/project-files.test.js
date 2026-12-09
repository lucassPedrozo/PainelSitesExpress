import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";
import { MAX_PROJECT_FILES } from "../../../../shared/claude-options.js";
import { createZip } from "../../archive/zip-writer.js";
import {
  caminhoOriginal,
  dirDosArquivosDoProjeto,
  espelharArquivos,
  gravarListaDoMotor,
  guardarArquivo,
  listarArquivos,
  marcarEntregues,
  removerArquivos,
} from "./project-files.js";

const raiz = fs.mkdtempSync(path.join(os.tmpdir(), "painel-arquivos-do-projeto-"));
after(() => fs.rmSync(raiz, { recursive: true, force: true }));

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
let projetos = 0;
const novoProjeto = () => dirDosArquivosDoProjeto(raiz, `projeto-${++projetos}`);
const caminhos = async (dir) => (await listarArquivos(dir)).files.map((arquivo) => arquivo.path).sort();

describe("os arquivos do projeto", () => {
  it("uma pasta enviada mantém as subpastas, com nomes de disco, e lembra o nome com que veio", async () => {
    const dir = novoProjeto();
    await guardarArquivo({ dir, caminho: "Fotos da Obra/Fachada Nova.PNG", corpo: PNG });
    await guardarArquivo({ dir, caminho: "Fotos da Obra/Interior/Sala.png", corpo: PNG });
    await guardarArquivo({ dir, caminho: "Serviços.txt", corpo: Buffer.from("Instalação elétrica\n") });

    const lista = await listarArquivos(dir);
    assert.deepEqual(lista.files.map((arquivo) => arquivo.path).sort(), [
      "fotos-da-obra/fachada-nova.png",
      "fotos-da-obra/interior/sala.png",
      "servicos.txt",
    ]);
    assert.equal(lista.files.find((arquivo) => arquivo.path === "servicos.txt")?.original, "Serviços.txt");
    assert.ok(lista.files.every((arquivo) => arquivo.isNew));
    assert.equal(lista.lastAdjustment, null);
    assert.equal(lista.totalBytes, PNG.length * 2 + Buffer.byteLength("Instalação elétrica\n"));
    assert.ok(fs.existsSync(path.join(dir, "arquivos", "fotos-da-obra", "interior", "sala.png")));
  });

  it("o mesmo caminho enviado de novo troca o arquivo; nomes que colidem ganham número", async () => {
    const dir = novoProjeto();
    await guardarArquivo({ dir, caminho: "logo.svg", corpo: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>') });
    await guardarArquivo({ dir, caminho: "Logo.svg", corpo: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><g/></svg>') });
    await guardarArquivo({ dir, caminho: "logo.svg", corpo: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><rect/></svg>') });
    assert.deepEqual(await caminhos(dir), ["logo-2.svg", "logo.svg"]);
    assert.match(fs.readFileSync(path.join(dir, "arquivos", "logo.svg"), "utf8"), /<rect\/>/);
  });

  it("o tipo é conferido pelo conteúdo, e o caminho não sai da pasta", async () => {
    const dir = novoProjeto();
    await assert.rejects(guardarArquivo({ dir, caminho: "foto.png", corpo: Buffer.from("não é imagem") }), /Anexe imagens/);
    await assert.rejects(
      guardarArquivo({ dir, caminho: "logo.svg", corpo: Buffer.from('<svg onload="alert(1)"></svg>') }),
      /script ou evento/,
    );
    await assert.rejects(guardarArquivo({ dir, caminho: "vazio.png", corpo: Buffer.alloc(0) }), /vazio/);
    assert.equal(caminhoOriginal("../../etc/./senha.txt"), "etc/senha.txt");
    assert.equal(caminhoOriginal("C:\\Users\\fotos\\a.png"), "C:/Users/fotos/a.png");
    await guardarArquivo({ dir, caminho: "../../fora.txt", corpo: Buffer.from("texto") });
    assert.deepEqual(await caminhos(dir), ["fora.txt"]);
    assert.ok(!fs.existsSync(path.join(dir, "..", "fora.txt")));
  });

  it("um Word vira o texto e as imagens de dentro, e sai inteiro quando é tirado", async () => {
    const dir = novoProjeto();
    const docx = createZip([
      { path: "word/document.xml", bytes: Buffer.from("<w:document><w:body><w:p><w:r><w:t>Serviços &amp; preços</w:t></w:r></w:p></w:body></w:document>") },
      // O painel não tira do documento imagem com menos de 8 KB (ícone, marcador).
      { path: "word/media/image1.png", bytes: Buffer.concat([PNG, Buffer.alloc(9000, 1)]) },
      { path: "word/media/quebrada.png", bytes: Buffer.alloc(9000, 1) },
    ]);
    const { files } = await guardarArquivo({ dir, caminho: "Textos/Dados do Site.docx", corpo: docx });
    assert.deepEqual(files.map((arquivo) => arquivo.path), ["textos/dados-do-site.docx.txt", "textos/dados-do-site-docx-imagens/image1.png"]);
    const texto = fs.readFileSync(path.join(dir, "arquivos", "textos", "dados-do-site.docx.txt"), "utf8");
    assert.match(texto, /^Texto extraído pelo painel de "Textos\/Dados do Site\.docx"\.\n\nServiços & preços/);
    assert.ok((await listarArquivos(dir)).files.every((arquivo) => arquivo.converted && arquivo.original === "Textos/Dados do Site.docx"));
    // Nenhum temporário fica para trás.
    assert.deepEqual(fs.readdirSync(dir).sort(), ["arquivos", "indice.json"]);

    await assert.rejects(guardarArquivo({ dir, caminho: "quebrado.docx", corpo: Buffer.from("isto não é um docx") }), /não conseguiu abrir/);
    assert.deepEqual(await removerArquivos({ dir, caminho: "Textos/Dados do Site.docx" }), { removed: 2 });
    assert.deepEqual(await caminhos(dir), []);
  });

  it("tira um arquivo ou uma pasta inteira, e as pastas vazias somem", async () => {
    const dir = novoProjeto();
    await guardarArquivo({ dir, caminho: "Fotos/a.png", corpo: PNG });
    await guardarArquivo({ dir, caminho: "Fotos/Sub/b.png", corpo: PNG });
    await guardarArquivo({ dir, caminho: "Fotos antigas/c.png", corpo: PNG });
    assert.deepEqual(await removerArquivos({ dir, caminho: "Fotos" }), { removed: 2 });
    assert.deepEqual(await caminhos(dir), ["fotos-antigas/c.png"]);
    assert.ok(!fs.existsSync(path.join(dir, "arquivos", "fotos")));
    assert.deepEqual(await removerArquivos({ dir, caminho: "Fotos antigas/c.png" }), { removed: 1 });
    assert.deepEqual(await removerArquivos({ dir, caminho: "nada.png" }), { removed: 0 });
  });

  it("envios em paralelo não se perdem, e o teto de arquivos vale", async () => {
    const dir = novoProjeto();
    await Promise.all(Array.from({ length: 12 }, (_, i) => guardarArquivo({ dir, caminho: `lote/${i}.png`, corpo: PNG })));
    assert.equal((await caminhos(dir)).length, 12);

    const cheio = novoProjeto();
    fs.mkdirSync(cheio, { recursive: true });
    const arquivos = Array.from({ length: MAX_PROJECT_FILES }, (_, i) => ({
      caminho: `x${i}.txt`,
      original: `x${i}.txt`,
      tamanho: 1,
      tipo: "txt",
      adicionadoEm: "2026-01-01T00:00:00.000Z",
    }));
    fs.writeFileSync(path.join(cheio, "indice.json"), JSON.stringify({ ultimoAjuste: null, arquivos }));
    await assert.rejects(guardarArquivo({ dir: cheio, caminho: "mais.txt", corpo: Buffer.from("a") }), /o limite é/);
  });

  it("a cópia do ajuste acompanha o projeto, e o entregue deixa de ser novo", async () => {
    const dir = novoProjeto();
    const destino = path.join(raiz, "site", ".session", "arquivos-do-projeto");
    await guardarArquivo({ dir, caminho: "Fotos/a.png", corpo: PNG });
    await guardarArquivo({ dir, caminho: "texto.md", corpo: Buffer.from("# Sobre\n") });

    const primeira = await espelharArquivos({ dir, destino });
    assert.deepEqual(primeira.arquivos.map((arquivo) => [arquivo.caminho, arquivo.nome, arquivo.novo]), [
      ["fotos/a.png", "Fotos/a.png", true],
      ["texto.md", "texto.md", true],
    ]);
    assert.ok(fs.existsSync(path.join(destino, "fotos", "a.png")));
    await marcarEntregues(dir, primeira.momento);
    assert.ok((await listarArquivos(dir)).files.every((arquivo) => !arquivo.isNew));

    // Sai um, chega outro: a cópia tira o que saiu, e só o que chegou é novo.
    fs.writeFileSync(path.join(destino, "lixo.txt"), "o agente não deixa nada aqui");
    await removerArquivos({ dir, caminho: "texto.md" });
    await new Promise((ok) => setTimeout(ok, 5));
    await guardarArquivo({ dir, caminho: "Fotos/b.png", corpo: PNG });
    const segunda = await espelharArquivos({ dir, destino });
    assert.deepEqual(segunda.arquivos.map((arquivo) => [arquivo.caminho, arquivo.novo]), [
      ["fotos/a.png", false],
      ["fotos/b.png", true],
    ]);
    assert.ok(!fs.existsSync(path.join(destino, "texto.md")));
    assert.ok(!fs.existsSync(path.join(destino, "lixo.txt")));

    // A lista do motor fica ao lado da cópia, e some com ela.
    const site = path.join(raiz, "site");
    await gravarListaDoMotor(site, segunda.arquivos);
    const lista = JSON.parse(fs.readFileSync(path.join(site, ".session", "arquivos-do-projeto.json"), "utf8"));
    assert.equal(lista.pasta, ".session/arquivos-do-projeto");
    assert.equal(lista.arquivos.length, 2);

    await removerArquivos({ dir, caminho: "Fotos" });
    const vazia = await espelharArquivos({ dir, destino });
    await gravarListaDoMotor(site, vazia.arquivos);
    assert.ok(!fs.existsSync(destino));
    assert.ok(!fs.existsSync(path.join(site, ".session", "arquivos-do-projeto.json")));
  });
});
