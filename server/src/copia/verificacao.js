import { createReadStream } from "node:fs";
import fs from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import { mimeOfName } from "../archive/entry-type.js";
import { esperarRede, rolarAteOFim, VIEWPORT_CELULAR, VIEWPORT_DESKTOP } from "./captura.js";
import { compararNoNavegador, fontesProntas, imagensProntas } from "./no-navegador.js";

/**
 * A prova da cópia: abre o original e a cópia no mesmo navegador, no computador
 * e no celular, e compara as telas pixel a pixel. "100% fiel" só é dito quando a
 * medida confirma.
 *
 * Três cuidados, para o número valer:
 *
 * - **a cópia roda sozinha**: todo pedido dela ao site original é barrado e
 *   anotado. O que depende do servidor antigo aparece aqui, e não no dia em que
 *   ele sair do ar;
 * - **o que muda sozinho não conta**: o original é fotografado duas vezes, e o
 *   que difere entre as duas (carrossel, vídeo, contador) sai da comparação;
 * - **a mesma tela, com tudo carregado**: as duas rolam até o fim e voltam, com
 *   as animações paradas, antes da foto.
 */

/**
 * Abaixo disto a tela é dada como diferente. A régua é alta de propósito: a nota é
 * sobre a página inteira, e uma logo faltando numa página longa ainda dá 99,95%.
 * Uma cópia certa mede 99,9996% ou mais.
 */
export const FIDELIDADE_IDENTICA = 0.9999;
/** Quanto um canal de cor pode variar sem contar como diferença (suavização de fonte). */
const TOLERANCIA_DE_COR = 24;
/** Páginas comparadas: num site grande, as primeiras cobrem os modelos usados. */
export const MAX_PAGINAS_COMPARADAS = 10;
const LARGURA_DA_MINIATURA = 560;
const PASTA_DA_PREVIA = "previa-da-copia";

/**
 * O tipo que uma hospedagem de verdade daria. O `mimeOfName` do painel é feito para
 * mostrar arquivos com segurança, e entrega script como binário: num módulo, o
 * navegador recusaria, e a cópia pareceria quebrada sem estar.
 */
const TIPO_DA_HOSPEDAGEM = {
  ".js": "text/javascript",
  ".mjs": "text/javascript",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".ttf": "font/ttf",
  ".otf": "font/otf",
  ".eot": "application/vnd.ms-fontobject",
  ".ico": "image/x-icon",
  ".webmanifest": "application/manifest+json",
};
const tipoDoArquivo = (arquivo) =>
  TIPO_DA_HOSPEDAGEM[path.extname(arquivo).toLowerCase()] ?? mimeOfName(arquivo) ?? "application/octet-stream";

/**
 * Serve a pasta do site em `/` e na pasta `/previa-da-copia/`, do jeito que a
 * hospedagem serviria: `pasta/` entrega `pasta/index.html`.
 *
 * @param {string} raiz
 */
export async function servirSite(raiz) {
  const raizResolvida = path.resolve(raiz);
  const servidor = http.createServer(async (pedido, resposta) => {
    try {
      let caminho = decodeURIComponent(new URL(pedido.url ?? "/", "http://local").pathname);
      if (caminho === `/${PASTA_DA_PREVIA}`) {
        resposta.writeHead(301, { Location: `/${PASTA_DA_PREVIA}/` }).end();
        return;
      }
      if (caminho.startsWith(`/${PASTA_DA_PREVIA}/`)) caminho = caminho.slice(PASTA_DA_PREVIA.length + 1);
      let alvo = path.resolve(raizResolvida, `.${caminho}`);
      if (alvo !== raizResolvida && !alvo.startsWith(raizResolvida + path.sep)) {
        resposta.writeHead(403).end();
        return;
      }
      let info = await fs.stat(alvo).catch(() => null);
      if (info?.isDirectory()) {
        if (!caminho.endsWith("/")) {
          resposta.writeHead(301, { Location: `${pedido.url}/` }).end();
          return;
        }
        alvo = path.join(alvo, "index.html");
        info = await fs.stat(alvo).catch(() => null);
      }
      if (!info?.isFile()) {
        resposta.writeHead(404, { "Content-Type": "text/plain" }).end("404");
        return;
      }
      resposta.writeHead(200, { "Content-Type": tipoDoArquivo(alvo), "Content-Length": info.size });
      createReadStream(alvo).pipe(resposta);
    } catch {
      resposta.writeHead(500).end();
    }
  });
  await new Promise((pronto) => servidor.listen(0, "127.0.0.1", () => pronto(undefined)));
  const endereco = servidor.address();
  const porta = typeof endereco === "object" && endereco ? endereco.port : 0;
  return {
    porta,
    url: (arquivo) => `http://127.0.0.1:${porta}/${encodeURI(arquivo.replace(/(^|\/)index\.html$/, "$1"))}`,
    urlNaPrevia: (arquivo) => `http://127.0.0.1:${porta}/${PASTA_DA_PREVIA}/${encodeURI(arquivo.replace(/(^|\/)index\.html$/, "$1"))}`,
    fechar: () =>
      new Promise((pronto) => {
        servidor.closeAllConnections?.();
        servidor.close(() => pronto(undefined));
      }),
  };
}

const dataUrl = (png) => `data:image/png;base64,${png.toString("base64")}`;
const bytesDoJpeg = (dados) => Buffer.from(dados.slice(dados.indexOf(",") + 1), "base64");

/** Abre a página e deixa tudo carregado antes da foto. */
async function fotografar(contexto, endereco) {
  const pagina = await contexto.newPage();
  try {
    await pagina.goto(endereco, { waitUntil: "load", timeout: 45_000 }).catch(() => undefined);
    await esperarRede(pagina);
    await rolarAteOFim(pagina).catch(() => undefined);
    await esperarRede(pagina);
    await pagina.evaluate(fontesProntas).catch(() => undefined);
    await pagina.evaluate(imagensProntas).catch(() => undefined);
    await pagina.waitForTimeout(400);
    return await pagina.screenshot({ fullPage: true, animations: "disabled", caret: "hide", type: "png", timeout: 60_000 });
  } finally {
    await pagina.close().catch(() => undefined);
  }
}

/**
 * Compara cada página da cópia com o original.
 *
 * @param {{
 *   navegador: import("playwright-core").Browser,
 *   pastaDoSite: string,
 *   paginas: Array<{ endereco: string, arquivo: string }>,
 *   hosts: string[],
 *   guarda: ReturnType<typeof import("./rede.js").criarGuardaDeRede>,
 *   pastaDeTelas: string,
 *   sinal?: AbortSignal,
 *   aoProgredir?: (atual: string) => void,
 *   aoCancelar?: () => Error,
 * }} params
 * `pastaDeTelas`: onde gravar as miniaturas (`<pagina>-<tela>-original.jpg` etc.)
 */
export async function compararComOOriginal({ navegador, pastaDoSite, paginas, hosts, guarda, pastaDeTelas, sinal, aoProgredir, aoCancelar }) {
  await fs.mkdir(pastaDeTelas, { recursive: true });
  const servidor = await servirSite(pastaDoSite);
  const hostsDoOriginal = new Set(hosts.map((host) => host.toLowerCase()));
  const paginaDeComparar = await navegador.newPage();

  /** @type {Set<string>} pedidos que a cópia fez ao site original */
  const dependencias = new Set();
  /** @type {Set<string>} arquivos que a cópia pediu e não existem */
  const faltando = new Set();
  /** @type {Set<string>} */
  const errosDaCopia = new Set();
  /** @type {Set<string>} */
  const errosDoOriginal = new Set();

  const abrir = async ({ viewport, celular, copia }) => {
    const contexto = await navegador.newContext({
      viewport,
      isMobile: celular,
      hasTouch: celular,
      deviceScaleFactor: 1,
      serviceWorkers: "block",
      locale: "pt-BR",
      reducedMotion: "no-preference",
      userAgent:
        `Mozilla/5.0 ${celular ? "(Linux; Android 14; Pixel 8)" : "(Windows NT 10.0; Win64; x64)"} AppleWebKit/537.36 (KHTML, like Gecko) ` +
        `Chrome/${navegador.version()} ${celular ? "Mobile " : ""}Safari/537.36`,
    });
    await contexto.route("**/*", async (rota) => {
      const pedido = rota.request();
      let url;
      try {
        url = new URL(pedido.url());
      } catch {
        return rota.abort().catch(() => undefined);
      }
      if (url.protocol !== "http:" && url.protocol !== "https:") return rota.continue().catch(() => undefined);
      const local = url.hostname === "127.0.0.1" && Number(url.port) === servidor.porta;
      if (pedido.method() !== "GET" && pedido.method() !== "HEAD") return rota.abort("blockedbyclient").catch(() => undefined);
      if (copia && !local && hostsDoOriginal.has(url.hostname.toLowerCase())) {
        dependencias.add(url.href);
        return rota.abort("blockedbyclient").catch(() => undefined);
      }
      if (!local && !(await guarda.hostPermitido(url.hostname))) return rota.abort("blockedbyclient").catch(() => undefined);
      return rota.continue().catch(() => undefined);
    });
    contexto.on("page", (pagina) => {
      pagina.on("pageerror", (erro) => (copia ? errosDaCopia : errosDoOriginal).add(String(erro?.message ?? erro).slice(0, 200)));
      if (copia) {
        pagina.on("response", (resposta) => {
          if (resposta.status() >= 400 && new URL(resposta.url()).port === String(servidor.porta)) {
            faltando.add(decodeURI(new URL(resposta.url()).pathname));
          }
        });
      }
    });
    return contexto;
  };

  /** @type {Array<Record<string, any>>} */
  const telas = [];
  let previa = null;

  try {
    const lista = paginas.slice(0, MAX_PAGINAS_COMPARADAS);
    /* eslint-disable no-await-in-loop -- uma tela de cada vez: as fotos ocupam memória */
    for (const [dispositivo, viewport, celular] of /** @type {const} */ ([
      ["computador", VIEWPORT_DESKTOP, false],
      ["celular", VIEWPORT_CELULAR, true],
    ])) {
      const original = await abrir({ viewport, celular, copia: false });
      const copia = await abrir({ viewport, celular, copia: true });
      try {
        for (const [indice, pagina] of lista.entries()) {
          if (sinal?.aborted) throw aoCancelar?.() ?? new Error("Cancelada.");
          aoProgredir?.(`${pagina.endereco} (${dispositivo})`);
          const fotoOriginal = await fotografar(original, pagina.endereco);
          const fotoRuido = await fotografar(original, pagina.endereco);
          const fotoCopia = await fotografar(copia, servidor.url(pagina.arquivo));
          const medida = await paginaDeComparar.evaluate(compararNoNavegador, {
            a: dataUrl(fotoOriginal),
            b: dataUrl(fotoCopia),
            ruido: dataUrl(fotoRuido),
            tolerancia: TOLERANCIA_DE_COR,
            largura: LARGURA_DA_MINIATURA,
          });
          const nome = `${indice + 1}-${dispositivo}`;
          await fs.writeFile(path.join(pastaDeTelas, `${nome}-original.jpg`), bytesDoJpeg(medida.telaOriginal));
          await fs.writeFile(path.join(pastaDeTelas, `${nome}-copia.jpg`), bytesDoJpeg(medida.telaCopia));
          await fs.writeFile(path.join(pastaDeTelas, `${nome}-diferenca.jpg`), bytesDoJpeg(medida.telaDiferenca));
          telas.push({
            pagina: new URL(pagina.endereco).pathname,
            dispositivo,
            igual: medida.igual,
            variavel: medida.variavel,
            alturaOriginal: medida.alturaOriginal,
            alturaCopia: medida.alturaCopia,
            nome,
          });

          // A entrada também precisa abrir dentro de uma pasta: é assim que o cliente vê a prévia.
          if (indice === 0 && !celular) {
            const fotoPrevia = await fotografar(copia, servidor.urlNaPrevia(pagina.arquivo));
            const naPrevia = await paginaDeComparar.evaluate(compararNoNavegador, {
              a: dataUrl(fotoOriginal),
              b: dataUrl(fotoPrevia),
              ruido: dataUrl(fotoRuido),
              tolerancia: TOLERANCIA_DE_COR,
              largura: 16,
            });
            previa = { igual: naPrevia.igual, ok: naPrevia.igual >= FIDELIDADE_IDENTICA };
          }
        }
      } finally {
        await original.close().catch(() => undefined);
        await copia.close().catch(() => undefined);
      }
    }
    /* eslint-enable no-await-in-loop */
  } finally {
    await paginaDeComparar.close().catch(() => undefined);
    await servidor.fechar();
  }

  const fidelidade = telas.length ? Math.min(...telas.map((tela) => tela.igual)) : 0;
  const errosNovos = [...errosDaCopia].filter((erro) => !errosDoOriginal.has(erro));
  return {
    fidelidade,
    identica: fidelidade >= FIDELIDADE_IDENTICA && dependencias.size === 0 && faltando.size === 0 && errosNovos.length === 0,
    telas,
    paginasComparadas: Math.min(paginas.length, MAX_PAGINAS_COMPARADAS),
    paginasNoTotal: paginas.length,
    dependencias: [...dependencias].slice(0, 40),
    faltando: [...faltando].slice(0, 40),
    errosNovos: errosNovos.slice(0, 20),
    previa,
  };
}
