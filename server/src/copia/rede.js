import { lookup as resolverNome, promises as dns } from "node:dns";
import http from "node:http";
import https from "node:https";
import { BlockList, isIP } from "node:net";
import { createBrotliDecompress, createGunzip, createInflate } from "node:zlib";
import { httpError } from "../http.js";

/**
 * A rede da cópia de um site.
 *
 * Quem pede a cópia digita um endereço, e o painel roda dentro da rede da
 * empresa: sem esta trava, "copiar http://192.168.0.1" entregaria a tela do
 * roteador, e um site qualquer poderia redirecionar o painel para a máquina em
 * que ele próprio roda. Só sai daqui o que aponta para a internet, conferido em
 * cada redirecionamento e no endereço que o sistema de fato resolveu.
 */

const FORA_DA_INTERNET = new BlockList();
for (const [rede, bits] of /** @type {Array<[string, number]>} */ ([
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["192.88.99.0", 24],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
])) {
  FORA_DA_INTERNET.addSubnet(rede, bits, "ipv4");
}
for (const [rede, bits] of /** @type {Array<[string, number]>} */ ([
  ["::", 128],
  ["::1", 128],
  ["64:ff9b::", 96],
  ["2001:db8::", 32],
  ["fc00::", 7],
  ["fe80::", 10],
  ["fec0::", 10],
  ["ff00::", 8],
  // Formas que embrulham um IPv4 (`::127.0.0.1`, 6to4, Teredo): não são endereços
  // de site, e a primeira chegava a passar como "internet".
  ["::", 96],
  ["2002::", 16],
  ["2001::", 32],
])) {
  FORA_DA_INTERNET.addSubnet(rede, bits, "ipv6");
}

/** @param {string} ip */
export function enderecoDaInternet(ip) {
  const limpo = ip.toLowerCase().split("%")[0].replace(/^::ffff:(?=\d+\.)/, "");
  const versao = isIP(limpo);
  if (!versao) return false;
  return !FORA_DA_INTERNET.check(limpo, versao === 4 ? "ipv4" : "ipv6");
}

/**
 * @param {{ permitirRedeLocal?: boolean }} [opcoes] `permitirRedeLocal`: só os
 *   testes, que servem o site de exemplo nesta máquina
 */
export function criarGuardaDeRede({ permitirRedeLocal = false } = {}) {
  /** @type {Map<string, Promise<boolean>>} */
  const conferidos = new Map();

  /** O host responde só em endereços da internet? */
  const hostPermitido = (host) => {
    if (permitirRedeLocal) return Promise.resolve(true);
    const limpo = host.replace(/^\[|\]$/g, "");
    if (isIP(limpo)) return Promise.resolve(enderecoDaInternet(limpo));
    if (/(^|\.)(localhost|local|internal|intranet|lan|home|corp)$/i.test(limpo)) return Promise.resolve(false);
    let conferido = conferidos.get(limpo);
    if (!conferido) {
      conferido = dns
        .lookup(limpo, { all: true })
        .then((lista) => lista.length > 0 && lista.every((item) => enderecoDaInternet(item.address)))
        .catch(() => false);
      conferidos.set(limpo, conferido);
    }
    return conferido;
  };

  /**
   * O `lookup` das conexões do Node: confere o endereço que vai ser usado, e
   * não só o que foi visto antes — um nome pode responder outra coisa na hora
   * de conectar.
   */
  const lookup = (host, opcoes, responder) => {
    resolverNome(host, opcoes, (erro, endereco, familia) => {
      if (erro) return responder(erro, endereco, familia);
      const lista = Array.isArray(endereco) ? endereco.map((item) => item.address) : [endereco];
      if (!permitirRedeLocal && !lista.every((ip) => enderecoDaInternet(ip))) {
        return responder(Object.assign(new Error(`${host} aponta para fora da internet.`), { code: "ENDERECO_BLOQUEADO" }), endereco, familia);
      }
      responder(null, endereco, familia);
    });
  };

  return { hostPermitido, lookup, permitirRedeLocal };
}

/**
 * O endereço digitado, conferido: `cliente.com.br` vira `https://cliente.com.br/`.
 *
 * @param {unknown} entrada
 * @param {{ permitirRedeLocal?: boolean }} [opcoes]
 * @returns {URL}
 */
export function enderecoDoSite(entrada, { permitirRedeLocal = false } = {}) {
  const texto = typeof entrada === "string" ? entrada.trim() : "";
  if (!texto) throw httpError(400, "Informe o endereço do site a copiar.");
  if (texto.length > 2000) throw httpError(400, "Endereço longo demais.");
  const comProtocolo = /^[a-z][a-z0-9+.-]*:\/\//i.test(texto) ? texto : `https://${texto}`;
  let url;
  try {
    url = new URL(comProtocolo);
  } catch {
    throw httpError(400, "Esse endereço não é válido. Exemplo: https://cliente.com.br");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw httpError(400, "Só dá para copiar endereços http ou https.");
  }
  if (url.username || url.password) throw httpError(400, "O endereço não pode ter usuário e senha.");
  if (!permitirRedeLocal) {
    if (url.port && url.port !== "80" && url.port !== "443") {
      throw httpError(400, "Só dá para copiar sites nas portas de sempre (80 e 443).");
    }
    if (!url.hostname.includes(".")) throw httpError(400, "Esse endereço não é válido. Exemplo: https://cliente.com.br");
  }
  url.hash = "";
  return url;
}

const TEMPO_DE_DOWNLOAD_MS = 60_000;
const MAX_REDIRECIONAMENTOS = 6;

function descompactar(resposta) {
  const codificacao = String(resposta.headers["content-encoding"] ?? "").toLowerCase();
  if (codificacao === "gzip" || codificacao === "x-gzip") return resposta.pipe(createGunzip());
  if (codificacao === "br") return resposta.pipe(createBrotliDecompress());
  if (codificacao === "deflate") return resposta.pipe(createInflate());
  return resposta;
}

/**
 * Baixa um endereço, seguindo redirecionamentos, sempre pela guarda.
 *
 * @param {URL} inicio
 * @param {{ guarda: ReturnType<typeof criarGuardaDeRede>, userAgent: string, maxBytes: number, sinal?: AbortSignal }} opcoes
 * @returns {Promise<{ status: number, contentType: string | null, corpo: Buffer, url: URL } | { excedeu: true, url: URL }>}
 */
export async function baixar(inicio, { guarda, userAgent, maxBytes, sinal }) {
  let url = inicio;
  for (let salto = 0; salto <= MAX_REDIRECIONAMENTOS; salto += 1) {
    if (!(await guarda.hostPermitido(url.hostname))) {
      throw Object.assign(new Error(`${url.hostname} aponta para fora da internet.`), { code: "ENDERECO_BLOQUEADO" });
    }
    const atual = url;
    const resposta = await new Promise((aceitar, recusar) => {
      const modulo = atual.protocol === "https:" ? https : http;
      const pedido = modulo.get(
        atual,
        {
          lookup: guarda.lookup,
          headers: { "User-Agent": userAgent, Accept: "*/*", "Accept-Encoding": "gzip, br" },
          timeout: TEMPO_DE_DOWNLOAD_MS,
          signal: sinal,
        },
        aceitar,
      );
      pedido.on("timeout", () => pedido.destroy(new Error(`Tempo esgotado baixando ${atual.href}`)));
      pedido.on("error", recusar);
    });

    const status = resposta.statusCode ?? 0;
    if (status >= 300 && status < 400 && resposta.headers.location) {
      resposta.resume();
      const proximo = new URL(resposta.headers.location, atual);
      if (proximo.protocol !== "http:" && proximo.protocol !== "https:") {
        throw new Error(`Redirecionamento para ${proximo.protocol} recusado.`);
      }
      url = proximo;
      continue;
    }

    const declarado = Number(resposta.headers["content-length"] ?? 0);
    if (declarado > maxBytes) {
      resposta.destroy();
      return { excedeu: true, url };
    }
    const pedacos = [];
    let total = 0;
    for await (const pedaco of descompactar(resposta)) {
      total += pedaco.length;
      if (total > maxBytes) {
        resposta.destroy();
        return { excedeu: true, url };
      }
      pedacos.push(pedaco);
    }
    const contentType = resposta.headers["content-type"] ?? null;
    return { status, contentType, corpo: Buffer.concat(pedacos), url };
  }
  throw new Error(`Redirecionamentos demais em ${inicio.href}.`);
}
