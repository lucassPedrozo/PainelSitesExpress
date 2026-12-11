import { parse } from "parse5";

/**
 * Lê e reescreve os endereços de HTML e CSS sem tocar em mais nada.
 *
 * A cópia precisa ser fiel byte a byte fora dos endereços, e por isso nada aqui
 * remonta o documento: o `parse5` diz onde cada atributo está no texto original,
 * e só aqueles trechos são trocados. Espaços, comentários, ordem dos atributos e
 * erros de marcação do site continuam como vieram.
 *
 * O texto entra como `latin1` (um caractere por byte, ver `textoDoArquivo`): o
 * que não é endereço volta exatamente aos mesmos bytes, seja o site UTF-8 ou
 * ISO-8859-1.
 */

/** Um endereço por atributo, por elemento. `*` vale para qualquer um. */
const ATRIBUTOS_DE_ENDERECO = {
  a: ["href"],
  area: ["href"],
  link: ["href"],
  script: ["src"],
  img: ["src", "lowsrc"],
  iframe: ["src"],
  frame: ["src"],
  source: ["src"],
  video: ["src", "poster"],
  audio: ["src"],
  track: ["src"],
  embed: ["src"],
  object: ["data"],
  input: ["src"],
  image: ["href", "xlink:href"],
  use: ["href", "xlink:href"],
};

/** `<link rel>` que aponta para um arquivo que o navegador usa. */
const REL_DE_RECURSO = /(^|\s)(stylesheet|icon|shortcut|apple-touch-icon|apple-touch-icon-precomposed|mask-icon|manifest|preload|prefetch|modulepreload)(\s|$)/i;
/** `<meta>` com imagem: fica com o endereço absoluto, mas o arquivo precisa vir junto. */
const META_DE_IMAGEM = /^(og:image(:secure_url)?|twitter:image(:src)?|msapplication-tileimage|thumbnail)$/i;
/** Atributos de carregamento preguiçoso, que quase todo plugin inventa à sua maneira. */
const DATA_COM_ENDERECO = /^data-(.*-)?(src|bg|background|image|img|poster|lazy|original|url)(-.*)?$/i;
const EXTENSAO_DE_RECURSO = /\.(png|jpe?g|gif|webp|avif|svg|ico|bmp|css|js|mjs|json|xml|woff2?|ttf|otf|eot|mp4|webm|ogg|ogv|mp3|wav|m4a|pdf|docx?|xlsx?|pptx?|zip|txt|webmanifest)(?=$|[?#])/i;

const NAO_E_ENDERECO = /^(data:|blob:|javascript:|mailto:|tel:|sms:|about:|#|whatsapp:|geo:|callto:)/i;

const ESCAPA_ATRIBUTO = { "&": "&amp;", '"': "&quot;", "'": "&#39;", "<": "&lt;", ">": "&gt;" };
const escaparAtributo = (valor) => valor.replace(/[&"'<>]/g, (c) => ESCAPA_ATRIBUTO[c]);

/**
 * O charset de uma página: o do cabeçalho, depois o da marcação, depois UTF-8.
 *
 * @param {Buffer} bytes
 * @param {string | null | undefined} contentType
 */
export function charsetDe(bytes, contentType) {
  const doCabecalho = /charset=["']?([\w-]+)/i.exec(contentType ?? "")?.[1];
  const inicio = bytes.subarray(0, 4096).toString("latin1");
  const daMarcacao = /<meta[^>]+charset=["']?\s*([\w-]+)/i.exec(inicio)?.[1];
  return (doCabecalho ?? daMarcacao ?? "utf-8").toLowerCase();
}

/** Um valor lido em `latin1`, com os caracteres de verdade. */
function decodificar(valor, charset) {
  if (/^[\x20-\x7e]*$/.test(valor)) return valor;
  try {
    return new TextDecoder(charset).decode(Buffer.from(valor, "latin1"));
  } catch {
    return Buffer.from(valor, "latin1").toString("utf8");
  }
}

function resolver(bruto, base) {
  const valor = bruto.trim();
  if (!valor || NAO_E_ENDERECO.test(valor)) return null;
  try {
    const url = new URL(valor, base);
    return url.protocol === "http:" || url.protocol === "https:" ? url : null;
  } catch {
    return null;
  }
}

/** Cada candidato de um `srcset`, sem quebrar nas vírgulas de dentro de um endereço. */
function candidatosDoSrcset(valor) {
  const candidatos = [];
  let posicao = 0;
  while (posicao < valor.length) {
    while (posicao < valor.length && /[\s,]/.test(valor[posicao])) posicao += 1;
    if (posicao >= valor.length) break;
    let fim = posicao;
    while (fim < valor.length && !/\s/.test(valor[fim])) fim += 1;
    const bruto = valor.slice(posicao, fim);
    posicao = fim;
    // Vírgula colada no fim do endereço separa o candidato: não há descritor.
    if (bruto.endsWith(",")) {
      candidatos.push({ endereco: bruto.replace(/,+$/, ""), descritor: "" });
      continue;
    }
    let fimDoDescritor = posicao;
    while (fimDoDescritor < valor.length && valor[fimDoDescritor] !== ",") fimDoDescritor += 1;
    candidatos.push({ endereco: bruto, descritor: valor.slice(posicao, fimDoDescritor).trim() });
    posicao = fimDoDescritor + 1;
  }
  return candidatos;
}

/* ------------------------------------------------------------------ *
 * CSS
 * ------------------------------------------------------------------ */

// O endereço sem aspas não tem espaço nem parêntese (a especificação do CSS
// exige aspas ou escape nesses casos). Parar no próximo `(` mantém a varredura
// linear: com `[^)]*?`, um CSS com meio MB de "url(x" sem fechar demorava
// dezenas de segundos — quadrático — e travava o painel inteiro.
const URL_DO_CSS = /url\(\s*(?:"([^"]*)"|'([^']*)'|([^)'"\s(][^)\s(]*))\s*\)/gi;
const IMPORT_DO_CSS = /@import\s+(?:"([^"]+)"|'([^']+)')/gi;

/**
 * Passa `trocar` em cada endereço de um CSS.
 *
 * @param {string} css em `latin1`
 * @param {URL | string} base
 * @param {(url: URL, contexto: { tipo: string, bruto: string }) => string | null} trocar
 *   devolve o endereço novo; `null` deixa como está
 */
export function reescreverCss(css, base, trocar) {
  const uma = (bruto, inteiro, montar) => {
    const url = resolver(bruto, base);
    if (!url) return inteiro;
    const novo = trocar(url, { tipo: "css", bruto });
    return novo === null ? inteiro : montar(novo);
  };
  return css
    .replace(URL_DO_CSS, (inteiro, duplas, simples, livre) => uma(duplas ?? simples ?? livre ?? "", inteiro, (novo) => `url("${novo}")`))
    .replace(IMPORT_DO_CSS, (inteiro, duplas, simples) => uma(duplas ?? simples ?? "", inteiro, (novo) => `@import "${novo}"`));
}

/* ------------------------------------------------------------------ *
 * Endereços do próprio site dentro de texto (script, JSON em atributo)
 * ------------------------------------------------------------------ */

const escaparRegex = (texto) => texto.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Acha os endereços absolutos do site num texto qualquer, com as barras
 * escapadas ou não (`https:\/\/site\/a.png`, como o WordPress imprime):
 * configurações em `<script>` e o JSON de `data-settings`.
 *
 * @param {string} texto
 * @param {string[]} hosts
 * @param {(url: URL, contexto: { escapado: boolean, semCaminho: boolean }) => string | null} trocar
 *   `semCaminho`: o texto tinha só o domínio, sem a barra final
 */
export function trocarEnderecosNoTexto(texto, hosts, trocar) {
  if (!hosts.length) return texto;
  const alternativas = hosts.map(escaparRegex).join("|");
  const padrao = new RegExp(`(?:https?:)?(\\\\?/\\\\?/)(?:${alternativas})(?::\\d+)?(?![\\w.-])((?:\\\\?/[^\\s"'<>()\\\\,;&]*)*)`, "gi");
  return texto.replace(padrao, (inteiro, barras, resto) => {
    const escapado = barras.startsWith("\\");
    const caminho = (resto ?? "").replace(/\\\//g, "/");
    let url;
    try {
      url = new URL(`https://${hosts[0]}${caminho || "/"}`);
    } catch {
      return inteiro;
    }
    const novo = trocar(url, { escapado, semCaminho: !caminho });
    if (novo === null) return inteiro;
    return escapado ? novo.replace(/\//g, "\\/") : novo;
  });
}

/* ------------------------------------------------------------------ *
 * HTML
 * ------------------------------------------------------------------ */

/**
 * @typedef {{
 *   tipo: "pagina" | "recurso" | "imagem-meta",
 *   elemento: string,
 *   atributo: string,
 * }} Referencia
 *
 * @typedef {{ action: string | null, method: string, nome: string | null, senha: boolean }} Formulario
 */

const atributoDe = (no, nome) => no.attrs?.find((attr) => attr.name === nome)?.value ?? null;

/** Vai para o relatório: é o único texto daqui que sai do `latin1`. */
function nomeDoFormulario(no, charset) {
  const nome = atributoDe(no, "name") ?? atributoDe(no, "aria-label") ?? atributoDe(no, "id");
  return nome === null ? null : decodificar(nome, charset);
}

function percorrer(no, visitar) {
  visitar(no);
  for (const filho of no.childNodes ?? []) percorrer(filho, visitar);
  if (no.content) percorrer(no.content, visitar);
}

/**
 * O JSON-LD descreve o site aos buscadores, com os endereços oficiais: fica como
 * veio. O `application/json` não entra aqui: é configuração que os scripts leem
 * (o WordPress guarda assim o endereço do script de emojis).
 */
const ROTEIRO_DE_DADOS = /^application\/ld\+json$/i;

/**
 * Passa `trocar` em cada endereço do documento e devolve o HTML com os trechos
 * trocados. Com um `trocar` que só anota e devolve `null`, é a leitura dos
 * endereços da página, e o texto volta igual.
 *
 * @param {string} html em `latin1`
 * @param {{
 *   base: URL,
 *   charset: string,
 *   hosts: string[],
 *   trocar: (url: URL, referencia: Referencia) => string | null,
 *   trocarNoTexto: (url: URL, contexto: { escapado: boolean, semCaminho: boolean }) => string | null,
 * }} opcoes
 * @returns {{ html: string, formularios: Formulario[] }}
 */
export function reescreverHtml(html, { base, charset, hosts, trocar, trocarNoTexto }) {
  const documento = parse(html, { sourceCodeLocationInfo: true });
  /** @type {Array<{ inicio: number, fim: number, texto: string }>} */
  const trechos = [];
  /** @type {Formulario[]} */
  const formularios = [];

  // A `<base>` muda onde tudo aponta. Lida antes de qualquer outro elemento,
  // e depois tirada: os endereços novos são relativos ao arquivo.
  let baseDoDocumento = base;
  percorrer(documento, (no) => {
    if (no.nodeName !== "base" || baseDoDocumento !== base) return;
    const href = atributoDe(no, "href");
    const url = href ? resolver(decodificar(href, charset), base) : null;
    if (url) baseDoDocumento = url;
    if (no.sourceCodeLocation) {
      trechos.push({ inicio: no.sourceCodeLocation.startOffset, fim: no.sourceCodeLocation.endOffset, texto: "" });
    }
  });

  const substituirAtributo = (no, nome, novoValor) => {
    const local = no.sourceCodeLocation?.attrs?.[nome] ?? no.sourceCodeLocation?.startTag?.attrs?.[nome];
    if (!local) return;
    const original = html.slice(local.startOffset, local.endOffset);
    const igual = original.indexOf("=");
    const cabeca = igual >= 0 ? original.slice(0, igual) : original;
    const aspas = igual >= 0 && original[igual + 1] === "'" ? "'" : '"';
    const valor = aspas === "'" ? novoValor.replace(/'/g, "&#39;").replace(/&(?!#39;|amp;|quot;|lt;|gt;)/g, "&amp;") : escaparAtributo(novoValor);
    trechos.push({ inicio: local.startOffset, fim: local.endOffset, texto: `${cabeca}=${aspas}${valor}${aspas}` });
  };

  const removerAtributo = (no, nome) => {
    const local = no.sourceCodeLocation?.attrs?.[nome] ?? no.sourceCodeLocation?.startTag?.attrs?.[nome];
    if (local) trechos.push({ inicio: local.startOffset, fim: local.endOffset, texto: "" });
  };

  /** O valor cru de um atributo, sem entidades trocadas, para mexer no texto como veio. */
  const trocarTextoDoAtributo = (no, nome) => {
    const local = no.sourceCodeLocation?.attrs?.[nome] ?? no.sourceCodeLocation?.startTag?.attrs?.[nome];
    if (!local) return;
    const original = html.slice(local.startOffset, local.endOffset);
    const novo = trocarEnderecosNoTexto(original, hosts, trocarNoTexto);
    if (novo !== original) trechos.push({ inicio: local.startOffset, fim: local.endOffset, texto: novo });
  };

  const referencia = (tipo, no, atributo) => ({ tipo, elemento: no.nodeName, atributo });

  const trocarEndereco = (no, atributo, tipo) => {
    const bruto = atributoDe(no, atributo);
    if (bruto === null) return false;
    const url = resolver(decodificar(bruto, charset), baseDoDocumento);
    if (!url) return false;
    const novo = trocar(url, referencia(tipo, no, atributo));
    if (novo !== null && novo !== bruto) substituirAtributo(no, atributo, novo);
    return novo !== null;
  };

  const trocarSrcset = (no, atributo) => {
    const bruto = atributoDe(no, atributo);
    if (!bruto) return;
    let mudou = false;
    const novos = candidatosDoSrcset(decodificar(bruto, charset)).map(({ endereco, descritor }) => {
      const url = resolver(endereco, baseDoDocumento);
      const novo = url ? trocar(url, referencia("recurso", no, atributo)) : null;
      if (novo !== null) mudou = true;
      return `${novo ?? endereco}${descritor ? ` ${descritor}` : ""}`;
    });
    if (mudou) substituirAtributo(no, atributo, novos.join(", "));
  };

  const trocarCssDoEstilo = (texto) =>
    reescreverCss(texto, baseDoDocumento, (url, contexto) => trocar(url, { tipo: "recurso", elemento: "style", atributo: contexto.tipo }));

  percorrer(documento, (no) => {
    if (!no.attrs) return;
    const elemento = no.nodeName;

    if (elemento === "form") {
      formularios.push({
        action: atributoDe(no, "action"),
        method: (atributoDe(no, "method") ?? "get").toLowerCase(),
        nome: nomeDoFormulario(no, charset),
        senha: false,
      });
    }
    if (elemento === "input" && atributoDe(no, "type")?.toLowerCase() === "password" && formularios.length) {
      /** @type {Formulario} */ (formularios.at(-1)).senha = true;
    }

    if (elemento === "link") {
      const rel = atributoDe(no, "rel") ?? "";
      if (REL_DE_RECURSO.test(rel)) {
        const trocou = trocarEndereco(no, "href", "recurso");
        // O CSS copiado tem os endereços trocados: o hash do original não bate mais.
        if (trocou && atributoDe(no, "integrity") !== null) removerAtributo(no, "integrity");
        trocarSrcset(no, "imagesrcset");
      }
      // canonical, alternate, shortlink e afins dizem qual é o endereço oficial: ficam.
    } else if (elemento === "meta") {
      const propriedade = atributoDe(no, "property") ?? atributoDe(no, "name") ?? "";
      const conteudo = atributoDe(no, "content");
      if (conteudo && META_DE_IMAGEM.test(propriedade)) {
        const url = resolver(decodificar(conteudo, charset), baseDoDocumento);
        if (url) trocar(url, referencia("imagem-meta", no, "content"));
      }
      if (atributoDe(no, "http-equiv")?.toLowerCase() === "refresh" && conteudo) {
        const m = /^(\s*\d+\s*;\s*url\s*=\s*['"]?)([^'"]+)(['"]?\s*)$/i.exec(conteudo);
        const url = m ? resolver(decodificar(m[2], charset), baseDoDocumento) : null;
        const novo = url ? trocar(url, referencia("pagina", no, "content")) : null;
        if (m && novo !== null) substituirAtributo(no, "content", `${m[1]}${novo}${m[3]}`);
      }
    } else {
      for (const atributo of ATRIBUTOS_DE_ENDERECO[elemento] ?? []) {
        const tipo = elemento === "a" || elemento === "area" || elemento === "iframe" || elemento === "frame" ? "pagina" : "recurso";
        trocarEndereco(no, atributo, tipo);
      }
    }

    if (atributoDe(no, "srcset") !== null) trocarSrcset(no, "srcset");

    for (const attr of no.attrs) {
      const nome = attr.name;
      if (nome === "style") {
        const novo = trocarCssDoEstilo(attr.value);
        if (novo !== attr.value) substituirAtributo(no, "style", novo);
        continue;
      }
      if (!nome.startsWith("data-")) continue;
      if (/srcset$/i.test(nome)) {
        trocarSrcset(no, nome);
      } else if (DATA_COM_ENDERECO.test(nome) && EXTENSAO_DE_RECURSO.test(attr.value.trim().split(/\s/)[0] ?? "")) {
        trocarEndereco(no, nome, "recurso");
      } else {
        trocarTextoDoAtributo(no, nome);
      }
    }

    if (elemento === "style") {
      const texto = no.childNodes?.[0];
      const local = texto?.sourceCodeLocation;
      if (texto?.value && local) {
        const novo = trocarCssDoEstilo(html.slice(local.startOffset, local.endOffset));
        if (novo !== html.slice(local.startOffset, local.endOffset)) trechos.push({ inicio: local.startOffset, fim: local.endOffset, texto: novo });
      }
    }

    if (elemento === "script" && !ROTEIRO_DE_DADOS.test(atributoDe(no, "type") ?? "")) {
      const texto = no.childNodes?.[0];
      const local = texto?.sourceCodeLocation;
      if (texto?.value && local) {
        const original = html.slice(local.startOffset, local.endOffset);
        const novo = trocarEnderecosNoTexto(original, hosts, trocarNoTexto);
        if (novo !== original) trechos.push({ inicio: local.startOffset, fim: local.endOffset, texto: novo });
      }
    }
  });

  return { html: aplicarTrechos(html, trechos), formularios };
}

/** Do fim para o começo: um trecho trocado não muda a posição dos anteriores. */
function aplicarTrechos(texto, trechos) {
  let saida = texto;
  const ordenados = [...trechos].sort((a, b) => b.inicio - a.inicio);
  let limite = Infinity;
  for (const { inicio, fim, texto: novo } of ordenados) {
    if (fim > limite) continue;
    saida = saida.slice(0, inicio) + novo + saida.slice(fim);
    limite = inicio;
  }
  return saida;
}
