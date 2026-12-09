import { describe, expect, it } from "vitest";
import type { ActiveExecution, FinishedExecution, Project } from "@/lib/api";
import {
  activeStep,
  executionName,
  executionTitle,
  isSlowGitHub,
  matchesFilter,
  projectIndex,
  projectOf,
  SLOW_GITHUB_MS,
  sortActive,
} from "./executions";

const projeto = (over: Record<string, unknown> = {}): Project =>
  ({
    id: "p1",
    name: "[04/09/2026] aurora.eng.br",
    alias: null,
    generations: [],
    publication: null,
    tagIds: [],
    ...over,
  }) as unknown as Project;

const ativa = (over: Partial<ActiveExecution> = {}): ActiveExecution => ({
  id: "x",
  kind: "publicacao",
  state: "running",
  projectId: null,
  repoFullName: null,
  target: null,
  startedAt: "2026-12-02T18:00:00Z",
  runUrl: null,
  event: null,
  progress: null,
  by: null,
  claude: null,
  current: null,
  ...over,
});

const terminada = (over: Partial<FinishedExecution> = {}): FinishedExecution => ({
  id: "y",
  kind: "publicacao",
  result: "success",
  projectId: null,
  repoFullName: null,
  target: null,
  startedAt: "2026-12-02T18:00:00Z",
  finishedAt: "2026-12-02T18:01:00Z",
  durationMs: 60_000,
  runUrl: null,
  event: null,
  sha: null,
  by: null,
  detail: null,
  claude: null,
  ...over,
});

describe("o passo de cada execução", () => {
  it("GitHub: espera, começa, anda pelos passos e confere a pasta", () => {
    expect(activeStep(ativa({ state: "waiting-github" }))).toBe("Esperando o GitHub iniciar…");
    expect(activeStep(ativa({ runUrl: "https://github.com/x/actions/runs/1" }))).toBe("Começando no GitHub…");
    expect(
      activeStep(ativa({ runUrl: "u", progress: { total: 12, done: 6, current: "Upload via FTP" } })),
    ).toBe("Passo 7 de 12 · Enviando os arquivos por FTP");
    expect(activeStep(ativa({ kind: "area", state: "confirming" }))).toMatch(/conferindo a versão na pasta/);
  });

  it("Claude: a etapa, a posição na fila e a interrompida", () => {
    const claude = { tipo: "cliente" as const, etapa: "geracao", position: null, chained: false };
    expect(activeStep(ativa({ kind: "claude", claude }))).toMatch(/^Rodando · /);
    expect(activeStep(ativa({ kind: "claude", state: "queued", claude: { ...claude, position: 2 } }))).toBe(
      "Na fila do Claude · 2º",
    );
    expect(activeStep(ativa({ kind: "claude", state: "interrupted", claude }))).toMatch(/^Interrompida/);
    expect(executionTitle(ativa({ kind: "claude", claude: { ...claude, tipo: "edicao" } }))).toBe(
      "Claude · Ajuste no repositório",
    );
  });

  it("o GitHub atrasado só conta depois de alguns minutos esperando", () => {
    const inicio = Date.parse("2026-12-02T18:00:00Z");
    const esperando = ativa({ state: "waiting-github" });
    expect(isSlowGitHub(esperando, inicio + SLOW_GITHUB_MS - 1)).toBe(false);
    expect(isSlowGitHub(esperando, inicio + SLOW_GITHUB_MS + 1)).toBe(true);
    expect(isSlowGitHub(ativa(), inicio + 60 * 60_000)).toBe(false);
  });
});

describe("a ordem e os recortes", () => {
  it("o que roda vem antes; na fila, pela posição", () => {
    const claude = (position: number) => ({ tipo: "ajuste" as const, etapa: null, position, chained: false });
    const lista = sortActive([
      ativa({ id: "fila-2", kind: "claude", state: "queued", claude: claude(2) }),
      ativa({ id: "espera", state: "waiting-github", startedAt: "2026-12-02T17:00:00Z" }),
      ativa({ id: "fila-1", kind: "claude", state: "queued", claude: claude(1) }),
      ativa({ id: "roda-nova", startedAt: "2026-12-02T18:10:00Z" }),
      ativa({ id: "roda-velha", startedAt: "2026-12-02T18:00:00Z" }),
    ]);
    expect(lista.map((item) => item.id)).toEqual(["roda-velha", "roda-nova", "espera", "fila-1", "fila-2"]);
  });

  it("os recortes do histórico", () => {
    const area = terminada({ kind: "area", result: "not-started" });
    const claude = terminada({ kind: "claude", result: "cancelled" });
    expect(matchesFilter(area, "github")).toBe(true);
    expect(matchesFilter(area, "problems")).toBe(true);
    expect(matchesFilter(claude, "github")).toBe(false);
    expect(matchesFilter(claude, "problems")).toBe(false);
    expect(matchesFilter(claude, "claude")).toBe(true);
  });
});

describe("o projeto de cada execução", () => {
  it("pelo id, pelo repositório da publicação ou pelo do site", () => {
    const comPublicacao = projeto({
      id: "a",
      publication: { repoFullName: "Org/Aurora-Eng-Br", domain: "aurora.eng.br" },
    });
    const comArea = projeto({
      id: "b",
      name: "[01/12/2026] solar.exemplo.com.br",
      generations: [{ id: "s", repoFullName: null, devArea: { repoFullName: "org/casa-sol" } }],
    });
    const indice = projectIndex([comPublicacao, comArea]);

    expect(projectOf(indice, { projectId: "b", repoFullName: null })?.id).toBe("b");
    expect(projectOf(indice, { projectId: null, repoFullName: "org/aurora-eng-br" })?.id).toBe("a");
    expect(projectOf(indice, { projectId: null, repoFullName: "org/casa-sol" })?.id).toBe("b");
    expect(projectOf(indice, { projectId: "sumiu", repoFullName: "org/outro" })).toBeNull();
  });

  it("sem o projeto, o nome é o endereço ou o repositório", () => {
    expect(executionName(projeto(), { kind: "publicacao", target: null, repoFullName: null })).toBe("aurora.eng.br");
    expect(
      executionName(null, { kind: "area", target: "https://aprovacao.exemplo.com.br/aurora/", repoFullName: "org/a" }),
    ).toBe("aprovacao.exemplo.com.br/aurora");
    expect(executionName(null, { kind: "claude", target: "aurora-x1", repoFullName: null })).toBe("aurora-x1");
    expect(executionName(null, { kind: "publicacao", target: null, repoFullName: "org/casa-sol" })).toBe("casa-sol");
  });
});
