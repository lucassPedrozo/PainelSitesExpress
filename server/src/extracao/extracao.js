import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { chaveDaPagina, classificarLink, esperarRede, hostsDoSite, RASTREADOR, rolarAteOFim, VIEWPORT_DESKTOP } from "../copia/captura.js";
import { baixar } from "../copia/rede.js";
import { nomeSeguro } from "../engines/claude/material.js";
import { conteudoNoNavegador } from "./no-navegador.js";
import {
  blocosEmMarkdown,
  chaveDaImagem,
  contatosDoSite,
  dimensoesDaImagem,
  fontePrincipal,
  formatoDaImagem,
  menuEmMarkdown,
  nomeDaImagem,
  nomeUnico,
  separarComum,
  slugDaPagina,
} from "./regras.js";

/**
 * A extração do conteúdo de um site: os textos de cada página, as imagens, os
 * documentos e os contatos, para servir de material a um site novo.
 *
 * Diferente da cópia fiel (`copia/`), aqui não interessa como o site é feito,
 * só o que ele diz e mostra. O Chrome abre cada página (um site moderno monta o
 * texto no navegador), rola até o fim para as fotos preguiçosas aparecerem e lê a
 * página pronta, em blocos. O resultado é uma pasta que o motor Claude lê como
 * qualquer material do cliente:
 *
 *   conteudo-do-site/
 *     LEIA-PRIMEIRO.md     o que é, como usar, páginas, menu, contatos, cores e fontes
 *     comum.md             cabeçalho, menu e rodapé, que se repetem em todas as páginas
 *     paginas/NN-<nome>.md o texto de cada página, com as fotos onde estavam
 *     imagens.md           de onde veio cada imagem e o tamanho
 *     imagens/             as fotos, na maior versão que o site oferece
 *     documentos/          os PDFs e planilhas que o site oferece para baixar
 *
 * Só lê: pedido que não seja GET é barrado no navegador, nenhum formulário é
 * enviado, e a rede passa pela mesma guarda da cópia (só endereços da internet).
 */

const MB = 1024 * 1024;

export const PASTA_DO_CONTEUDO = "conteudo-do-site";

/**
 * Cabem no material do motor (300 arquivos, 500 MB) com folga para o que a
 * equipe ainda juntar ao projeto.
 */
export const LIMITES_DA_EXTRACAO = Object.freeze({
  maxPaginas: 80,
  maxImagens: 180,
  maxDocumentos: 15,
  maxBytesPorImagem: 15 * MB,
  maxBytesPorDocumento: 20 * MB,
  maxBytes: 400 * MB,
});

const TEMPO_DA_PAGINA_MS = 45_000;
const DOWNLOADS_SIMULTANEOS = 4;
const AMOSTRAS = 12;
/** Prioridade do que vem do sitemap: depois de tudo o que os links alcançam. */
const PRIORIDADE_DO_SITEMAP = 50;
const DOCUMENTO = /\.(pdf|docx?|xlsx?|pptx?|odt|ods|odp)$/i;
const PAREDE_ANTI_ROBO = /^(just a moment|attention required|checking your browser|verifying you are human)/i;

/** A extração foi cancelada por quem pediu. */
export class ExtracaoCancelada extends Error {
  constructor() {
    super("A extração foi cancelada.");
    this.status = 409;
    this.expose = true;
  }
}

/** O site recusou a leitura, ou não há o que ler: a mensagem é para a pessoa. */
export class ExtracaoRecusada extends Error {
  /** @param {string} mensagem */
  constructor(mensagem) {
    super(mensagem);
    this.status = 422;
    this.expose = true;
  }
}

const dataPorExtenso = (data) =>
  data.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "America/Sao_Paulo" });

/**
 * @param {{
 *   inicio: URL,
 *   pastaDeTrabalho: string,
 *   navegador: import("playwright-core").Browser,
 *   guarda: ReturnType<typeof import("../copia/rede.js").criarGuardaDeRede>,
 *   limites?: typeof LIMITES_DA_EXTRACAO,
 *   sinal?: AbortSignal,
 *   aoProgredir?: (progresso: { fase: string, paginas: number, imagens: number, atual: string | null }) => void,
 *   agora?: Date,
 * }} params
 * @returns {Promise<{ pasta: string, relatorio: Record<string, any> }>}
 */
export async function extrairSite({
  inicio,
  pastaDeTrabalho,
  navegador,
  guarda,
  limites = LIMITES_DA_EXTRACAO,
  sinal,
  aoProgredir,
  agora = new Date(),
}) {
  const pastaDePedacos = path.join(pastaDeTrabalho, "pedacos");
  const pasta = path.join(pastaDeTrabalho, "conteudo");
  await fs.mkdir(pastaDePedacos, { recursive: true });
  await fs.mkdir(pasta, { recursive: true });

  const hosts = new Set(hostsDoSite(inicio.hostname));
  const doSite = (url) => hosts.has(url.hostname.toLowerCase());

  const relatorio = {
    titulo: "",
    paginas: /** @type {Array<{ titulo: string, endereco: string, arquivo: string }>} */ ([]),
    imagens: 0,
    documentos: 0,
    bytes: 0,
    limitada: /** @type {string[]} */ ([]),
    paginasDeFora: 0,
    naoAbriram: /** @type {Array<{ endereco: string, status: number | null }>} */ ([]),
    imagensNaoBaixadas: /** @type {string[]} */ ([]),
    imagensPequenas: 0,
    documentosNaoBaixados: /** @type {string[]} */ ([]),
    logo: /** @type {string | null} */ (null),
    contatos: { telefones: 0, whatsapp: 0, emails: 0, redes: 0 },
    amostras: /** @type {string[]} */ ([]),
  };
  const limitar = (motivo) => {
    if (!relatorio.limitada.includes(motivo)) relatorio.limitada.push(motivo);
  };

  /** @type {Array<{ blocos: Array<Record<string, any>> } & Record<string, any>>} */
  const extraidas = [];
  let baixadas = 0;
  const cancelou = () => {
    if (sinal?.aborted) throw new ExtracaoCancelada();
  };
  const avisar = (fase, atual = null) => aoProgredir?.({ fase, paginas: extraidas.length, imagens: baixadas, atual });

  const versao = typeof navegador.version === "function" ? navegador.version() : "130.0.0.0";
  const userAgent = `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${versao} Safari/537.36`;

  /* ---------------- A fila de páginas e de documentos ---------------- */

  /** @type {Map<string, { url: URL, prioridade: number, ordem: number }>} */
  const fila = new Map();
  const vistas = new Set();
  let ordem = 0;
  /** @type {Map<string, { url: URL, texto: string }>} */
  const documentos = new Map();

  const pedirDocumento = (url, texto = "") => {
    if (!DOCUMENTO.test(url.pathname)) return;
    const chave = `${url.hostname.replace(/^www\./, "")}${url.pathname}`.toLowerCase();
    if (!documentos.has(chave)) documentos.set(chave, { url, texto });
  };

  const pedirPagina = (bruta, prioridade, texto = "") => {
    let url;
    try {
      url = new URL(bruta);
    } catch {
      return;
    }
    if (!/^https?:$/.test(url.protocol) || !doSite(url)) return;
    url.hash = "";
    const tipo = classificarLink(url);
    if (tipo === "arquivo") return pedirDocumento(url, texto);
    if (tipo !== "pagina") return;
    const chave = chaveDaPagina(url);
    if (vistas.has(chave)) return;
    const existente = fila.get(chave);
    if (existente) existente.prioridade = Math.min(existente.prioridade, prioridade);
    else fila.set(chave, { url, prioridade, ordem: ordem++ });
  };

  const proxima = () => {
    /** @type {[string, { url: URL, prioridade: number, ordem: number }] | null} */
    let melhor = null;
    for (const [chave, item] of fila) {
      if (!melhor || item.prioridade < melhor[1].prioridade || (item.prioridade === melhor[1].prioridade && item.ordem < melhor[1].ordem)) {
        melhor = [chave, item];
      }
    }
    return melhor;
  };

  const lerSitemap = async (url, restantes) => {
    if (restantes <= 0) return;
    const resposta = await baixar(url, { guarda, userAgent, maxBytes: 10 * MB, sinal }).catch(() => null);
    if (!resposta || "excedeu" in resposta || resposta.status !== 200) return;
    for (const m of resposta.corpo.toString("utf8").matchAll(/<loc>\s*(?:<!\[CDATA\[)?([^<\]]+)/gi)) {
      let achado;
      try {
        achado = new URL(m[1].trim());
      } catch {
        continue;
      }
      if (!doSite(achado)) continue;
      if (/\.xml(\.gz)?$/i.test(achado.pathname)) await lerSitemap(achado, restantes - 1);
      else pedirPagina(achado.href, PRIORIDADE_DO_SITEMAP);
    }
  };

  /* ---------------- 1. As páginas, pelo navegador ---------------- */

  const contexto = await navegador.newContext({
    viewport: VIEWPORT_DESKTOP,
    userAgent,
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
    const barrado =
      (pedido.method() !== "GET" && pedido.method() !== "HEAD") ||
      // Vídeo e áudio não entram no material, e só atrasam a página.
      pedido.resourceType() === "media" ||
      RASTREADOR.test(url.hostname) ||
      !(await guarda.hostPermitido(url.hostname));
    return (barrado ? rota.abort("blockedbyclient") : rota.continue()).catch(() => undefined);
  });

  /** Lê a página pronta. Um script que troca de página no meio desfaz a leitura: tenta mais uma vez. */
  const lerConteudo = async (pagina, comIdentidade) => {
    try {
      return await pagina.evaluate(conteudoNoNavegador, { comIdentidade });
    } catch {
      await pagina.waitForLoadState("load", { timeout: 10_000 }).catch(() => undefined);
      return pagina.evaluate(conteudoNoNavegador, { comIdentidade });
    }
  };

  const visitar = async (url, primeira) => {
    const pagina = await contexto.newPage();
    pagina.on("popup", (janela) => void janela.close().catch(() => undefined));
    pagina.on("dialog", (dialogo) => void dialogo.dismiss().catch(() => undefined));
    try {
      let resposta = null;
      try {
        resposta = await pagina.goto(url.href, { waitUntil: "load", timeout: TEMPO_DA_PAGINA_MS });
      } catch (/** @type {any} */ erro) {
        const mensagem = String(erro?.message ?? erro);
        if (/download/i.test(mensagem)) {
          pedirDocumento(url);
          return null;
        }
        if (!/timeout/i.test(`${erro?.name ?? ""} ${mensagem}`)) {
          if (primeira) throw new ExtracaoRecusada(`O site não abriu: ${mensagem.split("\n")[0]}`);
          relatorio.naoAbriram.push({ endereco: url.href, status: null });
          return null;
        }
        // Passou do tempo com a página no ar: uma imagem de fora costuma segurar o `load`.
      }
      if (!resposta) {
        if (primeira) throw new ExtracaoRecusada("O site não respondeu a tempo. Confira o endereço e tente de novo.");
        relatorio.naoAbriram.push({ endereco: url.href, status: null });
        return null;
      }

      const final = new URL(resposta.url());
      // Redirecionou para outro domínio logo na entrada: é ele o site.
      if (primeira && !doSite(final)) for (const host of hostsDoSite(final.hostname)) hosts.add(host);
      if (!doSite(final)) return null;
      const status = resposta.status();
      if (status >= 400) {
        if (primeira) {
          throw new ExtracaoRecusada(
            status === 401 || status === 403 || status === 503
              ? `O site recusou o acesso automático (HTTP ${status}).`
              : `O site respondeu com erro (HTTP ${status}). Confira o endereço e tente de novo.`,
          );
        }
        relatorio.naoAbriram.push({ endereco: url.href, status });
        return null;
      }
      const tipo = String(resposta.headers()["content-type"] ?? "");
      if (tipo && !/html/i.test(tipo)) {
        pedirDocumento(final);
        if (primeira) throw new ExtracaoRecusada("O endereço não respondeu com uma página. Confira o endereço e tente de novo.");
        return null;
      }
      if (PAREDE_ANTI_ROBO.test(await pagina.title().catch(() => ""))) {
        if (primeira) throw new ExtracaoRecusada("O site tem uma proteção contra acesso automático, e o painel não a contorna.");
        relatorio.naoAbriram.push({ endereco: url.href, status });
        return null;
      }

      const chave = chaveDaPagina(final);
      // Redirecionou para uma página que já foi lida.
      if (!primeira && vistas.has(chave) && chave !== chaveDaPagina(url)) return null;
      vistas.add(chave);

      await esperarRede(pagina);
      await rolarAteOFim(pagina).catch(() => undefined);
      await esperarRede(pagina);
      const dados = await lerConteudo(pagina, primeira);
      return { url: final, chave, ...dados };
    } finally {
      await pagina.close().catch(() => undefined);
    }
  };

  try {
    fila.set(chaveDaPagina(inicio), { url: inicio, prioridade: 0, ordem: ordem++ });
    let primeira = true;
    /* eslint-disable no-await-in-loop -- uma página de cada vez, de propósito: não martela o site */
    while (fila.size) {
      cancelou();
      if (extraidas.length >= limites.maxPaginas) {
        limitar("paginas");
        relatorio.paginasDeFora = fila.size;
        break;
      }
      const [chave, { url, prioridade }] = /** @type {[string, { url: URL, prioridade: number }]} */ (proxima());
      fila.delete(chave);
      if (vistas.has(chave)) continue;
      vistas.add(chave);
      avisar("paginas", url.href);
      const lida = await visitar(url, primeira);
      if (primeira) {
        if (!lida) throw new ExtracaoRecusada("O endereço não respondeu com uma página. Confira o endereço e tente de novo.");
        primeira = false;
        const raiz = new URL("/", lida.url);
        for (const nome of ["sitemap_index.xml", "sitemap.xml", "wp-sitemap.xml"]) await lerSitemap(new URL(nome, raiz), 3);
      }
      if (!lida) continue;
      extraidas.push({ ...lida, prioridade });
      const doMenu = new Set();
      const marcarMenu = (itens) => {
        for (const item of itens) {
          if (item.href) doMenu.add(item.href);
          marcarMenu(item.filhos ?? []);
        }
      };
      marcarMenu(lida.menu ?? []);
      for (const link of lida.links) pedirPagina(link.href, doMenu.has(link.href) ? 1 : prioridade + 1, link.texto);
    }
    /* eslint-enable no-await-in-loop */
  } finally {
    await contexto.close().catch(() => undefined);
  }

  const entrada = extraidas[0];
  relatorio.titulo = entrada.titulo;

  /* ---------------- 2. O que é de cada página e o que é de todas ---------------- */

  const { paginas, comum } = separarComum(extraidas);

  /* ---------------- 3. As imagens ---------------- */

  /**
   * @typedef {{
   *   chave: string, enderecos: string[], alts: string[], largura: number, altura: number, exibida: number,
   *   logo: boolean, icone: boolean, compartilhamento: boolean, soDeFundo: boolean, noConteudo: boolean,
   *   paginas: Set<number>, regioes: Set<string>, ordem: number,
   *   hash?: string, formato?: string, bytes?: number, dimensoes?: { largura: number, altura: number } | null, arquivo?: string,
   * }} Imagem
   */
  /** @type {Map<string, Imagem>} */
  const porChave = new Map();
  /** @type {Imagem[]} */
  const imagens = [];

  const registrar = (bloco, indice, regiao) => {
    const enderecos = (bloco.enderecos ?? []).filter((endereco) => {
      try {
        const url = new URL(endereco);
        return /^https?:$/.test(url.protocol) && !RASTREADOR.test(url.hostname);
      } catch {
        return false;
      }
    });
    if (!enderecos.length) return;
    let item = enderecos.map((endereco) => porChave.get(chaveDaImagem(endereco))).find(Boolean);
    if (!item) {
      item = {
        chave: chaveDaImagem(enderecos[0]),
        enderecos: [],
        alts: [],
        largura: 0,
        altura: 0,
        exibida: 0,
        logo: false,
        icone: false,
        compartilhamento: false,
        soDeFundo: true,
        noConteudo: false,
        paginas: new Set(),
        regioes: new Set(),
        ordem: imagens.length,
      };
      imagens.push(item);
    }
    for (const endereco of enderecos) {
      if (!item.enderecos.includes(endereco)) item.enderecos.push(endereco);
      if (!porChave.has(chaveDaImagem(endereco))) porChave.set(chaveDaImagem(endereco), item);
    }
    if (bloco.alt && !item.alts.includes(bloco.alt)) item.alts.push(bloco.alt);
    item.largura = Math.max(item.largura, bloco.largura ?? 0);
    item.altura = Math.max(item.altura, bloco.altura ?? 0);
    item.exibida = Math.max(item.exibida, ...(bloco.exibida ?? [0]));
    item.logo ||= Boolean(bloco.logo);
    item.icone ||= Boolean(bloco.icone);
    item.compartilhamento ||= Boolean(bloco.compartilhamento);
    item.soDeFundo &&= Boolean(bloco.fundo);
    if (indice !== null) item.paginas.add(indice);
    if (regiao) item.regioes.add(regiao);
    item.noConteudo ||= regiao === "conteudo";
  };

  extraidas.forEach((pagina, indice) => {
    for (const bloco of pagina.blocos) if (bloco.tipo === "imagem") registrar(bloco, indice, bloco.regiao);
  });
  if (entrada.imagemDeCompartilhamento) {
    registrar({ enderecos: [entrada.imagemDeCompartilhamento], compartilhamento: true }, null, null);
  }
  // O ícone maior é o que serve de modelo; o de 16 px não serve para nada.
  const icone = [...entrada.icones].sort((a, b) => (parseInt(b.tamanhos, 10) || 0) - (parseInt(a.tamanhos, 10) || 0))[0];
  if (icone) registrar({ enderecos: [icone.endereco], icone: true }, null, null);

  /** Tamanho conhecido e pequeno: ícone de lista, seta, bandeirinha. */
  const pequena = (item) =>
    !item.logo && !item.icone && !item.compartilhamento && !item.soDeFundo &&
    (item.largura || item.exibida) > 0 && Math.max(item.largura, item.altura) < 64 && item.exibida < 48;

  const candidatas = imagens.filter((item) => {
    if (!pequena(item)) return true;
    relatorio.imagensPequenas += 1;
    return false;
  });
  const peso = (item) =>
    (item.logo ? 4e12 : 0) + (item.icone ? 3e12 : 0) + (item.noConteudo ? 1e12 : 0) + Math.max(item.largura * item.altura, item.exibida ** 2);
  const escolhidas = [...candidatas].sort((a, b) => peso(b) - peso(a)).slice(0, limites.maxImagens);
  if (candidatas.length > escolhidas.length) limitar("imagens");
  escolhidas.sort((a, b) => a.ordem - b.ordem);

  let totalDeBytes = 0;
  const pedacosGravados = new Set();
  avisar("imagens");
  {
    let proximo = 0;
    const trabalhador = async () => {
      /* eslint-disable no-await-in-loop -- cada trabalhador baixa uma imagem de cada vez */
      while (proximo < escolhidas.length) {
        cancelou();
        const item = escolhidas[proximo];
        proximo += 1;
        avisar("imagens", item.enderecos[0]);
        for (const endereco of item.enderecos) {
          let resposta;
          try {
            resposta = await baixar(new URL(endereco), { guarda, userAgent, maxBytes: limites.maxBytesPorImagem, sinal });
          } catch {
            if (sinal?.aborted) throw new ExtracaoCancelada();
            continue;
          }
          // Grande demais: a versão menor, que a página também usa, serve.
          if ("excedeu" in resposta || resposta.status < 200 || resposta.status >= 300) continue;
          const formato = formatoDaImagem(resposta.corpo);
          if (!formato || (formato === "ico" && !item.icone)) continue;
          if (totalDeBytes + resposta.corpo.length > limites.maxBytes) {
            limitar("tamanho");
            break;
          }
          const hash = createHash("sha256").update(resposta.corpo).digest("hex");
          if (!pedacosGravados.has(hash)) {
            pedacosGravados.add(hash);
            totalDeBytes += resposta.corpo.length;
            await fs.writeFile(path.join(pastaDePedacos, hash), resposta.corpo);
          }
          item.hash = hash;
          item.formato = formato;
          item.bytes = resposta.corpo.length;
          item.dimensoes = dimensoesDaImagem(resposta.corpo);
          baixadas += 1;
          break;
        }
        if (!item.hash) relatorio.imagensNaoBaixadas.push(item.enderecos[0]);
      }
      /* eslint-enable no-await-in-loop */
    };
    await Promise.all(Array.from({ length: DOWNLOADS_SIMULTANEOS }, trabalhador));
  }
  cancelou();

  /* ---------------- 4. Montar ---------------- */

  avisar("montar");
  const pastaDasImagens = path.join(pasta, "imagens");
  await fs.mkdir(pastaDasImagens, { recursive: true });

  // O nome da página serve de nome à foto sem nome: precisa dos arquivos das páginas antes.
  const usadosNasPaginas = new Set();
  const arquivosDasPaginas = paginas.map((pagina, indice) =>
    nomeUnico(`${String(indice + 1).padStart(2, "0")}-${slugDaPagina(pagina.url)}.md`, usadosNasPaginas),
  );
  /** @type {Map<string, string>} */
  const paginaPorChave = new Map(paginas.map((pagina, indice) => [pagina.chave, `paginas/${arquivosDasPaginas[indice]}`]));
  const arquivoDaPagina = (href) => {
    try {
      const url = new URL(href);
      return doSite(url) ? (paginaPorChave.get(chaveDaPagina(url)) ?? null) : null;
    } catch {
      return null;
    }
  };

  const usadosNasImagens = new Set();
  /** @type {Map<string, string>} */
  const arquivoPorHash = new Map();
  /* eslint-disable no-await-in-loop -- um arquivo de cada vez */
  for (const item of escolhidas) {
    if (!item.hash) continue;
    const pequenaDeVerdade =
      !item.logo && !item.icone && item.dimensoes && Math.max(item.dimensoes.largura, item.dimensoes.altura) < 64;
    if (pequenaDeVerdade) {
      relatorio.imagensPequenas += 1;
      continue;
    }
    const existente = arquivoPorHash.get(item.hash);
    if (existente) {
      item.arquivo = existente;
      continue;
    }
    const primeiraPagina = [...item.paginas][0];
    item.arquivo = nomeDaImagem(
      {
        endereco: item.enderecos[0],
        formato: /** @type {string} */ (item.formato),
        alt: item.alts[0] ?? "",
        logo: item.logo,
        icone: item.icone && !item.logo,
        pagina: primeiraPagina === undefined ? "" : slugDaPagina(extraidas[primeiraPagina].url),
      },
      usadosNasImagens,
    );
    arquivoPorHash.set(item.hash, item.arquivo);
    await fs.copyFile(path.join(pastaDePedacos, item.hash), path.join(pastaDasImagens, item.arquivo));
    relatorio.imagens += 1;
    relatorio.bytes += /** @type {number} */ (item.bytes);
  }

  const logo = escolhidas.find((item) => item.logo && item.arquivo);
  if (logo) relatorio.logo = /** @type {string} */ (logo.arquivo);
  else if (entrada.logoSvg) {
    const arquivo = nomeUnico("logo.svg", usadosNasImagens);
    await fs.writeFile(path.join(pastaDasImagens, arquivo), `${entrada.logoSvg}\n`, "utf8");
    relatorio.logo = arquivo;
    relatorio.imagens += 1;
  }
  relatorio.amostras = escolhidas
    .filter((item) => item.arquivo && item.noConteudo && !item.logo && !item.icone)
    .map((item) => /** @type {string} */ (item.arquivo))
    .filter((arquivo, indice, lista) => lista.indexOf(arquivo) === indice)
    .slice(0, AMOSTRAS);

  /** Onde a foto do bloco foi parar; `null` quando ficou de fora. */
  const imagemDoBloco = (bloco) => {
    const item = (bloco.enderecos ?? []).map((endereco) => porChave.get(chaveDaImagem(endereco))).find(Boolean);
    return item?.arquivo ? { arquivo: item.arquivo, alt: item.alts[0] ?? "" } : null;
  };

  /* ---------------- Documentos ---------------- */

  const listaDeDocumentos = [...documentos.values()];
  if (listaDeDocumentos.length > limites.maxDocumentos) limitar("documentos");
  /** @type {Array<{ arquivo: string, endereco: string, texto: string }>} */
  const documentosGravados = [];
  if (listaDeDocumentos.length) {
    const pastaDosDocumentos = path.join(pasta, "documentos");
    await fs.mkdir(pastaDosDocumentos, { recursive: true });
    const usados = new Set();
    for (const { url, texto } of listaDeDocumentos.slice(0, limites.maxDocumentos)) {
      cancelou();
      avisar("documentos", url.href);
      try {
        const resposta = await baixar(url, { guarda, userAgent, maxBytes: limites.maxBytesPorDocumento, sinal });
        if ("excedeu" in resposta || resposta.status < 200 || resposta.status >= 300 || /html/i.test(resposta.contentType ?? "")) {
          relatorio.documentosNaoBaixados.push(url.href);
          continue;
        }
        if (totalDeBytes + resposta.corpo.length > limites.maxBytes) {
          limitar("tamanho");
          break;
        }
        totalDeBytes += resposta.corpo.length;
        let nome = path.posix.basename(url.pathname);
        try {
          nome = decodeURIComponent(nome);
        } catch {
          /* fica como veio */
        }
        const arquivo = nomeUnico(nomeSeguro(nome), usados);
        await fs.writeFile(path.join(pastaDosDocumentos, arquivo), resposta.corpo);
        documentosGravados.push({ arquivo, endereco: url.href, texto });
        relatorio.documentos += 1;
        relatorio.bytes += resposta.corpo.length;
      } catch {
        if (sinal?.aborted) throw new ExtracaoCancelada();
        relatorio.documentosNaoBaixados.push(url.href);
      }
    }
  }
  /* eslint-enable no-await-in-loop */

  /* ---------------- Os textos ---------------- */

  const pastaDasPaginas = path.join(pasta, "paginas");
  await fs.mkdir(pastaDasPaginas, { recursive: true });
  const titulos = paginas.map((pagina) => {
    const h1 = pagina.blocos.find((bloco) => bloco.tipo === "titulo" && bloco.nivel === 1 && bloco.regiao === "conteudo");
    return String(h1?.texto || pagina.titulo || slugDaPagina(pagina.url)).replace(/\s+/g, " ").trim();
  });

  /* eslint-disable no-await-in-loop -- um arquivo de cada vez */
  for (const [indice, pagina] of paginas.entries()) {
    const linhas = [`# ${titulos[indice]}`, "", `- Endereço original: ${pagina.url.href}`];
    if (pagina.titulo) linhas.push(`- Título da aba: ${pagina.titulo}`);
    if (pagina.descricao) linhas.push(`- Descrição para buscadores: ${pagina.descricao}`);
    const corpo = blocosEmMarkdown(pagina.proprios, imagemDoBloco, "../imagens/");
    linhas.push("", "---", "", corpo || "*(Esta página não tem conteúdo próprio além do que se repete em todas: veja `comum.md`.)*", "");
    await fs.writeFile(path.join(pastaDasPaginas, arquivosDasPaginas[indice]), linhas.join("\n"), "utf8");
    relatorio.paginas.push({ titulo: titulos[indice], endereco: pagina.url.href, arquivo: `paginas/${arquivosDasPaginas[indice]}` });
  }
  /* eslint-enable no-await-in-loop */

  const menu = entrada.menu ?? [];
  const partesComuns = [
    ["Menu", menu.length ? menuEmMarkdown(menu, arquivoDaPagina) : ""],
    ["Cabeçalho", blocosEmMarkdown(comum.cabecalho, imagemDoBloco, "imagens/")],
    ["Rodapé", blocosEmMarkdown(comum.rodape, imagemDoBloco, "imagens/")],
    ["Trechos que se repetem em quase todas as páginas", blocosEmMarkdown(comum.repetidos, imagemDoBloco, "imagens/")],
  ].filter(([, texto]) => texto);
  if (partesComuns.length) {
    await fs.writeFile(
      path.join(pasta, "comum.md"),
      [
        "# O que se repete em todas as páginas",
        "",
        "O menu, o cabeçalho, o rodapé e os trechos que o site antigo mostra em quase toda página, guardados uma vez só. Os arquivos de `paginas/` trazem só o que é de cada página.",
        ...partesComuns.flatMap(([titulo, texto]) => ["", `## ${titulo}`, "", texto]),
        "",
      ].join("\n"),
      "utf8",
    );
  }

  /* ---------------- O inventário das imagens ---------------- */

  const gravadas = escolhidas.filter((item) => item.arquivo);
  const ondeAparece = (item) => {
    const partes = [];
    if (item.logo) partes.push("logo");
    if (item.icone) partes.push("ícone do site");
    if (item.compartilhamento && !item.paginas.size) partes.push("imagem de compartilhamento");
    if (item.regioes.has("cabecalho")) partes.push("cabeçalho");
    if (item.regioes.has("rodape")) partes.push("rodapé");
    // `paginas` tem a mesma ordem de `extraidas`: o índice vale para as duas.
    const deConteudo = [...item.paginas].map((indice) => arquivosDasPaginas[indice] && `paginas/${arquivosDasPaginas[indice]}`).filter(Boolean);
    if (item.noConteudo) {
      if (deConteudo.length > 1 && deConteudo.length === paginas.length) partes.push("todas as páginas");
      else partes.push(...deConteudo.slice(0, 4).map((arquivo) => `\`${arquivo}\``), ...(deConteudo.length > 4 ? [`e mais ${deConteudo.length - 4}`] : []));
    }
    if (item.soDeFundo && item.paginas.size) partes.push("foto de fundo");
    return partes.join(", ") || "—";
  };
  if (gravadas.length || relatorio.logo) {
    const listadas = new Set();
    const linhas = [
      "# Imagens do site",
      "",
      `${relatorio.imagens} imagens, na ordem em que aparecem no site, cada uma na maior versão que ele oferece. As fotos estão em \`imagens/\`.`,
      "",
      "| Arquivo | Descrição (texto alternativo) | Tamanho | Onde aparece |",
      "| --- | --- | --- | --- |",
    ];
    for (const item of gravadas) {
      if (listadas.has(item.arquivo)) continue;
      listadas.add(item.arquivo);
      const tamanho = item.dimensoes ? `${item.dimensoes.largura} × ${item.dimensoes.altura}` : "—";
      const alt = (item.alts[0] ?? "").replace(/\|/g, "\\|") || "—";
      linhas.push(`| \`imagens/${item.arquivo}\` | ${alt} | ${tamanho} | ${ondeAparece(item)} |`);
    }
    if (relatorio.logo && !logo) linhas.push(`| \`imagens/${relatorio.logo}\` | Logo desenhada em SVG no cabeçalho | — | logo |`);
    linhas.push("");
    await fs.writeFile(path.join(pasta, "imagens.md"), linhas.join("\n"), "utf8");
  }

  /* ---------------- O LEIA-PRIMEIRO ---------------- */

  const textosDoSite = extraidas.flatMap((pagina) => pagina.blocos.map((bloco) => String(bloco.texto ?? ""))).filter(Boolean);
  const todosOsLinks = extraidas.flatMap((pagina) => [
    ...pagina.links,
    ...pagina.blocos.filter((bloco) => bloco.tipo === "incorporado").map((bloco) => ({ href: bloco.endereco })),
  ]);
  const contatos = contatosDoSite(todosOsLinks, textosDoSite);
  relatorio.contatos = {
    telefones: contatos.telefones.length,
    whatsapp: contatos.whatsapp.length,
    emails: contatos.emails.length,
    redes: contatos.redes.length,
  };

  const site = entrada.url.hostname.replace(/^www\./, "");
  const leia = [
    `# Conteúdo extraído de ${site}`,
    "",
    `Este material é o conteúdo do site que está no ar em ${entrada.url.href}, extraído pelo painel em ${dataPorExtenso(agora)} para servir de base a um site novo. Ele traz o que o site antigo diz e mostra — textos, fotos, páginas e contatos —, e não o design dele: o layout do site novo é livre.`,
    "",
    "Como usar:",
    "",
    "- Os textos de cada página estão em `paginas/`, na ordem em que aparecem, com as fotos no lugar onde estavam. São a fonte das informações do cliente: serviços, produtos, diferenciais, endereços e horários. Não invente o que não está aqui.",
    "- `comum.md` tem o menu, o cabeçalho e o rodapé, que se repetem em todas as páginas.",
    `- As fotos estão em \`imagens/\`, e \`imagens.md\` diz onde cada uma aparecia e o tamanho.${relatorio.logo ? ` A logo é \`imagens/${relatorio.logo}\`.` : ""}`,
    ...(documentosGravados.length ? ["- `documentos/` tem os arquivos que o site oferecia para baixar."] : []),
    "- Dados (nomes, preços, telefones, endereços) ficam como estão. A redação pode ser melhorada.",
    "",
    "## O site em números",
    "",
    `- ${relatorio.paginas.length} ${relatorio.paginas.length === 1 ? "página" : "páginas"} · ${relatorio.imagens} ${relatorio.imagens === 1 ? "imagem" : "imagens"} · ${relatorio.documentos} ${relatorio.documentos === 1 ? "documento" : "documentos"}`,
    ...(entrada.descricao ? [`- Descrição do site para buscadores: ${entrada.descricao}`] : []),
    "",
    "## Páginas",
    "",
    "| Arquivo | Página | Endereço original |",
    "| --- | --- | --- |",
    ...relatorio.paginas.map((pagina) => `| \`${pagina.arquivo}\` | ${pagina.titulo.replace(/\|/g, "\\|")} | ${pagina.endereco} |`),
  ];
  if (menu.length) leia.push("", "## Menu do site", "", menuEmMarkdown(menu, arquivoDaPagina));

  const linhasDeContato = [
    contatos.telefones.length ? `- Telefone: ${contatos.telefones.join(" · ")}` : null,
    contatos.whatsapp.length ? `- WhatsApp: ${contatos.whatsapp.join(" · ")}` : null,
    contatos.emails.length ? `- E-mail: ${contatos.emails.join(" · ")}` : null,
    ...contatos.redes.map((rede) => `- ${rede.nome}: ${rede.endereco}`),
    ...contatos.mapas.slice(0, 3).map((mapa) => `- Mapa: ${mapa}`),
  ].filter(Boolean);
  if (linhasDeContato.length) leia.push("", "## Contatos e redes", "", ...linhasDeContato);

  const id = entrada.identidade;
  if (id || relatorio.logo) {
    const fontes = id
      ? [
          ["títulos", fontePrincipal(id.fontes?.titulos)],
          ["texto", fontePrincipal(id.fontes?.texto)],
          ["botões", fontePrincipal(id.fontes?.botoes)],
        ].filter(([, fonte]) => fonte)
      : [];
    leia.push(
      "",
      "## Identidade visual do site antigo",
      "",
      "Para referência: o site novo pode manter ou mudar.",
      "",
      ...(relatorio.logo ? [`- Logo: \`imagens/${relatorio.logo}\``] : []),
      ...(id?.fundos?.length ? [`- Cores de fundo mais presentes: ${id.fundos.join(", ")}`] : []),
      ...(id?.textos?.length ? [`- Cores do texto: ${id.textos.join(", ")}`] : []),
      ...(id?.botoes?.fundo ? [`- Botões: fundo ${id.botoes.fundo}${id.botoes.texto ? `, texto ${id.botoes.texto}` : ""}`] : []),
      ...(fontes.length ? [`- Fontes: ${fontes.map(([onde, fonte]) => `${onde} em ${fonte}`).join("; ")}`] : []),
    );
  }

  if (documentosGravados.length) {
    leia.push(
      "",
      "## Documentos",
      "",
      ...documentosGravados.map((documento) => `- \`documentos/${documento.arquivo}\`${documento.texto ? ` — “${documento.texto}”` : ""} (${documento.endereco})`),
    );
  }

  const deFora = [
    relatorio.limitada.includes("paginas") ? `- O site tem mais páginas do que o limite de ${limites.maxPaginas}: ${relatorio.paginasDeFora} ficaram de fora (as que vêm por último no menu e no sitemap).` : null,
    relatorio.limitada.includes("imagens") ? `- O site tem mais imagens do que o limite de ${limites.maxImagens}: ficaram as maiores.` : null,
    relatorio.limitada.includes("documentos") ? `- Só os primeiros ${limites.maxDocumentos} documentos foram baixados.` : null,
    relatorio.naoAbriram.length ? `- ${relatorio.naoAbriram.length} ${relatorio.naoAbriram.length === 1 ? "página não abriu" : "páginas não abriram"}: ${relatorio.naoAbriram.slice(0, 5).map((item) => item.endereco).join(", ")}` : null,
    relatorio.imagensNaoBaixadas.length ? `- ${relatorio.imagensNaoBaixadas.length} ${relatorio.imagensNaoBaixadas.length === 1 ? "imagem não pôde ser baixada" : "imagens não puderam ser baixadas"}.` : null,
    "- Vídeos não são baixados: os arquivos de `paginas/` dizem onde estavam e o endereço deles.",
  ].filter(Boolean);
  leia.push("", "## O que ficou de fora", "", ...deFora, "");
  await fs.writeFile(path.join(pasta, "LEIA-PRIMEIRO.md"), leia.join("\n"), "utf8");

  return { pasta, relatorio };
}
