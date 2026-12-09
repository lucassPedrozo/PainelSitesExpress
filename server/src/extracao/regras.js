import path from "node:path";
import { nomeDeFoto } from "../engines/claude/material.js";

/**
 * As regras da extração de conteúdo que não dependem do navegador nem da rede:
 * nomes de arquivo, a identidade de uma imagem, os contatos achados nos links e
 * o Markdown de cada página. Tudo o que entra aqui veio de um site qualquer —
 * só vira texto e nome de arquivo, nunca caminho sem passar pelas funções daqui.
 */

/* ------------------------------------------------------------------ *
 * Nomes
 * ------------------------------------------------------------------ */

/** Minúsculas, sem acento, com hífen: "Serviços & Preços" vira "servicos-precos". */
export function slug(texto, max = 60) {
  return (
    String(texto ?? "")
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, max)
      .replace(/-+$/, "")
  );
}

const decodificar = (texto) => {
  try {
    return decodeURIComponent(texto);
  } catch {
    return texto;
  }
};

/**
 * O nome do arquivo de uma página, pelo caminho dela: `/` é "inicio",
 * `/servicos/limpeza/` é "servicos-limpeza".
 * @param {URL} url
 */
export function slugDaPagina(url) {
  const caminho = decodificar(url.pathname)
    .replace(/\/index\.(html?|php)$/i, "/")
    .replace(/\.(html?|php|aspx?)$/i, "");
  const base = slug(caminho.split("/").filter(Boolean).join("-"), 70) || "inicio";
  const query = slug(decodificar(url.search.replace(/^\?/, "")), 30);
  return query ? `${base}-${query}` : base;
}

/** Acrescenta `-2`, `-3`… antes da extensão até o nome ser único no conjunto. */
export function nomeUnico(nome, usados) {
  const extensao = path.extname(nome);
  const base = nome.slice(0, nome.length - extensao.length);
  let candidato = nome;
  for (let n = 2; usados.has(candidato.toLowerCase()); n += 1) candidato = `${base}-${n}${extensao}`;
  usados.add(candidato.toLowerCase());
  return candidato;
}

/* ------------------------------------------------------------------ *
 * Imagens
 * ------------------------------------------------------------------ */

/** As versões que o WordPress e companhia geram de uma mesma foto: `foto-300x200.jpg`, `foto-scaled.jpg`, `foto@2x.png`. */
const SUFIXO_DE_TAMANHO = /(-\d{2,5}x\d{2,5}|-scaled|-e\d{10,}|@[23]x)(?=\.[a-z0-9]+$)/gi;

/**
 * A identidade de uma imagem, igual para todas as versões dela. O otimizador do
 * Next (`/_next/image?url=/foto.jpg&w=640`) também conta como a própria foto.
 * @param {string} endereco
 */
export function chaveDaImagem(endereco) {
  let url;
  try {
    url = new URL(endereco);
  } catch {
    return endereco;
  }
  const interna = url.searchParams.get("url");
  if (interna && /\/_next\/image|\/_vercel\/image|\/cdn-cgi\/image/i.test(url.pathname)) {
    try {
      url = new URL(interna, url);
    } catch {
      /* fica o endereço de fora */
    }
  }
  const host = url.hostname.replace(/^www\./i, "").toLowerCase();
  return `${host}${decodificar(url.pathname).replace(SUFIXO_DE_TAMANHO, "").toLowerCase()}`;
}

const EXTENSOES = { png: ".png", jpg: ".jpg", gif: ".gif", webp: ".webp", avif: ".avif", svg: ".svg", ico: ".ico" };

/**
 * O formato de uma imagem pelos primeiros bytes — o `Content-Type` de muito
 * servidor mente. `null` quando não é imagem (uma página de erro, por exemplo).
 * @param {Buffer} bytes
 * @returns {keyof typeof EXTENSOES | null}
 */
export function formatoDaImagem(bytes) {
  if (bytes.length < 12) return null;
  if (bytes[0] === 0x89 && bytes.toString("latin1", 1, 4) === "PNG") return "png";
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "jpg";
  if (bytes.toString("latin1", 0, 4) === "GIF8") return "gif";
  if (bytes.toString("latin1", 0, 4) === "RIFF" && bytes.toString("latin1", 8, 12) === "WEBP") return "webp";
  if (bytes.toString("latin1", 4, 8) === "ftyp" && /^avi[fs]$/.test(bytes.toString("latin1", 8, 12))) return "avif";
  if (bytes[0] === 0 && bytes[1] === 0 && bytes[2] === 1 && bytes[3] === 0) return "ico";
  const inicio = bytes.subarray(0, 1024).toString("utf8").replace(/^﻿/, "").trimStart();
  if (/^(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*(<!doctype svg[^>]*>\s*)?<svg[\s>]/i.test(inicio)) return "svg";
  return null;
}

export const extensaoDoFormato = (formato) => EXTENSOES[formato] ?? "";

/**
 * Largura e altura lidas do cabeçalho do arquivo, sem decodificar a imagem.
 * `null` quando o formato não diz (SVG, ICO) ou o arquivo está truncado.
 * @param {Buffer} bytes
 * @returns {{ largura: number, altura: number } | null}
 */
export function dimensoesDaImagem(bytes) {
  try {
    const formato = formatoDaImagem(bytes);
    if (formato === "png") return { largura: bytes.readUInt32BE(16), altura: bytes.readUInt32BE(20) };
    if (formato === "gif") return { largura: bytes.readUInt16LE(6), altura: bytes.readUInt16LE(8) };
    if (formato === "webp") {
      const tipo = bytes.toString("latin1", 12, 16);
      if (tipo === "VP8 ") return { largura: bytes.readUInt16LE(26) & 0x3fff, altura: bytes.readUInt16LE(28) & 0x3fff };
      if (tipo === "VP8L") {
        const b = bytes.readUInt32LE(21);
        return { largura: (b & 0x3fff) + 1, altura: ((b >> 14) & 0x3fff) + 1 };
      }
      if (tipo === "VP8X") return { largura: bytes.readUIntLE(24, 3) + 1, altura: bytes.readUIntLE(27, 3) + 1 };
      return null;
    }
    if (formato === "jpg") {
      let i = 2;
      while (i + 9 < bytes.length) {
        if (bytes[i] !== 0xff) {
          i += 1;
          continue;
        }
        const marcador = bytes[i + 1];
        if (marcador === 0xd8 || marcador === 0x01 || (marcador >= 0xd0 && marcador <= 0xd7) || marcador === 0xff) {
          i += marcador === 0xff ? 1 : 2;
          continue;
        }
        if (marcador >= 0xc0 && marcador <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marcador)) {
          return { altura: bytes.readUInt16BE(i + 5), largura: bytes.readUInt16BE(i + 7) };
        }
        i += 2 + bytes.readUInt16BE(i + 2);
      }
    }
  } catch {
    /* arquivo truncado */
  }
  return null;
}

/** Nome que não diz nada: o da foto vira o texto alternativo, ou o da página. */
const NOME_VAZIO = /^(image|img|imagem|images|download|file|arquivo|foto|photo|picture|pic|untitled|sem-titulo|index|default|\d+|[a-f0-9]{16,}|[a-z0-9]{28,})$/i;

/**
 * O nome de uma imagem no material, no formato das fotos do motor
 * (`public/img/<nome>`): o do arquivo original quando ele diz alguma coisa.
 *
 * @param {{ endereco: string, formato: string, alt?: string, logo?: boolean, icone?: boolean, pagina?: string }} imagem
 * @param {Set<string>} usados
 */
export function nomeDaImagem({ endereco, formato, alt = "", logo = false, icone = false, pagina = "" }, usados) {
  let base = "";
  try {
    const url = new URL(endereco);
    const interna = url.searchParams.get("url");
    const caminho = interna && /\/_next\/image/i.test(url.pathname) ? interna.split("?")[0] : url.pathname;
    base = path.posix.basename(decodificar(caminho)).replace(SUFIXO_DE_TAMANHO, "");
    base = base.slice(0, base.length - path.posix.extname(base).length);
  } catch {
    /* sem nome no endereço */
  }
  base = slug(base);
  if (!base || NOME_VAZIO.test(base) || base.length < 3) base = slug(alt) || (pagina ? `imagem-${pagina}` : "imagem");
  if (logo && !/logo/.test(base)) base = `logo-${base}`.slice(0, 60);
  if (icone) base = "icone-do-site";
  return nomeUnico(nomeDeFoto(`${base}${extensaoDoFormato(formato)}`), usados);
}

/* ------------------------------------------------------------------ *
 * Contatos e redes
 * ------------------------------------------------------------------ */

const REDES = /** @type {Array<[string, RegExp]>} */ ([
  ["Instagram", /(^|\.)instagram\.com$/i],
  ["Facebook", /(^|\.)(facebook\.com|fb\.com|fb\.me)$/i],
  ["LinkedIn", /(^|\.)linkedin\.com$/i],
  ["YouTube", /(^|\.)(youtube\.com|youtu\.be)$/i],
  ["TikTok", /(^|\.)tiktok\.com$/i],
  ["X (Twitter)", /(^|\.)(twitter\.com|x\.com)$/i],
  ["Pinterest", /(^|\.)pinterest\.(com|com\.br)$/i],
  ["Threads", /(^|\.)threads\.net$/i],
  ["Behance", /(^|\.)behance\.net$/i],
  ["Spotify", /(^|\.)open\.spotify\.com$/i],
]);
/** Botão de compartilhar: é da página, não do cliente. */
const COMPARTILHAR = /\/(sharer|share|intent|shareArticle|pin\/create)(\.php)?\b|[?&](u|url)=/i;
const MAPA = /(^|\.)(google\.[a-z.]+\/maps|maps\.google\.[a-z.]+|goo\.gl\/maps|maps\.app\.goo\.gl|waze\.com)/i;

const somenteDigitos = (texto) => String(texto ?? "").replace(/\D/g, "");

/** Telefone brasileiro como as pessoas escrevem: `(47) 99999-0000`. */
export function formatarTelefone(digitos) {
  let numero = somenteDigitos(digitos);
  if (numero.length > 11 && numero.startsWith("55")) numero = numero.slice(2);
  if (numero.length === 11) return `(${numero.slice(0, 2)}) ${numero.slice(2, 7)}-${numero.slice(7)}`;
  if (numero.length === 10) return `(${numero.slice(0, 2)}) ${numero.slice(2, 6)}-${numero.slice(6)}`;
  return numero;
}

/**
 * Os contatos do site: telefone, WhatsApp, e-mail, redes sociais e mapa — dos
 * links e, para telefone e e-mail, também do texto.
 *
 * @param {Array<{ href: string }>} links
 * @param {string[]} textos
 */
export function contatosDoSite(links, textos = []) {
  const telefones = new Set();
  const whatsapp = new Set();
  const emails = new Set();
  /** @type {Map<string, string>} */
  const redes = new Map();
  const mapas = new Set();

  for (const { href } of links) {
    let url;
    try {
      url = new URL(href);
    } catch {
      continue;
    }
    if (url.protocol === "tel:") {
      const numero = formatarTelefone(decodificar(url.pathname));
      if (somenteDigitos(numero).length >= 8) telefones.add(numero);
      continue;
    }
    if (url.protocol === "mailto:") {
      const email = decodificar(url.pathname).split("?")[0].trim().toLowerCase();
      if (/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) emails.add(email);
      continue;
    }
    if (url.protocol === "whatsapp:" || /(^|\.)(wa\.me|whatsapp\.com)$/i.test(url.hostname)) {
      const numero = url.hostname.endsWith("wa.me") ? url.pathname : (url.searchParams.get("phone") ?? "");
      if (somenteDigitos(numero).length >= 10) whatsapp.add(formatarTelefone(numero));
      continue;
    }
    if (!/^https?:$/.test(url.protocol)) continue;
    if (MAPA.test(`${url.hostname}${url.pathname}`)) {
      mapas.add(url.href);
      continue;
    }
    const rede = REDES.find(([, padrao]) => padrao.test(url.hostname));
    if (!rede || COMPARTILHAR.test(`${url.pathname}${url.search}`)) continue;
    const perfil = `${url.origin}${url.pathname}`.replace(/\/+$/, "");
    // A página inicial da rede (`instagram.com/`) não é perfil de ninguém.
    if (url.pathname.replace(/\/+$/, "") && !redes.has(perfil)) redes.set(perfil, rede[0]);
  }

  for (const texto of textos) {
    for (const m of texto.matchAll(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g)) {
      if (!/\.(png|jpe?g|webp|gif|svg)$/i.test(m[0])) emails.add(m[0].toLowerCase());
    }
    for (const m of texto.matchAll(/(?:\+?55\s?)?\(\d{2}\)\s?9?\s?\d{4}[-\s.]?\d{4}/g)) telefones.add(formatarTelefone(m[0]));
  }

  return {
    telefones: [...telefones],
    whatsapp: [...whatsapp],
    emails: [...emails],
    redes: [...redes.entries()].map(([endereco, nome]) => ({ nome, endereco })),
    mapas: [...mapas],
  };
}

/* ------------------------------------------------------------------ *
 * O que se repete em todas as páginas
 * ------------------------------------------------------------------ */

const normalizar = (texto) => String(texto ?? "").replace(/\s+/g, " ").trim().toLowerCase();

/**
 * A assinatura de um bloco: dois blocos com a mesma assinatura são o mesmo
 * conteúdo, onde quer que estejam.
 * @param {Record<string, any>} bloco
 * @param {(bloco: Record<string, any>) => string | null} [chaveDaImagemDoBloco]
 */
export function assinaturaDoBloco(bloco, chaveDaImagemDoBloco = (item) => chaveDaImagem(item.enderecos?.[0] ?? "")) {
  switch (bloco.tipo) {
    case "imagem":
      return `imagem:${chaveDaImagemDoBloco(bloco)}`;
    case "formulario":
      return `formulario:${normalizar((bloco.campos ?? []).join("|"))}`;
    case "tabela":
      return `tabela:${normalizar((bloco.linhas ?? []).flat().join("|"))}`;
    case "video":
    case "incorporado":
      return `${bloco.tipo}:${bloco.endereco ?? ""}`;
    case "botao":
      return `botao:${normalizar(bloco.texto)}`;
    default:
      return `texto:${normalizar(bloco.texto)}`;
  }
}

/**
 * Separa o que é de cada página do que é do site inteiro: cabeçalho, menu e
 * rodapé, e qualquer bloco que se repete em boa parte das páginas (a faixa
 * "Fale conosco" de toda página). Tira também as repetições dentro de uma mesma
 * página — versões de celular e de computador do mesmo trecho.
 *
 * @template {{ blocos: Array<Record<string, any>> }} P
 * @param {P[]} paginas
 * @param {{ assinatura?: (bloco: Record<string, any>) => string }} [opcoes]
 * @returns {{ paginas: Array<P & { proprios: Array<Record<string, any>> }>, comum: { cabecalho: Array<Record<string, any>>, rodape: Array<Record<string, any>>, repetidos: Array<Record<string, any>> } }}
 */
export function separarComum(paginas, { assinatura = (bloco) => assinaturaDoBloco(bloco) } = {}) {
  const porPagina = paginas.map((pagina) => {
    const vistos = new Set();
    return pagina.blocos.filter((bloco) => {
      const chave = assinatura(bloco);
      if (chave === "texto:" || vistos.has(chave)) return false;
      vistos.add(chave);
      return true;
    });
  });

  /** Em quantas páginas cada bloco do conteúdo aparece. */
  const frequencia = new Map();
  for (const blocos of porPagina) {
    for (const bloco of blocos) {
      if (bloco.regiao !== "conteudo") continue;
      const chave = assinatura(bloco);
      frequencia.set(chave, (frequencia.get(chave) ?? 0) + 1);
    }
  }
  const minimo = Math.max(3, Math.ceil(paginas.length * 0.6));
  const repetido = (bloco) => paginas.length >= 3 && (frequencia.get(assinatura(bloco)) ?? 0) >= minimo;

  const comum = { cabecalho: [], rodape: [], repetidos: [] };
  const noComum = new Set();
  const guardar = (lista, bloco) => {
    const chave = assinatura(bloco);
    if (noComum.has(chave)) return;
    noComum.add(chave);
    lista.push(bloco);
  };

  const resultado = paginas.map((pagina, indice) => {
    const proprios = [];
    for (const bloco of porPagina[indice]) {
      if (bloco.regiao === "cabecalho") guardar(comum.cabecalho, bloco);
      else if (bloco.regiao === "rodape") guardar(comum.rodape, bloco);
      else if (bloco.regiao === "menu") continue;
      else if (repetido(bloco)) guardar(comum.repetidos, bloco);
      else proprios.push(bloco);
    }
    return { ...pagina, proprios };
  });

  return { paginas: resultado, comum };
}

/* ------------------------------------------------------------------ *
 * Markdown
 * ------------------------------------------------------------------ */

const umaLinha = (texto) => String(texto ?? "").replace(/\s*\n\s*/g, " ").trim();
const celula = (texto) => umaLinha(texto).replace(/\|/g, "\\|") || " ";

/** O que um `<iframe>` mostra, pelo endereço. */
export function tipoDoIncorporado(endereco) {
  if (/youtube\.com|youtube-nocookie\.com|youtu\.be|vimeo\.com/i.test(endereco)) return "Vídeo";
  if (/google\.[a-z.]+\/maps|maps\.google|goo\.gl\/maps/i.test(endereco)) return "Mapa";
  if (/instagram\.com/i.test(endereco)) return "Publicação do Instagram";
  return "Conteúdo de outro site";
}

/**
 * Um bloco em Markdown. `imagem(bloco)` diz onde a foto foi parar no material —
 * `null` quando ela ficou de fora, e o bloco some.
 *
 * @param {Record<string, any>} bloco
 * @param {(bloco: Record<string, any>) => { arquivo: string, alt: string } | null} imagem
 * @param {string} prefixoDasImagens o caminho de `imagens/` a partir do arquivo
 */
export function blocoEmMarkdown(bloco, imagem, prefixoDasImagens) {
  switch (bloco.tipo) {
    case "titulo":
      return `${"#".repeat(Math.min(6, (bloco.nivel ?? 2) + 1))} ${umaLinha(bloco.texto)}`;
    case "item":
      return `- ${umaLinha(bloco.texto)}`;
    case "termo":
      return `**${umaLinha(bloco.texto)}**`;
    case "citacao":
      return String(bloco.texto).split("\n").map((linha) => `> ${linha}`).join("\n");
    case "legenda":
      return `*${umaLinha(bloco.texto)}*`;
    case "botao":
      return bloco.href ? `[Botão: ${umaLinha(bloco.texto)}](${bloco.href})` : `[Botão: ${umaLinha(bloco.texto)}]`;
    case "imagem": {
      const achada = imagem(bloco);
      if (!achada) return null;
      const alt = umaLinha(bloco.alt || achada.alt).replace(/[[\]]/g, "");
      return `![${alt}](${prefixoDasImagens}${achada.arquivo})${bloco.fundo ? " *(foto de fundo da seção)*" : ""}`;
    }
    case "video":
      return `Vídeo: ${bloco.endereco || bloco.poster}`;
    case "incorporado":
      return `${tipoDoIncorporado(bloco.endereco)} incorporado: ${bloco.endereco}`;
    case "formulario": {
      const campos = bloco.campos?.length ? `campos ${bloco.campos.join(", ")}` : "sem campos identificados";
      return `**Formulário** — ${campos}${bloco.botao ? `; botão “${umaLinha(bloco.botao)}”` : ""}.`;
    }
    case "tabela": {
      const [cabeca, ...corpo] = bloco.linhas;
      const colunas = Math.max(...bloco.linhas.map((linha) => linha.length));
      const linha = (celulas) => `| ${Array.from({ length: colunas }, (_, i) => celula(celulas[i] ?? "")).join(" | ")} |`;
      return [linha(cabeca), `|${" --- |".repeat(colunas)}`, ...corpo.map(linha)].join("\n");
    }
    default:
      return String(bloco.texto ?? "").trim().replace(/\n/g, "  \n");
  }
}

/** Vários blocos: itens de lista colados, o resto com uma linha em branco entre eles. */
export function blocosEmMarkdown(blocos, imagem, prefixoDasImagens) {
  let saida = "";
  let anterior = null;
  for (const bloco of blocos) {
    const texto = blocoEmMarkdown(bloco, imagem, prefixoDasImagens);
    if (!texto) continue;
    if (saida) saida += anterior === "item" && bloco.tipo === "item" ? "\n" : "\n\n";
    saida += texto;
    anterior = bloco.tipo;
  }
  return saida;
}

/**
 * O menu do site em lista, com o arquivo de cada página extraída.
 * @param {Array<{ texto: string, href: string, filhos: any[] }>} itens
 * @param {(href: string) => string | null} arquivoDaPagina
 */
export function menuEmMarkdown(itens, arquivoDaPagina, nivel = 0) {
  return itens
    .map((item) => {
      const arquivo = item.href ? arquivoDaPagina(item.href) : null;
      const destino = arquivo ? ` → \`${arquivo}\`` : item.href && !/^javascript:|#$/.test(item.href) ? ` → ${item.href}` : "";
      const linha = `${"  ".repeat(nivel)}- ${umaLinha(item.texto)}${destino}`;
      const filhos = item.filhos?.length ? `\n${menuEmMarkdown(item.filhos, arquivoDaPagina, nivel + 1)}` : "";
      return `${linha}${filhos}`;
    })
    .join("\n");
}

/** O nome comum de uma família de fonte: `"Poppins", sans-serif` vira `Poppins`. */
export const fontePrincipal = (familia) =>
  String(familia ?? "")
    .split(",")[0]
    .replace(/["']/g, "")
    .trim() || null;
