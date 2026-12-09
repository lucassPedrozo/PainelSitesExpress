import { describe, expect, it } from "vitest";
import type { Project, SiteExtraction, SiteExtractionReport } from "@/lib/api";
import { nextStep } from "./next-step";
import { extractionNotices, extractionSummary } from "./site-extraction";

const relatorio = (extra: Partial<SiteExtractionReport> = {}): SiteExtractionReport => ({
  titulo: "Exemplo",
  paginas: [
    { titulo: "Início", endereco: "https://cliente.com.br/", arquivo: "paginas/01-inicio.md" },
    { titulo: "Sobre", endereco: "https://cliente.com.br/sobre/", arquivo: "paginas/02-sobre.md" },
  ],
  imagens: 1,
  documentos: 0,
  bytes: 1000,
  limitada: [],
  paginasDeFora: 0,
  naoAbriram: [],
  imagensNaoBaixadas: [],
  imagensPequenas: 0,
  documentosNaoBaixados: [],
  logo: null,
  contatos: { telefones: 0, whatsapp: 0, emails: 0, redes: 0 },
  amostras: [],
  ...extra,
});

const extracao = (report: SiteExtractionReport | null): SiteExtraction => ({
  url: "https://cliente.com.br/",
  state: "done",
  startedAt: "2026-11-11T10:00:00.000Z",
  finishedAt: "2026-11-11T10:03:00.000Z",
  error: null,
  report,
});

describe("o resultado da extração", () => {
  it("resume em uma linha, sem documentos quando não há", () => {
    expect(extractionSummary(extracao(relatorio()))).toBe("2 páginas · 1 imagem");
    expect(extractionSummary(extracao(relatorio({ imagens: 84, documentos: 2 })))).toBe("2 páginas · 84 imagens · 2 documentos");
  });

  it("avisa o que ficou de fora, começando pelo limite", () => {
    const avisos = extractionNotices(
      extracao(
        relatorio({
          limitada: ["paginas"],
          paginasDeFora: 12,
          naoAbriram: [{ endereco: "https://cliente.com.br/quebrada/", status: 500 }],
          imagensNaoBaixadas: ["https://cliente.com.br/a.jpg"],
        }),
      ),
    );
    expect(avisos.map((aviso) => aviso.title)).toEqual([
      "A extração parou no limite do painel",
      "Páginas que não abriram",
      "1 imagem não pôde ser baixada",
    ]);
    expect(avisos[0].detail).toContain("12 páginas ficaram de fora");
    expect(avisos[1].items).toEqual(["https://cliente.com.br/quebrada/ (HTTP 500)"]);
  });

  it("sem relatório, não há o que avisar", () => {
    expect(extractionNotices(extracao(null))).toEqual([]);
  });
});

describe("o próximo passo de um projeto com extração", () => {
  const projeto = (extra: Partial<Project>) =>
    ({
      id: "painel-1",
      source: "panel",
      purpose: "site",
      name: "cliente.com.br",
      alias: null,
      description: null,
      createdTime: "2026-11-11T10:00:00.000Z",
      modifiedTime: "2026-11-11T10:00:00.000Z",
      webViewLink: "",
      owner: null,
      fileCount: 0,
      folderCount: 0,
      totalSize: 0,
      kinds: {},
      lastActivity: "2026-11-11T10:00:00.000Z",
      tagIds: [],
      brief: null,
      generations: [],
      publication: null,
      domain: null,
      domainCollections: 0,
      duplicate: false,
      isNew: false,
      hasSite: false,
      ...extra,
    }) as Project;
  const estado = (state: NonNullable<Project["extraction"]>["state"]) => ({ state, url: "https://cliente.com.br/", pages: null, images: null });

  it("rodando, é acompanhar", () => {
    expect(nextStep(projeto({ extraction: estado("running") }))).toMatchObject({ kind: "extract", label: "Acompanhar" });
  });

  it("falhou ou parou sem deixar arquivo: é a extração de novo", () => {
    expect(nextStep(projeto({ extraction: estado("failed") }))).toMatchObject({ kind: "extract", label: "Ver erro" });
    expect(nextStep(projeto({ extraction: estado("interrupted") }))).toMatchObject({ kind: "extract", label: "Extrair" });
  });

  it("pronta, o passo é gerar com o Claude", () => {
    expect(nextStep(projeto({ extraction: estado("done"), fileCount: 30 }))).toMatchObject({ kind: "generate-claude" });
  });
});
