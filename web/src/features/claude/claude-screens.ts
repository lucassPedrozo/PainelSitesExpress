/**
 * As telas que o motor fotografa, organizadas pelo nome do arquivo.
 *
 * O motor (`joinvixable/agent/review/visual.ts`) nomeia cada imagem como
 * `[página-]<largura>-<n>.png`: `desktop` é 1280 px, `celular` é 390 px e as
 * outras larguras vêm escritas (`768px`, `1440px`); a página inicial não tem
 * prefixo (`desktop-1`), as outras sim (`servicos-desktop-1`). Cada imagem
 * junta telas seguidas da página, de 800 px de altura: no computador, duas
 * empilhadas (reduzidas para 1280 px de largura acima disso); no tablet, duas
 * lado a lado; no celular, três lado a lado.
 *
 * Daqui sai a árvore que a galeria percorre — dispositivo, resolução, página
 * e as imagens em ordem — e a proporção de cada imagem, para a miniatura não
 * cortar nada. O que não segue o padrão fica em "outras", na ordem que veio.
 */

export type ScreenDevice = "computador" | "tablet" | "celular";

export type ScreenFile = { file: string; page: string; width: number; device: ScreenDevice; order: number };

export type ScreenPage = { id: string; label: string; files: ScreenFile[] };
export type ScreenWidth = { width: number; label: string; pages: ScreenPage[]; count: number };
export type ScreenDeviceGroup = { id: ScreenDevice; label: string; widths: ScreenWidth[]; count: number };

export type ScreenTree = { devices: ScreenDeviceGroup[]; others: string[]; multiPage: boolean };

const NOME = /^(?:(.+)-)?(desktop|celular|(\d{3,4})px)-(\d+)\.png$/i;

const DISPOSITIVOS: Array<{ id: ScreenDevice; label: string; padrao: number }> = [
  { id: "computador", label: "Computador", padrao: 1280 },
  { id: "tablet", label: "Tablet", padrao: 768 },
  { id: "celular", label: "Celular", padrao: 390 },
];

/** Os mesmos cortes do motor: de 1000 px para cima é tela larga, de 600 px é tablet. */
const dispositivoDe = (largura: number): ScreenDevice => (largura >= 1000 ? "computador" : largura >= 600 ? "tablet" : "celular");

export const INICIO = "inicio";

/** "quem-somos" → "Quem somos"; a página sem prefixo é o Início. */
export function pageLabel(page: string) {
  if (page === INICIO) return "Início";
  const texto = page.replace(/[-_]+/g, " ").trim();
  return texto.charAt(0).toLocaleUpperCase("pt-BR") + texto.slice(1);
}

export function parseScreen(file: string): ScreenFile | null {
  const casou = NOME.exec(file);
  if (!casou) return null;
  const [, pagina, rotulo, numero, ordem] = casou;
  const width = rotulo.toLowerCase() === "desktop" ? 1280 : rotulo.toLowerCase() === "celular" ? 390 : Number(numero);
  return { file, page: pagina ? pagina.toLowerCase() : INICIO, width, device: dispositivoDe(width), order: Number(ordem) };
}

export function organizeScreens(files: string[]): ScreenTree {
  const telas: ScreenFile[] = [];
  const others: string[] = [];
  for (const file of files) {
    const tela = parseScreen(file);
    if (tela) telas.push(tela);
    else others.push(file);
  }

  const paginas = new Set(telas.map((tela) => tela.page));
  const ordemDasPaginas = (a: string, b: string) => (a === INICIO ? -1 : b === INICIO ? 1 : a.localeCompare(b, "pt-BR"));

  const devices = DISPOSITIVOS.flatMap(({ id, label }) => {
    const doDispositivo = telas.filter((tela) => tela.device === id);
    if (!doDispositivo.length) return [];
    const larguras = [...new Set(doDispositivo.map((tela) => tela.width))].sort((a, b) => a - b);
    const widths = larguras.map((width): ScreenWidth => {
      const daLargura = doDispositivo.filter((tela) => tela.width === width);
      const pages = [...new Set(daLargura.map((tela) => tela.page))].sort(ordemDasPaginas).map((page) => ({
        id: page,
        label: pageLabel(page),
        files: daLargura.filter((tela) => tela.page === page).sort((a, b) => a.order - b.order),
      }));
      return { width, label: `${width} px`, pages, count: daLargura.length };
    });
    return [{ id, label, widths, count: doDispositivo.length }];
  });

  return { devices, others, multiPage: paginas.size > 1 };
}

/** A resolução que o dispositivo abre: a de sempre do motor, quando existe; senão a primeira. */
export function defaultWidth(device: ScreenDeviceGroup): ScreenWidth {
  const padrao = DISPOSITIVOS.find((item) => item.id === device.id)?.padrao;
  return device.widths.find((item) => item.width === padrao) ?? device.widths[0];
}

/**
 * A proporção (largura ÷ altura) de uma imagem cheia: o tamanho que o motor
 * dá à janela da captura. A última imagem de uma página pode ter menos telas;
 * ela cabe no mesmo quadro, alinhada em cima e à esquerda.
 */
export function screenAspect(device: ScreenDevice, width: number) {
  const ALTURA = 800;
  if (device === "computador") return Math.min(width, 1280) / (2 * ALTURA * Math.min(1, 1280 / width));
  if (device === "tablet") return (2 * width) / ALTURA;
  return (3 * width) / ALTURA;
}

/**
 * As telas que dizem mais do site de relance, para o Resumo: as duas
 * primeiras imagens do Início no computador e a primeira no celular, nas
 * resoluções de sempre. Sem o padrão, as primeiras que houver.
 */
export function previewScreens(files: string[], max = 3): string[] {
  const { devices, others } = organizeScreens(files);
  const doInicio = (id: ScreenDevice, quantas: number) => {
    const device = devices.find((item) => item.id === id);
    if (!device) return [];
    const width = defaultWidth(device);
    const pagina = width.pages.find((page) => page.id === INICIO) ?? width.pages[0];
    return pagina.files.slice(0, quantas).map((tela) => tela.file);
  };
  const escolhidas = [...doInicio("computador", 2), ...doInicio("celular", 1)];
  const resto = [...devices.flatMap((device) => device.widths.flatMap((width) => width.pages.flatMap((page) => page.files.map((tela) => tela.file)))), ...others];
  for (const file of resto) {
    if (escolhidas.length >= max) break;
    if (!escolhidas.includes(file)) escolhidas.push(file);
  }
  return escolhidas.slice(0, max);
}
