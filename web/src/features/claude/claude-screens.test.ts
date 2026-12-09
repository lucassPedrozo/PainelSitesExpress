import { describe, expect, it } from "vitest";
import { defaultWidth, organizeScreens, pageLabel, parseScreen, previewScreens, screenAspect } from "./claude-screens";

// Como o motor lista: em ordem alfabética, com celular-10 antes de celular-2.
const ARQUIVOS = [
  "1440px-1.png",
  "360px-1.png",
  "768px-1.png",
  "768px-2.png",
  "celular-1.png",
  "celular-10.png",
  "celular-2.png",
  "desktop-1.png",
  "desktop-2.png",
  "quem-somos-celular-1.png",
  "quem-somos-desktop-1.png",
  "servicos-desktop-2.png",
  "servicos-desktop-1.png",
  "desktop-topo.png",
];

describe("as telas do motor, organizadas", () => {
  it("o nome diz a página, a largura e a ordem", () => {
    expect(parseScreen("desktop-3.png")).toEqual({ file: "desktop-3.png", page: "inicio", width: 1280, device: "computador", order: 3 });
    expect(parseScreen("quem-somos-celular-12.png")).toMatchObject({ page: "quem-somos", width: 390, device: "celular", order: 12 });
    expect(parseScreen("768px-1.png")).toMatchObject({ width: 768, device: "tablet" });
    expect(parseScreen("1024px-2.png")).toMatchObject({ width: 1024, device: "computador" });
    expect(parseScreen("360px-1.png")).toMatchObject({ width: 360, device: "celular" });
    expect(parseScreen("desktop-topo.png")).toBeNull();
  });

  it("dispositivo, resolução e página, com as imagens na ordem dos números", () => {
    const arvore = organizeScreens(ARQUIVOS);
    expect(arvore.multiPage).toBe(true);
    expect(arvore.others).toEqual(["desktop-topo.png"]);
    expect(arvore.devices.map((d) => [d.label, d.count, d.widths.map((w) => w.width)])).toEqual([
      ["Computador", 6, [1280, 1440]],
      ["Tablet", 2, [768]],
      ["Celular", 5, [360, 390]],
    ]);
    const celular = arvore.devices[2].widths[1];
    expect(celular.pages.map((p) => [p.label, p.files.map((f) => f.file)])).toEqual([
      ["Início", ["celular-1.png", "celular-2.png", "celular-10.png"]],
      ["Quem somos", ["quem-somos-celular-1.png"]],
    ]);
    expect(arvore.devices[0].widths[0].pages.map((p) => p.id)).toEqual(["inicio", "quem-somos", "servicos"]);
    expect(arvore.devices[0].widths[0].pages[2].files.map((f) => f.order)).toEqual([1, 2]);
  });

  it("cada dispositivo abre na resolução de sempre do motor", () => {
    const [computador, tablet, celular] = organizeScreens(ARQUIVOS).devices;
    expect([defaultWidth(computador).width, defaultWidth(tablet).width, defaultWidth(celular).width]).toEqual([1280, 768, 390]);
    const soLargas = organizeScreens(["1920px-1.png", "1440px-1.png"]).devices[0];
    expect(defaultWidth(soLargas).width).toBe(1440);
  });

  it("a proporção da imagem é a da janela da captura", () => {
    expect(screenAspect("computador", 1280)).toBeCloseTo(1280 / 1600);
    expect(screenAspect("computador", 1920)).toBeCloseTo(1280 / (1600 * (1280 / 1920)));
    expect(screenAspect("tablet", 768)).toBeCloseTo(1536 / 800);
    expect(screenAspect("celular", 390)).toBeCloseTo(1170 / 800);
  });

  it("o Resumo mostra o Início: duas do computador e uma do celular", () => {
    expect(previewScreens(ARQUIVOS)).toEqual(["desktop-1.png", "desktop-2.png", "celular-1.png"]);
    expect(previewScreens(["celular-1.png", "celular-2.png"])).toEqual(["celular-1.png", "celular-2.png"]);
    expect(previewScreens(["desktop-topo.png"])).toEqual(["desktop-topo.png"]);
    expect(pageLabel("politica_de-privacidade")).toBe("Politica de privacidade");
  });
});
