import { createHash } from "node:crypto";
import path from "node:path";

/**
 * De um endereço da internet para um arquivo do site copiado.
 *
 * A regra é manter o caminho do original: `/wp-content/x.png` continua em
 * `wp-content/x.png`, e o endereço de uma página continua abrindo no domínio
 * depois da troca. O que muda é só o que não pode continuar igual:
 *
 * - o que o servidor original interpretava (`.php`, `.asp`…) não pode ser
 *   gravado assim — na hospedagem nova rodaria como programa — e vira um
 *   arquivo do tipo que ele respondeu;
 * - o que o painel usa para decidir como publicar (`package.json`, `.github`)
 *   não pode vir de um site alheio: mudaria o build, que roda com os secrets
 *   do FTP;
 * - nome que o Windows recusa e dois arquivos que só diferem em maiúsculas.
 */

/** Limite de pastas: o da pasta do projeto (16), descontando `site/`. */
const MAX_PASTAS = 12;
const MAX_NOME = 120;

const RESERVADO_WINDOWS = /^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i;
// eslint-disable-next-line no-control-regex
const CARACTERE_PROIBIDO = /[<>:"|?*\\\u0000-\u001f]/g;

/** O servidor executaria: nunca fica com esta extensão. */
const EXECUTAVEL = /\.(php\d?|phtml|phar|asp|aspx|ashx|jsp|jspx|cgi|pl|py|rb|sh|cfm|htaccess|htpasswd|ini|user\.ini)$/i;

/** Na raiz do repositório, estes nomes mudam o que o build faz. */
const NOME_DO_BUILD = /^(package(-lock)?\.json|npm-shrinkwrap\.json|bun\.lockb?|pnpm-lock\.yaml|pnpm-workspace\.yaml|yarn\.lock|\.npmrc|vite\.config\.[a-z]+|tsconfig\.json|next\.config\.[a-z]+|nuxt\.config\.[a-z]+)$/i;

const EXTENSAO_DO_TIPO = {
  "text/html": ".html",
  "application/xhtml+xml": ".html",
  "text/css": ".css",
  "text/javascript": ".js",
  "application/javascript": ".js",
  "application/x-javascript": ".js",
  "application/json": ".json",
  "application/manifest+json": ".webmanifest",
  "application/xml": ".xml",
  "text/xml": ".xml",
  "text/plain": ".txt",
  "image/png": ".png",
  "image/jpeg": ".jpg",
  "image/gif": ".gif",
  "image/webp": ".webp",
  "image/avif": ".avif",
  "image/svg+xml": ".svg",
  "image/x-icon": ".ico",
  "image/vnd.microsoft.icon": ".ico",
  "font/woff2": ".woff2",
  "font/woff": ".woff",
  "font/ttf": ".ttf",
  "font/otf": ".otf",
  "application/font-woff": ".woff",
  "application/font-woff2": ".woff2",
  "application/vnd.ms-fontobject": ".eot",
  "video/mp4": ".mp4",
  "video/webm": ".webm",
  "audio/mpeg": ".mp3",
  "application/pdf": ".pdf",
};

/** @param {string | null | undefined} contentType */
export const tipoBase = (contentType) => (contentType ?? "").split(";")[0].trim().toLowerCase();

const curto = (texto) => createHash("sha256").update(texto).digest("hex").slice(0, 8);

/** Uma parte do caminho, em nome que qualquer sistema de arquivos aceita. */
function limparParte(bruta) {
  let parte;
  try {
    parte = decodeURIComponent(bruta);
  } catch {
    parte = bruta;
  }
  parte = parte.replace(CARACTERE_PROIBIDO, "-").replace(/[/]/g, "-").replace(/[. ]+$/, "");
  if (!parte) return "_";
  if (parte.startsWith(".")) parte = `_${parte.slice(1)}`;
  if (RESERVADO_WINDOWS.test(parte)) parte = `_${parte}`;
  if (parte.length > MAX_NOME) {
    const extensao = path.posix.extname(parte).slice(0, 12);
    parte = `${parte.slice(0, MAX_NOME - extensao.length - 9)}-${curto(parte)}${extensao}`;
  }
  return parte;
}

/** As partes limpas do caminho de um endereço. */
const partesDe = (pathname) => pathname.split("/").filter(Boolean).map(limparParte);

/** Texto legível de uma query: `page_id=12` → `page_id-12`. */
const nomeDaQuery = (search) => limparParte(search.replace(/^\?/, "").replace(/[=&]/g, "-")).slice(0, 60);

/**
 * O arquivo de uma página: `/` → `index.html`, `/sobre/` e `/sobre` →
 * `sobre/index.html`, `/a.html` → `a.html`.
 *
 * @param {URL} url
 * @param {string} prefixo pasta dos endereços de outro host
 */
export function arquivoDaPagina(url, prefixo = "") {
  const partes = partesDe(url.pathname);
  const ultimo = partes.at(-1) ?? "";
  const query = url.search ? nomeDaQuery(url.search) : "";
  const jaHtml = /\.html?$/i.test(ultimo) && !query;
  if (partes.length && !jaHtml) partes[partes.length - 1] = ultimo.replace(EXECUTAVEL, (ext) => `-${ext.slice(1)}`);
  if (query) partes.push(query);
  const caminho = jaHtml ? partes : [...partes, "index.html"];
  return junta(prefixo, caminho);
}

/**
 * O arquivo de um recurso (imagem, CSS, script, fonte, documento).
 *
 * @param {URL} url
 * @param {string | null | undefined} contentType
 * @param {string} prefixo
 */
export function arquivoDoRecurso(url, contentType, prefixo = "") {
  const partes = partesDe(url.pathname);
  if (!partes.length) partes.push("recurso");
  const extensaoDoTipo = EXTENSAO_DO_TIPO[tipoBase(contentType)] ?? "";
  let nome = /** @type {string} */ (partes.at(-1));

  if (EXECUTAVEL.test(nome)) {
    // `estilo.php?ver=1` que responde CSS vira `estilo-php.css`.
    nome = `${nome.replace(EXECUTAVEL, (ext) => `-${ext.slice(1)}`)}${extensaoDoTipo || ".bin"}`;
  } else if (!path.posix.extname(nome)) {
    nome = `${nome}${extensaoDoTipo || ".bin"}`;
  } else if (url.hostname && extensaoDoTipo === ".css" && !/\.css$/i.test(nome)) {
    // O endereço diz outra coisa, mas o navegador só aceita CSS com o tipo certo.
    nome = `${nome}.css`;
  }
  partes[partes.length - 1] = nome;

  return junta(prefixo, partes);
}

function junta(prefixo, partes) {
  const pastas = partes.slice(0, -1);
  const nome = /** @type {string} */ (partes.at(-1));
  const achatadas = pastas.length > MAX_PASTAS ? [...pastas.slice(0, MAX_PASTAS - 1), curto(pastas.join("/"))] : pastas;
  const relativo = [...achatadas, nome].join("/");
  if (prefixo) return `${prefixo}/${relativo}`;
  return achatadas.length === 0 && NOME_DO_BUILD.test(nome) ? `_${nome}` : relativo;
}

/**
 * A pasta dos recursos de outro endereço: `_externo/fonts.gstatic.com`.
 * @param {string} host
 */
export const pastaExterna = (host) => `_externo/${limparParte(host)}`;

/**
 * Entrega os nomes finais: dois endereços com o mesmo caminho e o mesmo
 * conteúdo (`?ver=1`, `?ver=2`) dividem o arquivo; com conteúdo diferente, o
 * segundo ganha um sufixo. A comparação ignora maiúsculas: no Windows e no
 * macOS, `Foto.png` e `foto.png` seriam o mesmo arquivo.
 */
export function criarRegistroDeArquivos() {
  /** @type {Map<string, { caminho: string, hash: string }>} */
  const ocupados = new Map();
  return {
    /**
     * @param {string} desejado
     * @param {string} hash o conteúdo
     * @returns {{ caminho: string, novo: boolean }}
     */
    reservar(desejado, hash) {
      const chave = desejado.toLowerCase();
      const atual = ocupados.get(chave);
      if (!atual) {
        ocupados.set(chave, { caminho: desejado, hash });
        return { caminho: desejado, novo: true };
      }
      if (atual.hash === hash) return { caminho: atual.caminho, novo: false };
      const { dir, name, ext } = path.posix.parse(desejado);
      const alternativo = `${dir ? `${dir}/` : ""}${name}-${hash.slice(0, 8)}${ext}`;
      const outro = ocupados.get(alternativo.toLowerCase());
      if (outro) return { caminho: outro.caminho, novo: false };
      ocupados.set(alternativo.toLowerCase(), { caminho: alternativo, hash });
      return { caminho: alternativo, novo: true };
    },
  };
}

/**
 * O endereço relativo de um arquivo do site até outro, escapado para ir num
 * atributo. Relativo porque o mesmo arquivo responde em dois lugares: numa
 * pasta da área de aprovação e na raiz do domínio.
 *
 * @param {string} de arquivo que aponta
 * @param {string} para arquivo apontado
 * @param {string} [sufixo] `#ancora`, mantido como veio
 */
export function enderecoRelativo(de, para, sufixo = "") {
  const pastaDe = path.posix.dirname(de);
  // `sobre/index.html` é apontado como `sobre/`, como no site original.
  const ePasta = /(^|\/)index\.html$/.test(para);
  const alvo = ePasta ? para.replace(/index\.html$/, "") : para;
  let relativo = path.posix.relative(`/${pastaDe === "." ? "" : pastaDe}`, `/${alvo}`);
  if (ePasta && relativo && !relativo.endsWith("/")) relativo += "/";
  if (!relativo) relativo = "./";
  return `${encodeURI(relativo).replace(/[?#]/g, encodeURIComponent)}${sufixo}`;
}
