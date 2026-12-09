import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { MAX_RUN_HISTORY, noteFinishedRun } from "./run-history.js";

const repo = "org/aurora-eng-br";
const ondeDaPublicacao = { kind: /** @type {const} */ ("publicacao"), repoFullName: repo, target: "aurora.eng.br" };
const execucao = (id, at, status = "success", extra = {}) => ({
  at,
  status,
  runUrl: `https://github.com/${repo}/actions/runs/${id}`,
  event: "push",
  sha: "abc1234",
  finishedAt: new Date(Date.parse(at) + 90_000).toISOString(),
  ...extra,
});

describe("histórico das execuções do GitHub", () => {
  it("em andamento não entra; concluída entra uma vez só", () => {
    /** @type {{ runHistory?: any[] }} */
    const data = {};
    noteFinishedRun(data, ondeDaPublicacao, { ...execucao(7, "2026-12-02T18:16:56Z"), status: "pending", finishedAt: null });
    assert.equal(data.runHistory?.length ?? 0, 0);

    noteFinishedRun(data, ondeDaPublicacao, execucao(7, "2026-12-02T18:16:56Z"));
    noteFinishedRun(data, ondeDaPublicacao, execucao(7, "2026-12-02T18:16:56Z"));
    assert.equal(data.runHistory?.length, 1);
    assert.deepEqual(
      { id: data.runHistory?.[0].id, status: data.runHistory?.[0].status, target: data.runHistory?.[0].target },
      { id: "publicacao:7", status: "success", target: "aurora.eng.br" },
    );
  });

  it("a execução que o GitHub mostrou atrasada apaga a espera dada como perdida", () => {
    /** @type {{ runHistory?: any[] }} */
    const data = {};
    const espera = { at: "2026-12-02T18:16:55Z", status: "unknown", runUrl: null };
    noteFinishedRun(data, ondeDaPublicacao, espera);
    assert.equal(data.runHistory?.[0].id, `publicacao:${repo}:2026-12-02T18:16:55Z`);

    // Outro repositório e outro tipo não mexem nela.
    noteFinishedRun(data, { kind: "area", repoFullName: repo }, execucao(8, "2026-12-02T18:23:40Z"));
    assert.equal(data.runHistory?.length, 2);

    noteFinishedRun(data, ondeDaPublicacao, execucao(9, "2026-12-02T18:23:40Z"));
    assert.deepEqual(
      data.runHistory?.map((item) => item.id),
      ["area:8", "publicacao:9"],
    );
  });

  it("uma execução de horas depois não apaga a espera perdida", () => {
    /** @type {{ runHistory?: any[] }} */
    const data = {};
    noteFinishedRun(data, ondeDaPublicacao, { at: "2026-12-02T10:00:00Z", status: "unknown", runUrl: null });
    noteFinishedRun(data, ondeDaPublicacao, execucao(9, "2026-12-02T14:00:00Z"));
    assert.equal(data.runHistory?.length, 2);
  });

  it("guarda só as mais recentes", () => {
    /** @type {{ runHistory?: any[] }} */
    const data = {};
    const inicio = Date.parse("2026-01-01T00:00:00Z");
    for (let n = 0; n < MAX_RUN_HISTORY + 5; n += 1) {
      noteFinishedRun(data, ondeDaPublicacao, execucao(n, new Date(inicio + n * 60_000).toISOString()));
    }
    assert.equal(data.runHistory?.length, MAX_RUN_HISTORY);
    assert.ok(!data.runHistory?.some((item) => item.id === "publicacao:0"));
    assert.ok(data.runHistory?.some((item) => item.id === `publicacao:${MAX_RUN_HISTORY + 4}`));
  });
});
