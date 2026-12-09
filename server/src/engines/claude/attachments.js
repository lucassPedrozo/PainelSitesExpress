import { randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import {
  ADJUST_ATTACHMENT_EXTENSIONS,
  MAX_ADJUST_ATTACHMENT_BYTES as MAX_BYTES_DO_ANEXO,
  MAX_ADJUST_ATTACHMENTS as MAX_ANEXOS,
} from "../../../../shared/claude-options.js";
import { httpError } from "../../http.js";

/**
 * Os arquivos que acompanham um pedido de ajuste.
 *
 * A tela sobe cada arquivo antes de pedir o ajuste; eles ficam em
 * `projects/<slug>/.session/anexos/<rascunho>/`, dentro da pasta de trabalho
 * do motor — que o agente pode ler e que nunca vai ao GitHub. Ao pedir o
 * ajuste, a lista escolhida vira `.session/anexos/pendente.json`, e é o motor
 * que a consome quando o agente abre a etapa: mostra os arquivos a ele e copia
 * para `public/` os que a pessoa marcou para usar no site.
 *
 * O tipo é conferido pelo conteúdo e não pelo nome: imagem, PDF, fonte e mídia
 * pelos primeiros bytes; texto (e SVG) pela extensão, desde que seja UTF-8.
 */

/** Rascunhos guardados por site: o do pedido atual e os dos ajustes recentes. */
const RASCUNHOS_GUARDADOS = 8;

const EXTENSOES = Object.values(ADJUST_ATTACHMENT_EXTENSIONS).flat();
const RASCUNHO = /^[a-f0-9]{16}$/;
const ARQUIVO = new RegExp(`^\\d{2,3}-[a-z0-9][a-z0-9-]{0,59}\\.(${EXTENSOES.join("|")})$`);

/** Os textos, reconhecidos pela extensão do nome enviado. */
const DE_TEXTO = { txt: "txt", md: "md", markdown: "md", csv: "csv", json: "json", html: "html", htm: "html", css: "css", svg: "svg" };

/** SVG que roda código ao ser aberto: não vai ao site nem ao agente. */
const SVG_ATIVO = /<script|<foreignObject|\son[a-z]+\s*=|javascript:/i;

/** As marcas de MP4 aceitas: as do vídeo comum, não as de HEIC ou QuickTime. */
const MARCAS_MP4 = new Set(["isom", "iso2", "iso4", "iso5", "iso6", "mp41", "mp42", "avc1", "M4V ", "dash", "mmp4"]);

/**
 * O tipo do arquivo, lido dos primeiros bytes — ou, para texto, da extensão.
 * @param {Buffer} corpo
 * @param {string} nome
 * @returns {string | null}
 */
function tipoDoArquivo(corpo, nome) {
  if (!Buffer.isBuffer(corpo) || !corpo.length) return null;
  const inicio = (fim, de = 0) => corpo.toString("latin1", de, fim);
  if (corpo.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "png";
  if (corpo[0] === 0xff && corpo[1] === 0xd8 && corpo[2] === 0xff) return "jpg";
  if (inicio(4) === "RIFF" && inicio(12, 8) === "WEBP") return "webp";
  if (["GIF87a", "GIF89a"].includes(inicio(6))) return "gif";
  if (inicio(8, 4) === "ftyp") {
    const marca = inicio(12, 8);
    if (marca === "avif" || marca === "avis") return "avif";
    if (MARCAS_MP4.has(marca)) return "mp4";
    return null;
  }
  if (corpo.length >= 4 && corpo.readUInt32BE(0) === 0x00000100) return "ico";
  if (inicio(5) === "%PDF-") return "pdf";
  if (inicio(4) === "wOFF") return "woff";
  if (inicio(4) === "wOF2") return "woff2";
  if (inicio(4) === "OTTO") return "otf";
  if (inicio(4) === "true" || (corpo.length >= 4 && corpo.readUInt32BE(0) === 0x00010000)) return "ttf";
  if (corpo.length >= 4 && corpo.readUInt32BE(0) === 0x1a45dfa3) return "webm";
  if (inicio(3) === "ID3" || (corpo[0] === 0xff && (corpo[1] & 0xe0) === 0xe0)) return "mp3";

  const tipo = DE_TEXTO[/** @type {keyof typeof DE_TEXTO} */ (nome.match(/\.([a-z0-9]{1,8})$/i)?.[1].toLowerCase())];
  if (!tipo || corpo.includes(0)) return null;
  let texto;
  try {
    texto = new TextDecoder("utf-8", { fatal: true }).decode(corpo);
  } catch {
    return null;
  }
  if (tipo === "svg" && !/<svg[\s>]/i.test(texto)) return null;
  return tipo;
}

/**
 * O tipo do arquivo, conferido: o que o painel aceita guardar para o agente.
 * Os arquivos do projeto passam pela mesma conferência.
 * @param {Buffer} corpo
 * @param {string} nome o nome com que veio, que diz o tipo dos textos
 * @returns {string} a extensão com que o arquivo fica no disco
 */
export function conferirConteudo(corpo, nome) {
  const tipo = tipoDoArquivo(corpo, nome);
  if (!tipo) throw httpError(415, "Anexe imagens, PDF, texto, fontes, vídeo MP4/WebM ou áudio MP3.");
  if (tipo === "svg" && SVG_ATIVO.test(corpo.toString("utf8"))) {
    throw httpError(415, "O SVG traz script ou evento embutido. Exporte de novo sem eles, ou anexe em PNG.");
  }
  return tipo;
}

/** O nome com que a pessoa enviou, sem caminho nem caractere de controle. */
const nomeOriginal = (nome) =>
  String(nome ?? "")
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .split(/[\\/]/)
    .pop()
    .trim()
    .slice(0, 120);

/** A parte do nome que vai para o disco: minúsculas, sem acento, sem extensão. */
export const nomeNoDisco = (nome) =>
  nome
    .replace(/\.[a-z0-9]{1,5}$/i, "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60)
    .replace(/-+$/, "") || "arquivo";

const dirAnexos = (dirDoSite) => path.join(dirDoSite, ".session", "anexos");

/** Os arquivos já guardados em um rascunho, em ordem. */
async function arquivosDo(dir) {
  const nomes = await fs.readdir(dir).catch(() => /** @type {string[]} */ ([]));
  return nomes.filter((nome) => ARQUIVO.test(nome)).sort();
}

/**
 * Guarda um arquivo no rascunho do pedido. Sem rascunho, abre um.
 *
 * @param {{ dirDoSite: string, rascunho?: unknown, nome?: unknown, corpo: unknown }} entrada
 * @returns {Promise<{ draft: string, file: string, name: string, size: number }>}
 */
export async function guardarAnexo({ dirDoSite, rascunho, nome, corpo }) {
  if (!Buffer.isBuffer(corpo) || !corpo.length) throw httpError(400, "O arquivo chegou vazio.");
  if (corpo.length > MAX_BYTES_DO_ANEXO) {
    throw httpError(413, `O arquivo passa de ${MAX_BYTES_DO_ANEXO / 1024 / 1024} MB.`);
  }
  const tipo = conferirConteudo(corpo, nomeOriginal(nome));
  if (rascunho !== undefined && rascunho !== "" && !RASCUNHO.test(String(rascunho))) {
    throw httpError(400, "Rascunho de anexos inválido.");
  }
  const id = rascunho ? String(rascunho) : randomBytes(8).toString("hex");
  const dir = path.join(dirAnexos(dirDoSite), id);
  const guardados = await arquivosDo(dir);
  if (guardados.length >= MAX_ANEXOS) throw httpError(400, `Um pedido leva até ${MAX_ANEXOS} arquivos.`);

  const original = nomeOriginal(nome) || `arquivo.${tipo}`;
  // O número segue o maior já usado: tirar um arquivo do meio não repete nome.
  const proximo = Math.max(0, ...guardados.map((arquivo) => parseInt(arquivo, 10))) + 1;
  if (proximo > 999) throw httpError(400, "Este rascunho já trocou de anexo vezes demais. Peça o ajuste ou recarregue a página.");
  const arquivo = `${String(proximo).padStart(2, "0")}-${nomeNoDisco(original)}.${tipo}`;
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, arquivo), corpo, { flag: "wx" });
  return { draft: id, file: arquivo, name: original, size: corpo.length };
}

/**
 * Tira um arquivo do rascunho. Não reclama se ele já não está lá.
 * @param {{ dirDoSite: string, rascunho: unknown, arquivo: unknown }} entrada
 */
export async function removerAnexo({ dirDoSite, rascunho, arquivo }) {
  if (!RASCUNHO.test(String(rascunho)) || !ARQUIVO.test(String(arquivo))) throw httpError(400, "Anexo inválido.");
  await fs.rm(path.join(dirAnexos(dirDoSite), String(rascunho), String(arquivo)), { force: true });
}

/**
 * Confere os anexos que vieram com o pedido de ajuste contra o que está no
 * disco. Devolve a lista como o motor a espera, ou `null` quando o pedido não
 * tem anexo.
 *
 * @param {{ dirDoSite: string, anexos: unknown }} entrada
 * @returns {Promise<{ pasta: string, itens: Array<{ arquivo: string, nome: string, usar: boolean }> } | null>}
 */
export async function conferirAnexos({ dirDoSite, anexos }) {
  if (anexos === undefined || anexos === null) return null;
  const { draft, items } = /** @type {{ draft?: unknown, items?: unknown }} */ (anexos);
  if (typeof anexos !== "object" || !Array.isArray(items)) throw httpError(400, "Anexos inválidos.");
  if (!items.length) return null;
  if (!RASCUNHO.test(String(draft))) throw httpError(400, "Rascunho de anexos inválido.");
  if (items.length > MAX_ANEXOS) throw httpError(400, `Um pedido leva até ${MAX_ANEXOS} arquivos.`);

  const guardados = new Set(await arquivosDo(path.join(dirAnexos(dirDoSite), String(draft))));
  const vistos = new Set();
  const itens = items.map((item) => {
    const arquivo = String(item?.file ?? "");
    if (!guardados.has(arquivo) || vistos.has(arquivo)) {
      throw httpError(400, "Um dos arquivos anexados não está mais no painel. Anexe de novo.");
    }
    vistos.add(arquivo);
    return { arquivo, nome: nomeOriginal(item?.name) || arquivo, usar: item?.use === true };
  });
  return { pasta: String(draft), itens };
}

/**
 * Deixa para o motor a lista do pedido que vai para a fila — ou apaga a de um
 * pedido anterior que não chegou a rodar, quando este não tem anexo. Um site
 * só tem um ajuste pendente por vez, então a lista é uma só.
 *
 * @param {string} dirDoSite
 * @param {Awaited<ReturnType<typeof conferirAnexos>>} lista
 */
export async function gravarPendente(dirDoSite, lista) {
  const dir = dirAnexos(dirDoSite);
  const arquivo = path.join(dir, "pendente.json");
  if (!lista) {
    await fs.rm(arquivo, { force: true });
    return;
  }
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(arquivo, `${JSON.stringify(lista, null, 2)}\n`);
  await limparRascunhos(dir, lista.pasta);
}

/**
 * Deixa para o motor o texto do pedido de ajuste e a escolha de ajuste livre,
 * em `.session/pedido-pendente.json` — ou apaga o de um pedido que não entrou
 * na fila. O motor lê o arquivo ao abrir a etapa: o texto não passa pela linha
 * de comando, que no Windows corta perto de 8 mil caracteres. Como a lista dos
 * anexos, há um só por site.
 *
 * @param {string} dirDoSite
 * @param {{ pedido: string, livre: boolean } | null} dados
 */
export async function gravarPedidoPendente(dirDoSite, dados) {
  const arquivo = path.join(dirDoSite, ".session", "pedido-pendente.json");
  if (!dados) {
    await fs.rm(arquivo, { force: true });
    return;
  }
  await fs.mkdir(path.dirname(arquivo), { recursive: true });
  await fs.writeFile(arquivo, `${JSON.stringify({ pedido: dados.pedido, livre: dados.livre === true }, null, 2)}\n`);
}

/** Apaga os rascunhos mais antigos, menos o do pedido atual. */
async function limparRascunhos(dir, atual) {
  const entradas = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
  const pastas = [];
  for (const entrada of entradas) {
    if (!entrada.isDirectory() || !RASCUNHO.test(entrada.name) || entrada.name === atual) continue;
    const { mtimeMs } = await fs.stat(path.join(dir, entrada.name));
    pastas.push({ nome: entrada.name, mtimeMs });
  }
  pastas.sort((a, b) => b.mtimeMs - a.mtimeMs);
  for (const { nome } of pastas.slice(RASCUNHOS_GUARDADOS - 1)) {
    await fs.rm(path.join(dir, nome), { recursive: true, force: true });
  }
}
