import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { listWorkflowRuns } from "./repositories.js";

const realFetch = globalThis.fetch;
const config = { token: "github_pat_teste", baseUrl: "https://api.github.test", userAgent: "teste" };

/** GitHub de mentira: devolve as execuções dadas e guarda os endereços pedidos. */
const fakeRuns = (runs) => {
  const urls = [];
  globalThis.fetch = async (url) => {
    urls.push(new URL(String(url)));
    return Response.json({ total_count: runs.length, workflow_runs: runs });
  };
  return urls;
};

const run = (id, head_branch) => ({ id, head_branch, created_at: `2026-12-02T12:0${id}:00Z` });

describe("listWorkflowRuns", () => {
  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  it("não manda a branch ao GitHub: filtra aqui, numa página maior", async () => {
    // A listagem com ?branch= sai de um índice que atrasa quando o GitHub
    // está sob carga; a sem filtro traz as execuções novas na hora.
    const urls = fakeRuns([run(5, "main"), run(4, "gerencie/previa-1"), run(3, "main"), run(2, "main")]);
    const runs = await listWorkflowRuns(config, {
      owner: "org",
      repo: "site",
      branch: "main",
      workflowFile: "Deploy-via-FTP.yml",
      perPage: 2,
    });

    assert.deepEqual(
      runs.map((item) => item.id),
      [5, 3],
    );
    assert.equal(urls.length, 1);
    assert.equal(urls[0].pathname, "/repos/org/site/actions/workflows/Deploy-via-FTP.yml/runs");
    assert.equal(urls[0].searchParams.get("branch"), null);
    assert.equal(urls[0].searchParams.get("per_page"), "30");
  });

  it("sem branch, devolve o que o GitHub listou", async () => {
    const urls = fakeRuns([run(5, "main"), run(4, "outra")]);
    const runs = await listWorkflowRuns(config, { owner: "org", repo: "site", perPage: 8 });
    assert.equal(runs.length, 2);
    assert.equal(urls[0].pathname, "/repos/org/site/actions/runs");
    assert.equal(urls[0].searchParams.get("per_page"), "8");
  });
});
