import { randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import {
  MAX_PROJECT_FILE_BYTES,
  MAX_PROJECT_FILES,
  MAX_PROJECT_FILES_BYTES,
} from "../../../../shared/claude-options.js";
import { createSerialQueue, writeFileAtomic } from "../../atomic-write.js";
import { httpError } from "../../http.js";
import { conferirConteudo, nomeNoDisco } from "./attachments.js";
import { abrirEscritorio, ESCRITORIO_ABERTO } from "./office.js";

/**
 * Os arquivos do projeto: o que a pessoa encaminha ao painel — arquivos soltos
 * ou uma pasta inteira, com as subpastas — para todos os ajustes seguintes do
 * site levarem em conta. Diferente do anexo de um pedido, que vale para aquele
 * pedido só, estes ficam até alguém tirá-los.
 *
 *   <dados do motor>/arquivos-do-projeto/<projeto>/
 *     indice.json          o que veio, com o caminho com que veio e quando
 *     arquivos/<caminho>   os arquivos, com nomes de disco
 *
 * Moram com o projeto, e não com o site, porque o projeto é o que fica: o site
 * do motor pode ser gerado de novo com outro nome, e o de um repositório pode
 * ser trocado por outro.
 *
 * O agente não lê nada daqui. A cada ajuste, os arquivos são copiados para
 * dentro do que ele enxerga — a pasta do site no motor, o clone na edição
 * livre — e a lista entra no pedido, com os que chegaram desde o último ajuste
 * marcados como novos.
 *
 * O tipo é conferido pelo conteúdo, como no anexo do pedido. Word, Excel e
 * PowerPoint, que o agente não abre, viram o texto e as imagens de dentro.
 */

/**
 * @typedef {{
 *   caminho: string, original: string, tamanho: number, tipo: string,
 *   adicionadoEm: string, convertido?: boolean,
 * }} ArquivoDoProjeto
 *   `caminho`: onde fica, dentro de `arquivos/`; `original`: o caminho com que
 *   a pessoa o enviou — o de um documento convertido, para o texto e as imagens.
 * @typedef {{ ultimoAjuste: string | null, arquivos: ArquivoDoProjeto[] }} Indice
 *   `ultimoAjuste`: quando um ajuste recebeu a lista pela última vez.
 */

const MAX_PASTAS = 8;
const MAX_TRECHO = 120;
const MAX_CAMINHO = 300;

const INDICE = "indice.json";
const ARQUIVOS = "arquivos";

/** Uma fila por projeto: os envios de uma pasta chegam três de cada vez. */
const filas = new Map();
const emFila = (dir, tarefa) => {
  if (!filas.has(dir)) filas.set(dir, createSerialQueue());
  return filas.get(dir)(tarefa);
};

/** Onde os arquivos de um projeto moram, dentro da pasta de dados do motor. */
export const dirDosArquivosDoProjeto = (/** @type {string} */ dados, /** @type {string} */ projectId) =>
  path.join(dados, "arquivos-do-projeto", String(projectId).replace(/[^A-Za-z0-9._-]+/g, "--"));

/**
 * O caminho com que a pessoa enviou, limpo: partes separadas por `/`, sem
 * caractere de controle, sem `.` nem `..`.
 * @param {unknown} bruto
 */
export function caminhoOriginal(bruto) {
  const partes = String(bruto ?? "")
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .split(/[\\/]+/)
    .map((parte) => parte.trim().slice(0, MAX_TRECHO))
    .filter((parte) => parte && parte !== "." && parte !== "..");
  if (!partes.length) throw httpError(400, "O arquivo veio sem nome.");
  if (partes.length > MAX_PASTAS + 1) throw httpError(400, "O arquivo está dentro de pastas demais.");
  const caminho = partes.join("/");
  if (caminho.length > MAX_CAMINHO) throw httpError(400, "O caminho do arquivo é longo demais.");
  return caminho;
}

/** Um nome de pasta para o disco: minúsculas, sem acento, sem espaço. */
const pastaNoDisco = (nome) =>
  nome
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60)
    .replace(/-+$/, "") || "pasta";

/** Um caminho livre: o pedido, ou o mesmo com um número quando já é de outro arquivo. */
function caminhoLivre(desejado, ocupados) {
  const ext = path.posix.extname(desejado);
  const base = desejado.slice(0, desejado.length - ext.length);
  let caminho = desejado;
  for (let n = 2; ocupados.has(caminho); n++) caminho = `${base}-${n}${ext}`;
  ocupados.add(caminho);
  return caminho;
}

async function lerIndice(dir) {
  try {
    const lido = JSON.parse(await fs.readFile(path.join(dir, INDICE), "utf8"));
    if (Array.isArray(lido?.arquivos)) return /** @type {Indice} */ ({ ultimoAjuste: lido.ultimoAjuste ?? null, arquivos: lido.arquivos });
  } catch {
    // Sem índice, o projeto não tem arquivo.
  }
  return /** @type {Indice} */ ({ ultimoAjuste: null, arquivos: [] });
}

async function gravarIndice(dir, indice) {
  await fs.mkdir(dir, { recursive: true });
  await writeFileAtomic(path.join(dir, INDICE), `${JSON.stringify(indice, null, 2)}\n`);
}

const absoluto = (dir, caminho) => path.join(dir, ARQUIVOS, ...caminho.split("/"));

/** Tira as pastas que ficaram vazias, de baixo para cima, até `arquivos/`. */
async function podarPastas(dir, caminho) {
  const raiz = path.join(dir, ARQUIVOS);
  for (let pasta = path.dirname(absoluto(dir, caminho)); pasta.startsWith(raiz + path.sep); pasta = path.dirname(pasta)) {
    if ((await fs.readdir(pasta).catch(() => ["?"])).length) return;
    await fs.rmdir(pasta).catch(() => {});
  }
}

const novoDesde = (ultimoAjuste) => (/** @type {ArquivoDoProjeto} */ arquivo) =>
  !ultimoAjuste || arquivo.adicionadoEm > ultimoAjuste;

/**
 * Os arquivos do projeto, como a tela os mostra.
 * @param {string} dir
 */
export async function listarArquivos(dir) {
  const { ultimoAjuste, arquivos } = await lerIndice(dir);
  const novo = novoDesde(ultimoAjuste);
  return {
    files: arquivos.map((arquivo) => ({
      path: arquivo.caminho,
      original: arquivo.original,
      size: arquivo.tamanho,
      type: arquivo.tipo,
      addedAt: arquivo.adicionadoEm,
      converted: arquivo.convertido === true,
      isNew: novo(arquivo),
    })),
    lastAdjustment: ultimoAjuste,
    totalBytes: arquivos.reduce((soma, arquivo) => soma + arquivo.tamanho, 0),
  };
}

/** Lê uma imagem de dentro de um documento, com teto de tamanho. */
async function lerImagem(imagem) {
  if (imagem.size > MAX_PROJECT_FILE_BYTES) return null;
  const pedacos = [];
  for await (const pedaco of imagem.abrir()) pedacos.push(pedaco);
  return Buffer.concat(pedacos);
}

/**
 * O que um documento de escritório vira: o texto num `.txt` e as imagens
 * embutidas numa pasta ao lado.
 * @param {{ dir: string, original: string, corpo: Buffer, pasta: string, nome: string, ext: string }} entrada
 */
async function abrirDocumento({ dir, original, corpo, pasta, nome, ext }) {
  const temporario = path.join(dir, `recebendo-${randomBytes(6).toString("hex")}.${ext}`);
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(temporario, corpo);
  /** @type {Array<{ desejado: string, corpo: Buffer, tipo: string }>} */
  const partes = [];
  try {
    let aberto;
    try {
      aberto = await abrirEscritorio(temporario, original);
    } catch {
      throw httpError(422, "O painel não conseguiu abrir o documento. Salve de novo, ou exporte em PDF.");
    }
    if (aberto.texto) {
      partes.push({
        desejado: `${pasta}${nome}.${ext}.txt`,
        corpo: Buffer.from(`Texto extraído pelo painel de "${original}".\n\n${aberto.texto}\n`),
        tipo: "txt",
      });
    }
    // As imagens são lidas do temporário: antes de ele sair.
    for (const imagem of aberto.imagens) {
      const bytes = await lerImagem(imagem);
      if (!bytes?.length) continue;
      let tipo;
      try {
        tipo = conferirConteudo(bytes, imagem.nome);
      } catch {
        continue;
      }
      partes.push({ desejado: `${pasta}${nome}-${ext}-imagens/${nomeNoDisco(imagem.nome)}.${tipo}`, corpo: bytes, tipo });
    }
  } finally {
    await fs.rm(temporario, { force: true });
  }
  if (!partes.length) throw httpError(422, "O documento está vazio, ou o painel não achou texto nem imagem nele.");
  return partes;
}

/**
 * Guarda um arquivo enviado ao projeto. O mesmo caminho enviado de novo troca
 * o anterior, e volta a contar como novo.
 *
 * @param {{ dir: string, caminho: unknown, corpo: unknown }} entrada
 *   `caminho`: o caminho com que veio — numa pasta, a partir dela (`Fotos/fachada.jpg`)
 * @returns {Promise<{ files: Array<{ path: string, original: string, size: number }> }>}
 */
export async function guardarArquivo({ dir, caminho, corpo }) {
  if (!Buffer.isBuffer(corpo) || !corpo.length) throw httpError(400, "O arquivo chegou vazio.");
  if (corpo.length > MAX_PROJECT_FILE_BYTES) {
    throw httpError(413, `O arquivo passa de ${MAX_PROJECT_FILE_BYTES / 1024 / 1024} MB.`);
  }
  const original = caminhoOriginal(caminho);
  const nomeEnviado = original.split("/").pop() ?? original;
  const pasta = original
    .split("/")
    .slice(0, -1)
    .map((trecho) => `${pastaNoDisco(trecho)}/`)
    .join("");
  const nome = nomeNoDisco(nomeEnviado);
  const ext = path.extname(nomeEnviado).slice(1).toLowerCase();
  const documento = ESCRITORIO_ABERTO.test(nomeEnviado);

  // A conferência (e a abertura de um documento) vem antes da fila: um arquivo
  // que não entra não segura os outros da mesma pasta.
  let partes;
  if (documento) partes = await abrirDocumento({ dir, original, corpo, pasta, nome, ext });
  else {
    const tipo = conferirConteudo(corpo, nomeEnviado);
    partes = [{ desejado: `${pasta}${nome}.${tipo}`, corpo, tipo }];
  }

  return emFila(dir, async () => {
    const indice = await lerIndice(dir);
    const ficam = indice.arquivos.filter((arquivo) => arquivo.original !== original);
    const saem = indice.arquivos.filter((arquivo) => arquivo.original === original);
    if (ficam.length + partes.length > MAX_PROJECT_FILES) {
      throw httpError(400, `O projeto já tem ${ficam.length} arquivos: o limite é ${MAX_PROJECT_FILES}. Tire os que não servem mais.`);
    }
    const total = [...ficam, ...partes.map((parte) => ({ tamanho: parte.corpo.length }))].reduce((soma, arquivo) => soma + arquivo.tamanho, 0);
    if (total > MAX_PROJECT_FILES_BYTES) {
      throw httpError(413, `Os arquivos do projeto passariam de ${MAX_PROJECT_FILES_BYTES / 1024 / 1024} MB. Tire os que não servem mais.`);
    }

    for (const arquivo of saem) await fs.rm(absoluto(dir, arquivo.caminho), { force: true });
    const ocupados = new Set(ficam.map((arquivo) => arquivo.caminho));
    const agora = new Date().toISOString();
    /** @type {ArquivoDoProjeto[]} */
    const novos = [];
    for (const parte of partes) {
      const destino = caminhoLivre(parte.desejado, ocupados);
      await fs.mkdir(path.dirname(absoluto(dir, destino)), { recursive: true });
      await fs.writeFile(absoluto(dir, destino), parte.corpo);
      novos.push({
        caminho: destino,
        original,
        tamanho: parte.corpo.length,
        tipo: parte.tipo,
        adicionadoEm: agora,
        ...(documento ? { convertido: true } : {}),
      });
    }
    await gravarIndice(dir, { ...indice, arquivos: [...ficam, ...novos] });
    for (const arquivo of saem) await podarPastas(dir, arquivo.caminho);
    return { files: novos.map((arquivo) => ({ path: arquivo.caminho, original, size: arquivo.tamanho })) };
  });
}

/**
 * Tira do projeto um arquivo, ou uma pasta inteira — pelo caminho com que
 * vieram. Não reclama do que já não está lá.
 * @param {{ dir: string, caminho: unknown }} entrada
 * @returns {Promise<{ removed: number }>}
 */
export async function removerArquivos({ dir, caminho }) {
  const alvo = caminhoOriginal(caminho);
  return emFila(dir, async () => {
    const indice = await lerIndice(dir);
    const sai = (/** @type {ArquivoDoProjeto} */ arquivo) => arquivo.original === alvo || arquivo.original.startsWith(`${alvo}/`);
    const saem = indice.arquivos.filter(sai);
    if (!saem.length) return { removed: 0 };
    await gravarIndice(dir, { ...indice, arquivos: indice.arquivos.filter((arquivo) => !sai(arquivo)) });
    for (const arquivo of saem) {
      await fs.rm(absoluto(dir, arquivo.caminho), { force: true });
      await podarPastas(dir, arquivo.caminho);
    }
    return { removed: saem.length };
  });
}

/** Todos os arquivos debaixo de uma pasta, em caminhos relativos com `/`. */
async function arquivosDebaixo(raiz, prefixo = "") {
  const entradas = await fs.readdir(path.join(raiz, prefixo), { withFileTypes: true }).catch(() => []);
  /** @type {string[]} */
  const achados = [];
  for (const entrada of entradas) {
    const rel = prefixo ? `${prefixo}/${entrada.name}` : entrada.name;
    if (entrada.isDirectory()) achados.push(...(await arquivosDebaixo(raiz, rel)));
    else achados.push(rel);
  }
  return achados;
}

/**
 * Copia os arquivos do projeto para onde o agente lê — e tira de lá o que
 * saiu do projeto. Só copia o que mudou: tamanho e data iguais, fica.
 *
 * @param {{ dir: string, destino: string }} entrada
 * @returns {Promise<{
 *   arquivos: Array<{ caminho: string, nome: string, tamanho: number, tipo: string, novo: boolean }>,
 *   momento: string,
 * }>} a lista para o pedido, e o instante dela — o que `marcarEntregues` grava
 */
export async function espelharArquivos({ dir, destino }) {
  return emFila(dir, async () => {
    const momento = new Date().toISOString();
    const { ultimoAjuste, arquivos } = await lerIndice(dir);
    const novo = novoDesde(ultimoAjuste);
    /** @type {Awaited<ReturnType<typeof espelharArquivos>>["arquivos"]} */
    const entregues = [];
    for (const arquivo of arquivos) {
      const de = absoluto(dir, arquivo.caminho);
      const para = path.join(destino, ...arquivo.caminho.split("/"));
      const origem = await fs.stat(de).catch(() => null);
      if (!origem?.isFile()) continue;
      const atual = await fs.stat(para).catch(() => null);
      if (!atual || atual.size !== origem.size || Math.trunc(atual.mtimeMs) !== Math.trunc(origem.mtimeMs)) {
        await fs.mkdir(path.dirname(para), { recursive: true });
        await fs.copyFile(de, para);
        await fs.utimes(para, origem.atime, origem.mtime);
      }
      entregues.push({ caminho: arquivo.caminho, nome: arquivo.original, tamanho: arquivo.tamanho, tipo: arquivo.tipo, novo: novo(arquivo) });
    }
    if (!entregues.length) {
      await fs.rm(destino, { recursive: true, force: true });
      return { arquivos: entregues, momento };
    }
    const ficam = new Set(entregues.map((arquivo) => arquivo.caminho));
    for (const rel of await arquivosDebaixo(destino)) {
      if (!ficam.has(rel)) await fs.rm(path.join(destino, ...rel.split("/")), { force: true });
    }
    return { arquivos: entregues, momento };
  });
}

/**
 * Um ajuste recebeu a lista: o que chegou até `momento` deixa de ser novo.
 * @param {string} dir @param {string} momento
 */
export async function marcarEntregues(dir, momento) {
  return emFila(dir, async () => {
    const indice = await lerIndice(dir);
    if (!indice.arquivos.length || (indice.ultimoAjuste && indice.ultimoAjuste >= momento)) return;
    await gravarIndice(dir, { ...indice, ultimoAjuste: momento });
  });
}

/**
 * A lista que o motor lê ao abrir a etapa de ajuste, em
 * `.session/arquivos-do-projeto.json`, ao lado da cópia. Sem arquivo, some.
 * @param {string} dirDoSite
 * @param {Awaited<ReturnType<typeof espelharArquivos>>["arquivos"]} arquivos
 */
export async function gravarListaDoMotor(dirDoSite, arquivos) {
  const lista = path.join(dirDoSite, ".session", "arquivos-do-projeto.json");
  if (!arquivos.length) {
    await fs.rm(lista, { force: true });
    return;
  }
  await fs.mkdir(path.dirname(lista), { recursive: true });
  await writeFileAtomic(lista, `${JSON.stringify({ pasta: ".session/arquivos-do-projeto", arquivos }, null, 2)}\n`);
}
