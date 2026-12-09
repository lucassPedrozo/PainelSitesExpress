import { describe, expect, it } from "vitest";
import type { Project, SiteCopy } from "@/lib/api";
import { nextStep } from "./next-step";
import { copyNotices, formatFidelity, parseSiteUrl, projectNameFromUrl } from "./site-copy";

const copia = (report: SiteCopy["report"]): SiteCopy => ({
  origin: "url",
  url: "https://cliente.com.br/",
  signature: false,
  state: "done",
  startedAt: "2026-11-02T10:00:00.000Z",
  finishedAt: "2026-11-02T10:03:00.000Z",
  error: null,
  report,
});

const medida = {
  fidelidade: 1,
  identica: true,
  telas: [],
  paginasComparadas: 1,
  paginasNoTotal: 1,
  dependencias: [],
  faltando: [],
  errosNovos: [],
  previa: { igual: 1, ok: true },
};

describe("o endereço digitado", () => {
  it("aceita com e sem protocolo", () => {
    expect(parseSiteUrl("cliente.com.br")?.href).toBe("https://cliente.com.br/");
    expect(parseSiteUrl(" http://cliente.com.br/a ")?.href).toBe("http://cliente.com.br/a");
  });

  it("recusa o que não é site", () => {
    expect(parseSiteUrl("")).toBeNull();
    expect(parseSiteUrl("não é endereço")).toBeNull();
    expect(parseSiteUrl("ftp://cliente.com.br")).toBeNull();
    expect(parseSiteUrl("servidor")).toBeNull();
  });

  it("o nome do projeto sai do domínio, sem www", () => {
    expect(projectNameFromUrl("https://www.cliente.com.br/pagina")).toBe("cliente.com.br");
    expect(projectNameFromUrl("não é endereço")).toBe("");
  });
});

describe("a fidelidade em texto", () => {
  it("arredonda para baixo: 100% só quando é 100%", () => {
    expect(formatFidelity(1)).toBe("100%");
    expect(formatFidelity(0.999996)).toBe("99,99%");
    expect(formatFidelity(0.9)).toBe("90%");
  });
});

describe("os avisos do resultado", () => {
  it("o formulário que parou de funcionar vem primeiro, no número certo", () => {
    const um = copyNotices(
      copia({
        capture: { arquivos: 3, bytes: 10, formularios: [{ pagina: "/", nome: "Contato", tipo: "envio" }], scriptsDeFora: ["chat.example"] },
        comparison: medida,
      }),
    );
    expect(um[0].title).toBe("1 formulário aparece igual, mas não vai funcionar");
    expect(um[0].detail).toMatch(/^Ele enviava/);
    expect(um[0].items).toEqual(["/ · Contato (envia dados)"]);
    expect(um[1].title).toBe("Serviços de terceiros mantidos");

    const dois = copyNotices(
      copia({
        capture: {
          arquivos: 3,
          bytes: 10,
          formularios: [
            { pagina: "/", nome: null, tipo: "envio" },
            { pagina: "/a/", nome: null, tipo: "busca" },
          ],
        },
        comparison: medida,
      }),
    );
    expect(dois[0].title).toBe("2 formulários aparecem iguais, mas não vão funcionar");
    expect(dois[0].detail).toMatch(/^Eles enviavam/);
  });

  it("aponta dependência do site antigo, prévia, páginas sem medida e limite", () => {
    const titulos = copyNotices(
      copia({
        capture: { arquivos: 3, bytes: 10, limitada: ["paginas"] },
        comparison: {
          ...medida,
          identica: false,
          dependencias: ["https://cliente.com.br/x.js"],
          faltando: ["/y.png"],
          errosNovos: ["erro"],
          previa: { igual: 0.4, ok: false },
          paginasComparadas: 10,
          paginasNoTotal: 40,
        },
      }),
    ).map((aviso) => aviso.title);
    expect(titulos).toEqual([
      "A cópia ainda pede arquivos ao site original",
      "A cópia pediu arquivos que não existem nela",
      "Scripts deram erro na cópia, e não no original",
      "A prévia pode não abrir igual",
      "10 páginas de 40 comparadas",
      "A cópia parou no limite do painel",
    ]);
  });

  it("cópia limpa não tem aviso", () => {
    expect(copyNotices(copia({ capture: { arquivos: 3, bytes: 10 }, comparison: medida }))).toEqual([]);
  });
});

describe("o próximo passo do projeto", () => {
  const projeto = (extra: Partial<Project>): Project =>
    ({
      id: "painel-1",
      source: "panel",
      purpose: "site",
      name: "cliente.com.br",
      alias: null,
      description: null,
      createdTime: "2026-11-02T10:00:00.000Z",
      modifiedTime: "2026-11-02T10:00:00.000Z",
      webViewLink: "",
      owner: null,
      fileCount: 0,
      folderCount: 0,
      totalSize: 0,
      kinds: {},
      lastActivity: "2026-11-02T10:00:00.000Z",
      tagIds: [],
      brief: null,
      generations: [],
      publication: null,
      domain: null,
      domainCollections: 0,
      duplicate: false,
      isNew: false,
      ...extra,
    }) as Project;
  const estado = (state: NonNullable<Project["copy"]>["state"]) => ({ state, origin: "url" as const, url: null, identical: null, fidelity: null, forms: 0 });

  it("rodando, é acompanhar; não oferece enviar uma pasta vazia", () => {
    expect(nextStep(projeto({ copy: estado("running") }))).toMatchObject({ kind: "copy", label: "Acompanhar" });
  });

  it("falhou ou parou sem site: é a cópia de novo", () => {
    expect(nextStep(projeto({ copy: estado("failed"), hasSite: false }))).toMatchObject({ kind: "copy", label: "Ver erro" });
    expect(nextStep(projeto({ copy: estado("interrupted"), hasSite: false }))).toMatchObject({ kind: "copy", label: "Copiar" });
  });

  it("pronta, ou com o site da cópia anterior, segue o caminho de todos", () => {
    expect(nextStep(projeto({ copy: estado("done"), hasSite: true, fileCount: 9 }))).toMatchObject({ kind: "push-site" });
    expect(nextStep(projeto({ copy: estado("failed"), hasSite: true, fileCount: 9 }))).toMatchObject({ kind: "push-site" });
  });
});
