import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { createZip } from "../../archive/zip-writer.js";
import { reescreverCss } from "../../copia/reescrita.js";
import { abrirEscritorio } from "./office.js";

/**
 * Entradas feitas para travar o painel: as expressões regulares que liam CSS e
 * XML de escritório eram quadráticas quando havia muitas aberturas sem
 * fechamento — meio MB bastava para segurar o Node por dezenas de segundos, e
 * com ele a API inteira. O teto aqui é folgado de propósito: o defeito media
 * segundos, o conserto, milissegundos.
 */
const TETO_MS = 1500;

const cronometrar = async (fn) => {
  const inicio = Date.now();
  const resultado = await fn();
  return { resultado, ms: Date.now() - inicio };
};

test("CSS com meio MB de url( sem fechar não trava a reescrita", async () => {
  const { ms } = await cronometrar(() => reescreverCss("url(x".repeat(100_000), "https://exemplo.com/", () => null));
  assert.ok(ms < TETO_MS, `levou ${ms} ms`);
});

test("a reescrita do CSS segue trocando os endereços de verdade", () => {
  const css = `a{background:url(img/a.png)} b{background:url("b c.png")} c{background:url( 'd.png' )}`;
  const saida = reescreverCss(css, "https://exemplo.com/", (url) => `X${url.pathname}`);
  assert.equal(saida, `a{background:url("X/img/a.png")} b{background:url("X/b%20c.png")} c{background:url("X/d.png")}`);
});

test("documentos de escritório com marcação hostil abrem em tempo curto", async () => {
  const pasta = await mkdtemp(path.join(os.tmpdir(), "office-hostil-"));
  try {
    const abrir = async (nome, partes) => {
      const arquivo = path.join(pasta, nome);
      await writeFile(arquivo, createZip(Object.entries(partes).map(([caminho, conteudo]) => ({ path: caminho, bytes: Buffer.from(conteudo) }))));
      return cronometrar(() => abrirEscritorio(arquivo, nome));
    };

    const casos = [
      ["a.docx", { "word/document.xml": `</w:tc>${"<w:tc >".repeat(80_000)}` }],
      ["b.docx", { "word/document.xml": "<".repeat(500_000) }],
      ["c.xlsx", { "xl/sharedStrings.xml": `</si>${"<si >".repeat(80_000)}`, "xl/worksheets/sheet1.xml": `</row>${"<row >".repeat(80_000)}` }],
    ];
    for (const [nome, partes] of casos) {
      const { ms } = await abrir(nome, partes);
      assert.ok(ms < TETO_MS, `${nome} levou ${ms} ms`);
    }

    // O texto depois de uma tabela não pode se perder no corte das varreduras.
    const { resultado } = await abrir("d.docx", {
      "word/document.xml":
        "<w:p><w:r><w:t>Antes</w:t></w:r></w:p><w:tbl><w:tr><w:tc><w:p><w:r><w:t>A</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>B</w:t></w:r></w:p></w:tc></w:tr></w:tbl><w:p><w:r><w:t>Depois da tabela</w:t></w:r></w:p>",
    });
    assert.equal(resultado.texto, "Antes\nA\tB\nDepois da tabela");
  } finally {
    await rm(pasta, { recursive: true, force: true });
  }
});
