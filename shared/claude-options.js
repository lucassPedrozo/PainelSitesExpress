/**
 * As opções do motor Claude que a tela de Configurações (pela API) e a revisão
 * do briefing (na interface) mostram com os mesmos nomes, e o limite dos
 * anexos de um ajuste, que a API confere e a interface avisa antes de subir.
 */

/** Como a tela chama cada nível do `--effort` do Claude Code. */
export const EFFORT_LABELS = { low: "Baixo", medium: "Médio", high: "Alto", xhigh: "Muito alto", max: "Máximo" };

/** Até onde o visual do site se afasta do convencional. */
export const ART_DIRECTION_LEVELS = [
  { value: "sobria", label: "Sóbria" },
  { value: "autoral", label: "Autoral" },
  { value: "ousada", label: "Ousada" },
];

/** Quanta animação o site leva. */
export const MOTION_LEVELS = [
  { value: "discreto", label: "Discreto" },
  { value: "expressivo", label: "Expressivo" },
  { value: "cinematografico", label: "Cinematográfico" },
];

/** Um pedido de ajuste leva até vinte arquivos de 20 MB. */
export const MAX_ADJUST_ATTACHMENTS = 20;
export const MAX_ADJUST_ATTACHMENT_BYTES = 20 * 1024 * 1024;

/**
 * Os arquivos do projeto — os que ficam no painel para todos os ajustes
 * seguintes: até quatrocentos, de até 50 MB cada, somando até 500 MB.
 */
export const MAX_PROJECT_FILES = 400;
export const MAX_PROJECT_FILE_BYTES = 50 * 1024 * 1024;
export const MAX_PROJECT_FILES_BYTES = 500 * 1024 * 1024;

/** Word, Excel, PowerPoint e OpenDocument: o painel guarda o texto e as imagens de dentro. */
export const PROJECT_FILE_OFFICE_EXTENSIONS = ["docx", "xlsx", "pptx", "odt", "ods", "odp"];

/**
 * Os arquivos que um ajuste aceita, pela extensão com que ficam no disco:
 * o que o agente abre (imagem, PDF, texto) e o que vai ao site como está
 * (fonte, vídeo, áudio). A API confere o conteúdo; a tela só filtra antes.
 */
export const ADJUST_ATTACHMENT_EXTENSIONS = {
  imagem: ["png", "jpg", "webp", "gif", "avif", "svg", "ico"],
  documento: ["pdf", "txt", "md", "csv", "json", "html", "css"],
  fonte: ["woff", "woff2", "ttf", "otf"],
  midia: ["mp4", "webm", "mp3"],
};
