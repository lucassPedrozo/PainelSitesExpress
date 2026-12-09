import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { arquivoDaPagina, arquivoDoRecurso, criarRegistroDeArquivos, enderecoRelativo, pastaExterna, tipoBase } from "./caminhos.js";
import { linksNoNavegador, rolarNoNavegador } from "./no-navegador.js";
import { baixar } from "./rede.js";
import { charsetDe, reescreverCss, reescreverHtml, trocarEnderecosNoTexto } from "./reescrita.js";

/**
 * A captura de um site pelo endereço.
 *
 * Quem abre as páginas é o Chrome: um site moderno decide no navegador o que
 * carrega (imagem preguiçosa, fonte, pedaço de script), e só abrindo a página
 * dá para saber. O painel grava o que o servidor respondeu — e não a página já
 * montada —, então os scripts do site continuam rodando na cópia como rodavam
 * no original, com animação, menu e galeria.
 *
 * Em três etapas:
 *
 * 1. **páginas** — abre cada página (a partir do endereço, do sitemap e dos
 *    links), rola até o fim e aciona o que carrega só com interação; guarda cada
 *    resposta. A navegação é só leitura: pedido que não seja GET é barrado, então
 *    formulário nenhum é enviado;
 * 2. **completar** — lê o que veio (HTML, CSS, scripts) atrás do que o navegador
 *    não chegou a pedir: fontes de outro estilo, `srcset`, `:hover`, documentos;
 * 3. **montar** — grava os arquivos com o mesmo caminho do original e troca só
 *    os endereços, por relativos: o site funciona na pasta da área de aprovação
 *    e na raiz do domínio, sem depender do servidor antigo.
 */

/**
 * @typedef {{
 *   url: URL,
 *   tipo: "pagina" | "recurso",
 *   contentType: string | null,
 *   hash: string,
 *   tamanho: number,
 *   caminho?: string,
 *   lido?: boolean,
 * }} Item
 *
 * @typedef {{
 *   maxPaginas: number,
 *   maxArquivos: number,
 *   maxBytes: number,
 *   maxBytesPorArquivo: number,
 * }} Limites
 */

/** Os tetos do envio ao GitHub (`local/site-source.js`), com folga para o que ainda entra. */
export const LIMITES_PADRAO = Object.freeze({
  maxPaginas: 300,
  maxArquivos: 2900,
  maxBytes: 480 * 1024 * 1024,
  maxBytesPorArquivo: 50 * 1024 * 1024,
});

const TEMPO_DA_PAGINA_MS = 45_000;
const TEMPO_DE_REDE_PARADA_MS = 8_000;
const DOWNLOADS_SIMULTANEOS = 4;
/** O celular só traz o que o computador não trouxe: as primeiras páginas bastam. */
const PAGINAS_NO_CELULAR = 8;

export const VIEWPORT_DESKTOP = { width: 1440, height: 900 };
export const VIEWPORT_CELULAR = { width: 390, height: 844 };

/** Parâmetros de campanha: o mesmo endereço, com outra origem de visita. */
const PARAMETRO_DE_RASTREIO = /^(utm_.+|fbclid|gclid|gbraid|wbraid|msclkid|mc_[ce]id|ref|_ga)$/i;
/** Query que só existe com o servidor rodando: busca, carrinho, resposta a comentário. */
const QUERY_DINAMICA = /(^|&)(s|q|search|replytocom|add-to-cart|share|action|preview|ver|nonce|_wpnonce|redirect_to|login|logout)=/i;
const CAMINHO_DE_FORA = /(^|\/)(wp-admin|wp-login\.php|xmlrpc\.php|wp-json|wp-cron\.php|feed|comments|trackback|cart|carrinho|checkout|finalizar-compra|my-account|minha-conta|login|logout|entrar|sair|admin|painel)(\/|$)/i;
const CAMINHO_DE_ARQUIVO = /\.(pdf|docx?|xlsx?|pptx?|csv|zip|rar|7z|txt|xml|json|png|jpe?g|gif|webp|avif|svg|ico|bmp|mp4|webm|ogg|ogv|mp3|wav|m4a|css|js|woff2?|ttf|otf|eot)$/i;

/** Quem mede e quem anuncia: copiar não faz sentido, e o endereço original continua valendo. */
export const RASTREADOR = /(^|\.)(google-analytics\.com|googletagmanager\.com|doubleclick\.net|googleadservices\.com|googlesyndication\.com|facebook\.(com|net)|hotjar\.com|clarity\.ms|tiktok\.com|linkedin\.com|hubspot\.com|rdstation\.com\.br|tawk\.to|jivosite\.com|crisp\.chat|recaptcha\.net|google\.com|gstatic\.com\/recaptcha)$/i;
/** De onde vêm bibliotecas prontas: arquivo fixo, que pode morar junto do site. */
const CDN_DE_BIBLIOTECA = /(^|\.)(cdnjs\.cloudflare\.com|cdn\.jsdelivr\.net|unpkg\.com|ajax\.googleapis\.com|code\.jquery\.com|stackpath\.bootstrapcdn\.com|maxcdn\.bootstrapcdn\.com|use\.fontawesome\.com|kit-free\.fontawesome\.com|cdn\.tailwindcss\.com|fonts\.googleapis\.com|fonts\.gstatic\.com|i0\.wp\.com|i1\.wp\.com|i2\.wp\.com|c0\.wp\.com|s\.w\.org)$/i;

/** Parecem páginas, mas são a parede de um serviço anti-robô. */
const PAREDE_ANTI_ROBO = /<title>\s*(just a moment|attention required|checking your browser|verifying you are human)/i;

/** A cópia foi cancelada por quem pediu. */
export class CopiaCancelada extends Error {
  constructor() {
    super("A cópia foi cancelada.");
    this.status = 409;
    this.expose = true;
  }
}

/** O site recusou a cópia, ou não há o que copiar: a mensagem é para a pessoa. */
export class CopiaRecusada extends Error {
  /** @param {string} mensagem */
  constructor(mensagem) {
    super(mensagem);
    this.status = 422;
    this.expose = true;
  }
}

/* ------------------------------------------------------------------ *
 * Regras puras
 * ------------------------------------------------------------------ */

/**
 * O host e a outra forma dele, com e sem `www`: um site costuma responder nos
 * dois, e os endereços dentro dele misturam as duas.
 * @param {string} host
 */
export const hostsDoSite = (host) => {
  const semWww = host.replace(/^www\./i, "").toLowerCase();
  return [host.toLowerCase(), semWww, `www.${semWww}`].filter((item, indice, lista) => lista.indexOf(item) === indice);
};

/** Tira o que não muda a página: âncora e parâmetros de campanha. */
function semRuido(url) {
  const limpa = new URL(url.href);
  limpa.hash = "";
  for (const nome of [...limpa.searchParams.keys()]) {
    if (PARAMETRO_DE_RASTREIO.test(nome)) limpa.searchParams.delete(nome);
  }
  return limpa;
}

/** A identidade de uma página do site: sem host nem protocolo, com a barra final decidida. */
export function chaveDaPagina(url) {
  const limpa = semRuido(url);
  const caminho = limpa.pathname.endsWith("/") || path.posix.extname(limpa.pathname) ? limpa.pathname : `${limpa.pathname}/`;
  return `${caminho}${limpa.search}`;
}

/**
 * O que fazer com um link para o próprio site.
 * @param {URL} url
 * @returns {"pagina" | "arquivo" | "ignorar"}
 */
export function classificarLink(url) {
  const { pathname } = url;
  const query = semRuido(url).search.replace(/^\?/, "");
  if (CAMINHO_DE_FORA.test(pathname)) return "ignorar";
  if (query && QUERY_DINAMICA.test(query)) return "ignorar";
  if (CAMINHO_DE_ARQUIVO.test(pathname)) return "arquivo";
  return "pagina";
}

/**
 * Vale trazer este recurso para dentro do site?
 *
 * Tudo do próprio site vem. De fora, vêm imagem, fonte, CSS e vídeo — somem se o
 * outro servidor sair do ar, e não têm comportamento. Script de fora só vem
 * quando é biblioteca publicada: o de um serviço (chat, formulário, medição)
 * precisa falar com a origem dele.
 *
 * @param {URL} url
 * @param {{ doSite: boolean, ehScript: boolean }} contexto
 */
export function deveTrazer(url, { doSite, ehScript }) {
  if (doSite) return true;
  if (RASTREADOR.test(url.hostname)) return false;
  return ehScript ? CDN_DE_BIBLIOTECA.test(url.hostname) : true;
}

/**
 * Formulário que dependia do servidor antigo: na cópia ele aparece igual, mas
 * não tem para onde enviar. Um formulário cujo destino é outro serviço continua
 * funcionando e fica de fora.
 *
 * @param {{ action: string | null, method: string, senha: boolean }} formulario
 * @param {URL} pagina
 * @param {(url: URL) => boolean} doSite
 * @returns {"envio" | "busca" | "login" | null}
 */
export function formularioDoServidor({ action, method, senha }, pagina, doSite) {
  let destino = pagina;
  try {
    if (action) destino = new URL(action, pagina);
  } catch {
    return null;
  }
  if (!/^https?:$/.test(destino.protocol) || !doSite(destino)) return null;
  if (senha) return "login";
  return method === "post" ? "envio" : "busca";
}

/* ------------------------------------------------------------------ *
 * O que o navegador faz em cada página
 * ------------------------------------------------------------------ */

/**
 * Rola até o fim, aos poucos: é o que faz a imagem preguiçosa e a animação de
 * entrada acontecerem. Com uma pausa de verdade em cada tela: passando rápido, a
 * galeria do Elementor não chegava a carregar, e saía em branco nas duas fotos —
 * a comparação dava 100% sem ter visto aquela parte.
 */
export async function rolarAteOFim(pagina) {
  await pagina.evaluate(rolarNoNavegador);
}

export const esperarRede = (pagina) => pagina.waitForLoadState("networkidle", { timeout: TEMPO_DE_REDE_PARADA_MS }).catch(() => undefined);

/**
 * Aciona o que carrega só com interação (o submenu, a galeria, as abas, o
 * carrossel), para o arquivo vir junto. Com a navegação presa e sem pedido que
 * não seja GET: nada sai da página, nada é enviado.
 */
async function acionarInteracoes(pagina) {
  const passar = pagina.locator('nav a, .menu-item > a, [aria-haspopup="true"]');
  for (let i = 0; i < Math.min(await passar.count().catch(() => 0), 12); i += 1) {
    await passar.nth(i).hover({ timeout: 800 }).catch(() => undefined);
  }
  const clicar = pagina.locator(
    [
      'a[href$=".jpg"]',
      'a[href$=".jpeg"]',
      'a[href$=".png"]',
      'a[href$=".webp"]',
      "[data-elementor-open-lightbox]",
      "[data-lightbox]",
      "[data-fancybox]",
      '[role="tab"]',
      "[aria-expanded]",
      ".swiper-button-next",
      ".elementor-tab-title",
      ".elementor-accordion-title",
    ].join(","),
  );
  for (let i = 0; i < Math.min(await clicar.count().catch(() => 0), 10); i += 1) {
    await clicar.nth(i).click({ timeout: 800 }).catch(() => undefined);
    await pagina.keyboard.press("Escape").catch(() => undefined);
  }
}

/* ------------------------------------------------------------------ *
 * A captura
 * ------------------------------------------------------------------ */

/**
 * @param {{
 *   inicio: URL,
 *   pastaDeTrabalho: string,
 *   navegador: import("playwright-core").Browser,
 *   guarda: ReturnType<typeof import("./rede.js").criarGuardaDeRede>,
 *   limites?: Limites,
 *   sinal?: AbortSignal,
 *   aoProgredir?: (progresso: { fase: string, paginas: number, arquivos: number, bytes: number, atual: string | null }) => void,
 * }} params
 *   `pastaDeTrabalho` recebe `site/` (o resultado) e `pedacos/` (o que foi baixado).
 */
export async function capturarSite({ inicio, pastaDeTrabalho, navegador, guarda, limites = LIMITES_PADRAO, sinal, aoProgredir }) {
  const pastaDePedacos = path.join(pastaDeTrabalho, "pedacos");
  const pastaDoSite = path.join(pastaDeTrabalho, "site");
  await fs.mkdir(pastaDePedacos, { recursive: true });

  const hosts = new Set(hostsDoSite(inicio.hostname));
  const doSite = (url) => hosts.has(url.hostname.toLowerCase());
  /** Endereços equivalentes numa mesma origem, para achar um arquivo pelo endereço. */
  const chaveDoRecurso = (url) => {
    const limpa = new URL(url.href);
    limpa.hash = "";
    return doSite(limpa) ? `site:${limpa.pathname}${limpa.search}` : limpa.href;
  };

  /** @type {Map<string, Item>} */
  const recursos = new Map();
  /** @type {Map<string, Item>} */
  const paginas = new Map();
  /** @type {Map<string, string>} */
  const redirecionadas = new Map();
  /** @type {Map<string, URL>} */
  const filaDePaginas = new Map();
  const paginasVistas = new Set();
  /** @type {Map<string, URL>} */
  const filaDeDownloads = new Map();
  const downloadsVistos = new Set();

  const relatorio = {
    paginasCopiadas: 0,
    arquivos: 0,
    bytes: 0,
    limitada: /** @type {string[]} */ ([]),
    naoAbriram: /** @type {Array<{ endereco: string, status: number | null }>} */ ([]),
    naoBaixados: /** @type {string[]} */ ([]),
    grandesDemais: /** @type {string[]} */ ([]),
    formularios: /** @type {Array<{ pagina: string, nome: string | null, tipo: string }>} */ ([]),
    scriptsDeFora: /** @type {string[]} */ ([]),
    linksParaOOriginal: /** @type {string[]} */ ([]),
  };
  let totalDeBytes = 0;

  const cancelou = () => {
    if (sinal?.aborted) throw new CopiaCancelada();
  };
  const avisar = (fase, atual = null) =>
    aoProgredir?.({ fase, paginas: paginas.size, arquivos: paginas.size + recursos.size, bytes: totalDeBytes, atual });

  /** Guarda os bytes pelo conteúdo: o mesmo arquivo em dois endereços ocupa um lugar só. */
  const guardarBytes = async (corpo) => {
    const hash = createHash("sha256").update(corpo).digest("hex");
    await fs.writeFile(path.join(pastaDePedacos, hash), corpo);
    return hash;
  };

  const coube = (tamanho, endereco) => {
    if (tamanho > limites.maxBytesPorArquivo) {
      relatorio.grandesDemais.push(endereco);
      return false;
    }
    if (paginas.size + recursos.size >= limites.maxArquivos) {
      if (!relatorio.limitada.includes("arquivos")) relatorio.limitada.push("arquivos");
      return false;
    }
    if (totalDeBytes + tamanho > limites.maxBytes) {
      if (!relatorio.limitada.includes("tamanho")) relatorio.limitada.push("tamanho");
      return false;
    }
    return true;
  };

  const guardarRecurso = async (url, contentType, corpo) => {
    const chave = chaveDoRecurso(url);
    if (recursos.has(chave) || !coube(corpo.length, url.href)) return;
    const hash = await guardarBytes(corpo);
    recursos.set(chave, { url, tipo: "recurso", contentType, hash, tamanho: corpo.length });
    totalDeBytes += corpo.length;
  };

  const guardarPagina = async (chave, url, contentType, corpo) => {
    if (paginas.has(chave) || !coube(corpo.length, url.href)) return;
    const hash = await guardarBytes(corpo);
    paginas.set(chave, { url, tipo: "pagina", contentType, hash, tamanho: corpo.length });
    totalDeBytes += corpo.length;
  };

  const pedirDownload = (url) => {
    const chave = chaveDoRecurso(url);
    if (downloadsVistos.has(chave) || recursos.has(chave)) return;
    downloadsVistos.add(chave);
    filaDeDownloads.set(chave, url);
  };

  const pedirPagina = (bruta) => {
    const url = semRuido(bruta);
    if (!doSite(url)) return;
    const destino = classificarLink(url);
    if (destino === "arquivo") return pedirDownload(url);
    if (destino !== "pagina") return;
    const chave = chaveDaPagina(url);
    if (paginasVistas.has(chave) || filaDePaginas.has(chave)) return;
    if (paginas.size + filaDePaginas.size >= limites.maxPaginas) {
      if (!relatorio.limitada.includes("paginas")) relatorio.limitada.push("paginas");
      return;
    }
    filaDePaginas.set(chave, url);
  };

  /* ---------------- 1. As páginas, pelo navegador ---------------- */

  /** Enquanto ligada, a página não sai do lugar: as interações não viram navegação. */
  let navegacaoPresa = false;

  const userAgent = navegador.version ? uaDoChrome(navegador.version()) : uaDoChrome("130.0.0.0");

  const abrirContexto = async (celular) => {
    const contexto = await navegador.newContext({
      viewport: celular ? VIEWPORT_CELULAR : VIEWPORT_DESKTOP,
      userAgent: celular ? uaDeCelular(navegador.version()) : userAgent,
      isMobile: celular,
      hasTouch: celular,
      deviceScaleFactor: celular ? 2 : 1,
      serviceWorkers: "block",
      locale: "pt-BR",
      acceptDownloads: false,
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
      const naPrincipal = pedido.isNavigationRequest() && pedido.frame().parentFrame() === null;
      const barrado =
        (pedido.method() !== "GET" && pedido.method() !== "HEAD") ||
        (navegacaoPresa && naPrincipal) ||
        !(await guarda.hostPermitido(url.hostname));
      return (barrado ? rota.abort("blockedbyclient") : rota.continue()).catch(() => undefined);
    });
    return contexto;
  };

  const anotarResposta = async (resposta) => {
    const pedido = resposta.request();
    if (pedido.method() !== "GET") return;
    let url;
    try {
      url = new URL(resposta.url());
    } catch {
      return;
    }
    if (url.protocol !== "http:" && url.protocol !== "https:") return;
    const tipoDoPedido = pedido.resourceType();
    const status = resposta.status();
    const noQuadroPrincipal = (() => {
      try {
        return pedido.frame().parentFrame() === null;
      } catch {
        return false;
      }
    })();
    const quadroDoSite = (() => {
      try {
        return doSite(new URL(pedido.frame().url()));
      } catch {
        return noQuadroPrincipal;
      }
    })();
    // O que um iframe de outro serviço (mapa, vídeo) carrega é dele.
    if (!noQuadroPrincipal && !quadroDoSite) return;

    if (tipoDoPedido === "document") {
      if (!noQuadroPrincipal && doSite(url)) pedirPagina(url);
      return;
    }
    const ehDoSite = doSite(url);
    if (tipoDoPedido === "script" && !ehDoSite && !deveTrazer(url, { doSite: false, ehScript: true })) {
      if (!RASTREADOR.test(url.hostname) && !relatorio.scriptsDeFora.includes(url.hostname)) relatorio.scriptsDeFora.push(url.hostname);
      return;
    }
    if (!deveTrazer(url, { doSite: ehDoSite, ehScript: tipoDoPedido === "script" })) return;
    if (tipoDoPedido === "fetch" || tipoDoPedido === "xhr" || tipoDoPedido === "websocket" || tipoDoPedido === "eventsource") {
      // Dado que o site lê em tempo de execução só vale copiar se é arquivo fixo dele.
      if (!ehDoSite || url.search || !path.posix.extname(url.pathname)) return;
    }
    // Vídeo chega em pedaços (206): o arquivo inteiro vem na etapa seguinte.
    if (status === 206) return pedirDownload(url);
    if (status < 200 || status >= 300) return;
    try {
      await guardarRecurso(url, resposta.headers()["content-type"] ?? null, await resposta.body());
    } catch {
      // A página saiu antes de o corpo chegar: baixa de novo depois.
      pedirDownload(url);
    }
  };

  /** Lê os endereços da página depois de pronta: menus montados por script também contam. */
  const linksDaPagina = (pagina) =>
    pagina
      .evaluate(linksNoNavegador)
      .catch(() => []);

  const visitar = async (contexto, url, { principal, primeira }) => {
    const pagina = await contexto.newPage();
    /** @type {Promise<void>[]} */
    const pendentes = [];
    pagina.on("response", (resposta) => pendentes.push(anotarResposta(resposta).catch(() => undefined)));
    pagina.on("popup", (janela) => void janela.close().catch(() => undefined));
    pagina.on("dialog", (dialogo) => void dialogo.dismiss().catch(() => undefined));
    navegacaoPresa = false;
    try {
      let resposta = null;
      try {
        resposta = await pagina.goto(url.href, { waitUntil: "load", timeout: TEMPO_DA_PAGINA_MS });
      } catch (/** @type {any} */ erro) {
        if (/download/i.test(erro?.message ?? "")) {
          pedirDownload(url);
          return;
        }
        if (!/timeout/i.test(erro?.name ?? "") && !/timeout/i.test(erro?.message ?? "")) {
          if (primeira) throw new CopiaRecusada(`O site não abriu: ${String(erro?.message ?? erro).split("\n")[0]}`);
          if (principal) relatorio.naoAbriram.push({ endereco: url.href, status: null });
          return;
        }
        // Passou do tempo com a página no ar: uma imagem de fora costuma segurar o `load`.
      }

      if (principal) {
        if (!resposta) {
          if (primeira) throw new CopiaRecusada("O site não respondeu a tempo. Confira o endereço e tente de novo.");
          relatorio.naoAbriram.push({ endereco: url.href, status: null });
          return;
        }
        const final = new URL(resposta.url());
        if (primeira && !doSite(final)) {
          // Redirecionou para outro domínio: é ele o site.
          for (const host of hostsDoSite(final.hostname)) hosts.add(host);
        }
        if (!doSite(final)) return;
        const status = resposta.status();
        const contentType = resposta.headers()["content-type"] ?? null;
        const corpo = await resposta.body().catch(() => null);
        if (status >= 400 || !corpo) {
          if (primeira) {
            throw new CopiaRecusada(
              status === 401 || status === 403 || status === 503
                ? `O site recusou o acesso automático (HTTP ${status}). Nesse caso, use a opção de enviar os arquivos do site.`
                : `O site respondeu com erro (HTTP ${status}). Confira o endereço e tente de novo.`,
            );
          }
          relatorio.naoAbriram.push({ endereco: url.href, status });
          return;
        }
        if (PAREDE_ANTI_ROBO.test(corpo.subarray(0, 4096).toString("latin1"))) {
          if (primeira) {
            throw new CopiaRecusada("O site tem uma proteção contra acesso automático, e o painel não a contorna. Use a opção de enviar os arquivos do site.");
          }
          relatorio.naoAbriram.push({ endereco: url.href, status });
          return;
        }
        if (!/html/.test(tipoBase(contentType))) {
          await guardarRecurso(final, contentType, corpo);
          return;
        }
        const chave = chaveDaPagina(final);
        const chavePedida = chaveDaPagina(url);
        if (chave !== chavePedida) redirecionadas.set(chavePedida, chave);
        paginasVistas.add(chave);
        await guardarPagina(chave, final, contentType, corpo);
      }

      await esperarRede(pagina);
      await rolarAteOFim(pagina).catch(() => undefined);
      await esperarRede(pagina);
      if (principal) {
        navegacaoPresa = true;
        await acionarInteracoes(pagina).catch(() => undefined);
        await esperarRede(pagina);
        for (const link of await linksDaPagina(pagina)) {
          try {
            pedirPagina(new URL(link));
          } catch {
            /* link que nem é endereço */
          }
        }
      }
      await Promise.all(pendentes);
    } finally {
      navegacaoPresa = false;
      await pagina.close().catch(() => undefined);
    }
  };

  /* ---------------- O que o site declara ter (sitemap) ---------------- */

  const lerSitemap = async (url, restantes) => {
    if (restantes <= 0) return;
    const resposta = await baixar(url, { guarda, userAgent, maxBytes: 10 * 1024 * 1024, sinal }).catch(() => null);
    if (!resposta || "excedeu" in resposta || resposta.status !== 200) return;
    const texto = resposta.corpo.toString("utf8");
    for (const m of texto.matchAll(/<loc>\s*(?:<!\[CDATA\[)?([^<\]]+)/gi)) {
      let achado;
      try {
        achado = new URL(m[1].trim());
      } catch {
        continue;
      }
      if (!doSite(achado)) continue;
      if (/\.xml(\.gz)?$/i.test(achado.pathname)) await lerSitemap(achado, restantes - 1);
      else pedirPagina(achado);
    }
  };

  /* ---------------- 2. O que o navegador não chegou a pedir ---------------- */

  const lerBytes = (item) => fs.readFile(path.join(pastaDePedacos, item.hash));

  const paraReferencia = (url, { ehScript, ehLink }) => {
    if (ehLink) return pedirPagina(url);
    const ehDoSite = doSite(url);
    if (!deveTrazer(url, { doSite: ehDoSite, ehScript })) {
      if (ehScript && !RASTREADOR.test(url.hostname) && !relatorio.scriptsDeFora.includes(url.hostname)) relatorio.scriptsDeFora.push(url.hostname);
      return;
    }
    pedirDownload(url);
  };

  const hostsDeTexto = () => [...hosts];

  const lerReferencias = async (item) => {
    if (item.lido) return;
    item.lido = true;
    const tipo = tipoBase(item.contentType);
    const bytes = await lerBytes(item);
    const texto = bytes.toString("latin1");

    const anotarNoTexto = (url) => {
      if (/\.[a-z0-9]{2,6}$/i.test(url.pathname) && classificarLink(url) === "arquivo") pedirDownload(url);
      return null;
    };

    if (item.tipo === "pagina") {
      reescreverHtml(texto, {
        base: item.url,
        charset: charsetDe(bytes, item.contentType),
        hosts: hostsDeTexto(),
        trocar: (url, referencia) => {
          if (referencia.tipo === "pagina") {
            if (referencia.elemento === "iframe" || referencia.elemento === "frame") {
              if (doSite(url)) pedirPagina(url);
            } else if (doSite(url)) {
              paraReferencia(url, { ehScript: false, ehLink: true });
            }
          } else {
            paraReferencia(url, { ehScript: referencia.elemento === "script", ehLink: false });
          }
          return null;
        },
        trocarNoTexto: anotarNoTexto,
      });
      return;
    }
    if (tipo === "text/css" || /\.css$/i.test(item.url.pathname)) {
      reescreverCss(texto, item.url, (url) => {
        paraReferencia(url, { ehScript: false, ehLink: false });
        return null;
      });
      return;
    }
    if (/javascript|json|xml/.test(tipo) || /\.(m?js|json)$/i.test(item.url.pathname)) {
      trocarEnderecosNoTexto(texto, hostsDeTexto(), anotarNoTexto);
    }
  };

  const baixarFila = async () => {
    const lote = [...filaDeDownloads.entries()];
    filaDeDownloads.clear();
    let proximo = 0;
    const trabalhador = async () => {
      while (proximo < lote.length) {
        cancelou();
        const [, url] = lote[proximo];
        proximo += 1;
        avisar("completar", url.href);
        try {
          const resposta = await baixar(url, { guarda, userAgent, maxBytes: limites.maxBytesPorArquivo, sinal });
          if ("excedeu" in resposta) relatorio.grandesDemais.push(url.href);
          else if (resposta.status >= 200 && resposta.status < 300) {
            // Link de "arquivo" que responde HTML é uma página com extensão esquisita.
            if (/html/.test(tipoBase(resposta.contentType)) && doSite(url)) pedirPaginaForcada(url);
            else await guardarRecurso(url, resposta.contentType, resposta.corpo);
          } else if (doSite(url)) relatorio.naoBaixados.push(url.href);
        } catch (/** @type {any} */ erro) {
          if (sinal?.aborted) throw new CopiaCancelada();
          if (erro?.code !== "ENDERECO_BLOQUEADO" && doSite(url)) relatorio.naoBaixados.push(url.href);
        }
      }
    };
    await Promise.all(Array.from({ length: DOWNLOADS_SIMULTANEOS }, trabalhador));
  };

  const pedirPaginaForcada = (url) => {
    const chave = chaveDaPagina(url);
    if (!paginasVistas.has(chave) && !filaDePaginas.has(chave)) filaDePaginas.set(chave, url);
  };

  /* ---------------- A volta completa ---------------- */

  const contextoDesktop = await abrirContexto(false);
  const contextoCelular = await abrirContexto(true);
  try {
    const chaveInicial = chaveDaPagina(inicio);
    filaDePaginas.set(chaveInicial, semRuido(inicio));
    let primeira = true;
    let paginasNoCelular = 0;

    /* eslint-disable no-await-in-loop -- a visita é uma página de cada vez, de propósito */
    while (filaDePaginas.size || filaDeDownloads.size) {
      while (filaDePaginas.size) {
        cancelou();
        const [chave, url] = /** @type {[string, URL]} */ (filaDePaginas.entries().next().value);
        filaDePaginas.delete(chave);
        if (paginasVistas.has(chave)) continue;
        paginasVistas.add(chave);
        avisar("paginas", url.href);
        await visitar(contextoDesktop, url, { principal: true, primeira });
        if (primeira) {
          primeira = false;
          if (!paginas.size) throw new CopiaRecusada("O endereço não respondeu com uma página. Confira o endereço e tente de novo.");
          const raiz = new URL("/", [...paginas.values()][0].url);
          for (const nome of ["sitemap_index.xml", "sitemap.xml", "wp-sitemap.xml"]) {
            await lerSitemap(new URL(nome, raiz), 3);
          }
        }
        if (paginasNoCelular < PAGINAS_NO_CELULAR && paginas.has(chave)) {
          paginasNoCelular += 1;
          await visitar(contextoCelular, url, { principal: false, primeira: false }).catch(() => undefined);
        }
      }
      cancelou();
      for (const item of [...paginas.values(), ...recursos.values()]) await lerReferencias(item);
      if (filaDeDownloads.size) await baixarFila();
    }
    /* eslint-enable no-await-in-loop */
  } finally {
    await contextoDesktop.close().catch(() => undefined);
    await contextoCelular.close().catch(() => undefined);
  }

  /* ---------------- 3. Montar ---------------- */

  avisar("montar");
  const registro = criarRegistroDeArquivos();
  for (const item of paginas.values()) {
    const prefixo = doSite(item.url) ? "" : pastaExterna(item.url.hostname);
    item.caminho = registro.reservar(arquivoDaPagina(item.url, prefixo), item.hash).caminho;
  }
  for (const item of recursos.values()) {
    const prefixo = doSite(item.url) ? "" : pastaExterna(item.url.hostname);
    item.caminho = registro.reservar(arquivoDoRecurso(item.url, item.contentType, prefixo), item.hash).caminho;
  }

  const paginaDoEndereco = (url) => {
    if (!doSite(url)) return null;
    const chave = chaveDaPagina(url);
    return paginas.get(redirecionadas.get(chave) ?? chave) ?? null;
  };

  /** Sem caminho conhecido: o site mantém os caminhos, então vale o caminho do endereço. */
  const relativoDoCaminho = (de, url, semCaminho) => {
    if (semCaminho) return enderecoRelativo(de, "index.html").replace(/\/$/, "");
    // O caminho vem codificado, e o `enderecoRelativo` codifica de novo.
    const alvo = decodificarCaminho(url.pathname).replace(/^\//, "");
    if (!alvo) return enderecoRelativo(de, "index.html") + url.search;
    if (alvo.endsWith("/")) return enderecoRelativo(de, `${alvo}index.html`) + url.search;
    return enderecoRelativo(de, alvo) + url.search;
  };

  const montarHtml = (item, bytes) => {
    const de = /** @type {string} */ (item.caminho);
    const charset = charsetDe(bytes, item.contentType);
    const { html, formularios } = reescreverHtml(bytes.toString("latin1"), {
      base: item.url,
      charset,
      hosts: [...hosts],
      trocar: (url, referencia) => {
        if (referencia.tipo === "imagem-meta") return null;
        const ancora = url.hash;
        const pagina = referencia.tipo === "pagina" ? paginaDoEndereco(url) : null;
        if (pagina) return enderecoRelativo(de, /** @type {string} */ (pagina.caminho), ancora);
        const recurso = recursos.get(chaveDoRecurso(url));
        if (recurso) return enderecoRelativo(de, /** @type {string} */ (recurso.caminho), ancora);
        if (referencia.tipo === "pagina" && referencia.elemento === "a" && doSite(url) && classificarLink(url) === "pagina" && !relatorio.linksParaOOriginal.includes(url.href)) {
          relatorio.linksParaOOriginal.push(url.href);
        }
        return null;
      },
      // Configuração em script: tudo vira local, para a cópia nunca falar com o site antigo.
      trocarNoTexto: (url, { semCaminho }) => {
        const pagina = paginaDoEndereco(url);
        if (pagina) return semCaminho ? relativoDoCaminho(de, url, true) : enderecoRelativo(de, /** @type {string} */ (pagina.caminho));
        const recurso = recursos.get(chaveDoRecurso(url));
        if (recurso) return enderecoRelativo(de, /** @type {string} */ (recurso.caminho));
        return relativoDoCaminho(de, url, semCaminho);
      },
    });
    for (const formulario of formularios) {
      const tipo = formularioDoServidor(formulario, item.url, doSite);
      if (tipo) relatorio.formularios.push({ pagina: item.url.pathname, nome: formulario.nome, tipo });
    }
    return Buffer.from(html, "latin1");
  };

  const montarCss = (item, bytes) => {
    const de = /** @type {string} */ (item.caminho);
    const css = reescreverCss(bytes.toString("latin1"), item.url, (url) => {
      const recurso = recursos.get(chaveDoRecurso(url));
      return recurso ? enderecoRelativo(de, /** @type {string} */ (recurso.caminho), url.hash) : null;
    });
    return Buffer.from(css, "latin1");
  };

  const gravados = new Set();
  const gravar = async (caminho, bytes) => {
    if (gravados.has(caminho)) return;
    gravados.add(caminho);
    const destino = path.join(pastaDoSite, ...caminho.split("/"));
    await fs.mkdir(path.dirname(destino), { recursive: true });
    await fs.writeFile(destino, bytes);
    relatorio.bytes += bytes.length;
  };

  /* eslint-disable no-await-in-loop -- um arquivo de cada vez: nada de milhares de leituras juntas */
  for (const item of paginas.values()) {
    cancelou();
    await gravar(/** @type {string} */ (item.caminho), montarHtml(item, await lerBytes(item)));
  }
  for (const item of recursos.values()) {
    cancelou();
    const bytes = await lerBytes(item);
    const ehCss = tipoBase(item.contentType) === "text/css" || /\.css$/i.test(item.url.pathname);
    await gravar(/** @type {string} */ (item.caminho), ehCss ? montarCss(item, bytes) : bytes);
  }
  /* eslint-enable no-await-in-loop */

  // A entrada do site é sempre o `index.html` da raiz: é o que a publicação procura.
  const entrada = paginas.get(redirecionadas.get(chaveDaPagina(inicio)) ?? chaveDaPagina(inicio)) ?? [...paginas.values()][0];
  if (!gravados.has("index.html")) {
    const alvo = enderecoRelativo("index.html", /** @type {string} */ (entrada.caminho));
    await gravar(
      "index.html",
      Buffer.from(`<!doctype html><meta charset="utf-8"><meta http-equiv="refresh" content="0;url=${alvo}"><a href="${alvo}">Abrir o site</a>\n`),
    );
  }

  relatorio.paginasCopiadas = paginas.size;
  relatorio.arquivos = gravados.size;
  relatorio.scriptsDeFora.sort();

  return {
    pastaDoSite,
    hosts: [...hosts],
    relatorio,
    /** As páginas, para a comparação com o original. A primeira é a entrada. */
    paginas: [entrada, ...[...paginas.values()].filter((item) => item !== entrada)].map((item) => ({
      endereco: item.url.href,
      arquivo: /** @type {string} */ (item.caminho),
    })),
  };
}

function decodificarCaminho(caminho) {
  try {
    return decodeURI(caminho);
  } catch {
    return caminho;
  }
}

/** O Chrome instalado se identifica como navegador comum: há site que responde outra coisa a "Headless". */
function uaDoChrome(versao) {
  return `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${versao} Safari/537.36`;
}

function uaDeCelular(versao) {
  return `Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${versao} Mobile Safari/537.36`;
}
