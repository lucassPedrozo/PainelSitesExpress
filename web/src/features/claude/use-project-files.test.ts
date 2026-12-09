import { describe, expect, it } from "vitest";
import type { ProjectFileForAdjustments } from "@/lib/api";
import { groupProjectFiles, projectFilesSentence, sortUpload } from "./use-project-files";

const item = (path: string, size = 10) => ({ path, file: new File([new Uint8Array(size)], path.split("/").pop()!) });

const file = (original: string, extra: Partial<ProjectFileForAdjustments> = {}): ProjectFileForAdjustments => ({
  path: original.toLowerCase(),
  original,
  size: 100,
  type: "png",
  addedAt: "2026-10-29T10:00:00.000Z",
  converted: false,
  isNew: false,
  ...extra,
});

describe("os arquivos do projeto na tela", () => {
  it("de uma pasta vai o que o Claude usa; arquivo do sistema some sem aviso, o resto é avisado", () => {
    const { accepted, otherTypes, tooBig } = sortUpload([
      item("Fotos/fachada.JPEG"),
      item("Fotos/.DS_Store"),
      item("Fotos/Thumbs.db"),
      item("__MACOSX/Fotos/._fachada.jpeg"),
      item("Textos/serviços.docx"),
      item("Fotos/IMG_0001.HEIC"),
      item("material.zip"),
      item("Vídeo/abertura.mp4", 60 * 1024 * 1024),
    ]);
    expect(accepted.map((entry) => entry.path)).toEqual(["Fotos/fachada.JPEG", "Textos/serviços.docx"]);
    expect(otherTypes).toEqual([".heic", ".zip"]);
    expect(tooBig).toEqual(["Vídeo/abertura.mp4"]);
  });

  it("agrupa pela pasta com que veio, com a raiz primeiro, e um Word conta uma vez", () => {
    const groups = groupProjectFiles([
      file("Fotos novas/b.png", { isNew: true }),
      file("logo.svg", { type: "svg" }),
      file("Fotos novas/a.png"),
      file("Textos/Serviços.docx", { path: "textos/servicos.docx.txt", type: "txt", converted: true, size: 40 }),
      file("Textos/Serviços.docx", { path: "textos/servicos-docx-imagens/image1.png", converted: true, size: 60, isNew: true }),
      file("Fotos novas/Sub/c.png"),
    ]);
    expect(groups.map((group) => group.folder)).toEqual(["", "Fotos novas", "Fotos novas/Sub", "Textos"]);
    expect(groups[1].rows.map((row) => row.name)).toEqual(["a.png", "b.png"]);
    expect(groups[1].newCount).toBe(1);
    expect(groups[3].rows).toEqual([
      expect.objectContaining({ name: "Serviços.docx", size: 100, parts: 2, converted: true, isNew: true, type: "txt" }),
    ]);
  });

  it("a confirmação do ajuste diz quantos vão e quantos são novos", () => {
    expect(projectFilesSentence(undefined)).toBe("");
    expect(projectFilesSentence([])).toBe("");
    expect(projectFilesSentence([file("a.png"), file("b.png", { isNew: true })])).toBe(
      " Junto vai a lista dos arquivos do projeto (2 arquivos, 1 novo).",
    );
  });
});
