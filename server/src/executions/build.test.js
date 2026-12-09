import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { activeExecutions, executionHistory } from "./build.js";

const repo = "org/aurora-eng-br";

describe("execuções em andamento", () => {
  it("publicação pedida sem execução visível espera o GitHub; com execução, roda", () => {
    const ativas = activeExecutions({
      publications: [
        { repoFullName: repo, domain: "aurora.eng.br", lastRun: { at: "2026-12-02T18:19:50Z", status: "pending", runUrl: null } },
        {
          repoFullName: "org/casa-sol-com-br",
          domain: "solar.exemplo.com.br",
          lastRun: {
            at: "2026-12-02T18:20:00Z",
            status: "pending",
            runUrl: "https://github.com/org/casa-sol-com-br/actions/runs/5",
            progress: { total: 9, done: 3, current: "Upload via FTP" },
          },
        },
        { repoFullName: "org/no-ar", domain: "noar.com.br", lastRun: { at: "2026-12-01T10:00:00Z", status: "success", runUrl: "x" } },
      ],
      generations: {},
    });
    assert.deepEqual(
      ativas.map((item) => [item.kind, item.state, item.target]),
      [
        ["publicacao", "waiting-github", "aurora.eng.br"],
        ["publicacao", "running", "solar.exemplo.com.br"],
      ],
    );
    assert.equal(ativas[1].progress?.done, 3);
  });

  it("área de aprovação e Lovable valem pelo site mais recente do projeto", () => {
    const ativas = activeExecutions({
      publications: [],
      generations: {
        p1: [
          { id: "velho", devArea: { state: "publishing", lastRun: { at: "2026-11-01T10:00:00Z", status: "pending", runUrl: null } } },
          {
            id: "novo",
            createdAt: "2026-12-02T17:00:00Z",
            agentState: "running",
            agentActivity: { startedAt: "2026-12-02T17:01:00Z", current: "Escrevendo src/App.tsx" },
            devArea: {
              state: "publishing",
              repoFullName: repo,
              url: "https://aprovacao.exemplo.com.br/aurora/",
              lastRun: { at: "2026-12-02T18:00:00Z", status: "success", runUrl: "https://github.com/x/actions/runs/1", sha: "abc" },
            },
          },
        ],
        p2: [{ id: "s", devArea: { state: "live", lastRun: { status: "success" } } }],
      },
    });
    assert.deepEqual(
      ativas.map((item) => [item.id, item.state]),
      [
        ["area:p1:novo", "confirming"],
        ["lovable:p1:novo", "running"],
      ],
    );
    assert.equal(ativas[1].current, "Escrevendo src/App.tsx");
  });

  it("a fila do Claude: rodando, esperando com a posição e interrompida", () => {
    const item = (id, extra = {}) => ({
      id,
      tipo: "ajuste",
      criadoEm: "2026-12-02T18:00:00Z",
      inicio: null,
      projectId: `p-${id}`,
      por: "Ana",
      etapa: null,
      encadeado: false,
      ...extra,
    });
    const ativas = activeExecutions({
      publications: [],
      generations: {},
      claudeQueue: {
        runningAll: [item("a", { tipo: "cliente", inicio: "2026-12-02T18:05:00Z", etapa: "geracao" })],
        waiting: [item("b"), item("c", { encadeado: true })],
        interrupted: [item("d")],
      },
    });
    assert.deepEqual(
      ativas.map((execucao) => [execucao.id, execucao.state, execucao.claude?.position, execucao.startedAt]),
      [
        ["claude:a", "running", null, "2026-12-02T18:05:00Z"],
        ["claude:b", "queued", 1, "2026-12-02T18:00:00Z"],
        ["claude:c", "queued", 2, "2026-12-02T18:00:00Z"],
        ["claude:d", "interrupted", null, "2026-12-02T18:00:00Z"],
      ],
    );
    assert.equal(ativas[2].claude?.chained, true);
  });

  it("um servidor de antes dos ajustes em paralelo só tem `running`", () => {
    const ativas = activeExecutions({
      publications: [],
      generations: {},
      claudeQueue: { running: { id: "a", tipo: "site", criadoEm: "2026-12-02T18:00:00Z" }, waiting: [], interrupted: [] },
    });
    assert.deepEqual(
      ativas.map((execucao) => execucao.id),
      ["claude:a"],
    );
  });
});

describe("histórico de execuções", () => {
  const github = (id, startedAt, finishedAt, status = "success", extra = {}) => ({
    id: `area:${id}`,
    kind: /** @type {const} */ ("area"),
    repoFullName: repo,
    projectId: "p1",
    siteId: "s1",
    target: "https://aprovacao.exemplo.com.br/aurora/",
    status,
    startedAt,
    finishedAt,
    runUrl: `https://github.com/${repo}/actions/runs/${id}`,
    event: "push",
    sha: "abc",
    detail: null,
    ...extra,
  });

  it("junta GitHub e Claude, da que terminou por último para trás, com a duração", () => {
    const historico = executionHistory({
      runHistory: [
        github(1, "2026-12-02T18:00:00Z", "2026-12-02T18:01:30Z"),
        github(2, "2026-12-02T18:10:00Z", null, "unknown", { runUrl: null, id: "area:espera" }),
      ],
      claudeRuns: [
        { id: "r1", data: "2026-12-02T17:00:00Z", duracao_ms: 1_800_000, status: "sucesso", tipo: "cliente", projectId: "p1", por: "Ana", mensagem: "ok" },
        { id: "r2", data: "2026-12-02T18:20:00Z", status: "rodando", tipo: "ajuste" },
        { id: "r3", data: "2026-12-02T18:05:00Z", duracao_ms: 60_000, status: "falha", tipo: "ajuste", projectId: "p2", mensagem: "  O build\nquebrou.  " },
      ],
    });
    assert.deepEqual(
      historico.map((item) => [item.id, item.result, item.durationMs]),
      [
        ["area:espera", "not-started", null],
        ["claude:r3", "failure", 60_000],
        ["area:1", "success", 90_000],
        ["claude:r1", "success", 1_800_000],
      ],
    );
    assert.equal(historico[1].detail, "O build quebrou.");
    assert.equal(historico[3].detail, null);
    assert.equal(historico[3].finishedAt, "2026-12-02T17:30:00.000Z");
  });

  it("respeita o limite", () => {
    const runHistory = Array.from({ length: 10 }, (_, n) =>
      github(n, new Date(Date.parse("2026-12-01T00:00:00Z") + n * 60_000).toISOString(), null),
    );
    assert.equal(executionHistory({ runHistory, claudeRuns: [], limit: 3 }).length, 3);
  });
});
