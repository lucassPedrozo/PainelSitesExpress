import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, beforeEach, describe, it } from "node:test";

/**
 * O store guarda estado no módulo e lê a pasta de dados da configuração, que é
 * resolvida uma vez. Por isso: uma pasta temporária para o arquivo inteiro,
 * limpa entre os testes, e o estado em memória esquecido no começo de cada
 * teste — como num reinício, a primeira leitura volta ao disco. Os módulos
 * são importados depois de definir a pasta, para a configuração enxergá-la.
 */
const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "painel-store-"));
process.env.PANEL_DATA_DIR = dataDir;

const { resetStoreForTests } = await import("./db.js");
const modules = await Promise.all(
  ["tags", "project-names", "generations", "publications", "access-users", "claude"].map(
    (name) => import(`./${name}.js`),
  ),
);
const store = Object.assign({}, ...modules);
const freshStore = async () => {
  resetStoreForTests();
  return store;
};

const dataFile = path.join(dataDir, "painel.json");
const readDisk = async () => JSON.parse(await fs.readFile(dataFile, "utf8"));

const silenced = async (fn) => {
  const { log, error } = console;
  console.log = () => {};
  console.error = () => {};
  try {
    return await fn();
  } finally {
    console.log = log;
    console.error = error;
  }
};

describe("store", () => {
  beforeEach(async () => {
    await fs.rm(dataDir, { recursive: true, force: true });
    await fs.mkdir(dataDir, { recursive: true });
  });

  after(() => fs.rm(dataDir, { recursive: true, force: true }));

  it("primeira execução cria as tags de exceção uma vez só, mesmo com leituras simultâneas", () =>
    silenced(async () => {
      const store = await freshStore();

      // Antes, cada leitura concorrente criava o seu conjunto de ids.
      const [a, b] = await Promise.all([store.listTags(), store.listTags()]);
      assert.deepEqual(
        a.map((tag) => tag.id),
        b.map((tag) => tag.id),
      );

      const disk = await readDisk();
      assert.deepEqual(
        disk.tags.map((tag) => tag.id),
        a.map((tag) => tag.id),
      );
      assert.deepEqual(
        disk.tags.map((tag) => tag.name),
        ["Material incompleto", "Aguardando cliente", "Finalizado"],
      );
      assert.ok(disk.finishedTagId);
      assert.equal(disk.stageTagsRetired, true);
    }));

  it("aposenta as tags de etapa uma vez, tirando-as dos projetos", () =>
    silenced(async () => {
      await fs.writeFile(
        dataFile,
        JSON.stringify({
          tags: [
            { id: "t1", name: "A avaliar", color: "amber" },
            { id: "t2", name: "Material incompleto", color: "red" },
            { id: "t3", name: "entregue", color: "violet" },
            { id: "t4", name: "Finalizado", color: "slate" },
          ],
          projectTags: { a: ["t1"], b: ["t1", "t2"], c: ["t3", "t4"] },
          defaultTagId: "t1",
          finishedTagId: "t4",
        }),
      );

      const store = await freshStore();
      const nomes = (await store.listTags()).map((tag) => tag.name);
      assert.deepEqual(nomes, ["Material incompleto", "Finalizado", "Aguardando cliente"]);

      const disk = await readDisk();
      assert.deepEqual(disk.projectTags, { b: ["t2"], c: ["t4"] });
      assert.equal(disk.defaultTagId, undefined);
      assert.equal(disk.stageTagsRetired, true);

      // Depois disso, uma "A avaliar" criada à mão é decisão de alguém.
      await store.createTag({ name: "A avaliar", color: "amber" });
      const denovo = await freshStore();
      assert.ok((await denovo.listTags()).some((tag) => tag.name === "A avaliar"));
    }));

  it("renomeia o tags.json antigo para painel.json sem perder dados", () =>
    silenced(async () => {
      const legado = {
        tags: [{ id: "t1", name: "Cliente VIP", color: "amber" }],
        projectTags: { "pasta-1": ["t1"] },
        finishedTagId: null,
        names: { "pasta-1": "Cliente Um" },
      };
      await fs.writeFile(path.join(dataDir, "tags.json"), JSON.stringify(legado));

      const store = await freshStore();
      assert.equal((await store.listProjectNames())["pasta-1"], "Cliente Um");

      await assert.rejects(fs.access(path.join(dataDir, "tags.json")));
      assert.deepEqual((await readDisk()).projectTags, { "pasta-1": ["t1"] });
    }));

  it("arquivo corrompido sobe a partir da cópia mais recente que abre", () =>
    silenced(async () => {
      await fs.writeFile(dataFile, "{ corrompido");
      const backups = path.join(dataDir, "backups");
      await fs.mkdir(backups);
      await fs.writeFile(
        path.join(backups, "tags-2026-09-10.json"),
        JSON.stringify({ tags: [], names: { p: "antigo" }, defaultTagId: null, finishedTagId: null }),
      );
      await fs.writeFile(
        path.join(backups, "painel-2026-09-12.json"),
        JSON.stringify({ tags: [], names: { p: "recente" }, defaultTagId: null, finishedTagId: null }),
      );
      await fs.writeFile(path.join(backups, "painel-2026-09-13.json"), "também ilegível");

      const store = await freshStore();
      assert.equal((await store.listProjectNames()).p, "recente");
    }));

  it("recusa tag inexistente e esquece projeto sem tag", () =>
    silenced(async () => {
      const store = await freshStore();
      const [tag] = await store.listTags();

      await assert.rejects(store.setProjectTags("pasta-1", ["nao-existe"]), (err) => err.status === 400);

      assert.deepEqual(await store.setProjectTags("pasta-1", [tag.id, tag.id]), [tag.id]);
      assert.deepEqual(await store.setProjectTags("pasta-1", []), []);
      assert.deepEqual(await store.listProjectTags(), {});
    }));

  it("só registra entrega de link que abre", () =>
    silenced(async () => {
      const store = await freshStore();
      await store.recordGeneration("pasta-1", { id: "lov-1", url: "https://lovable.dev/projects/1" });

      await store.setGenerationPreviewState("pasta-1", "lov-1", { state: "alive", detail: "ok" });
      const entregue = await store.setGenerationDelivered("pasta-1", "lov-1", { delivered: true, by: "Ana" });
      assert.equal(entregue.deliveredBy, "Ana");

      await store.setGenerationPreviewState("pasta-1", "lov-1", { state: "dead", detail: "excluído" });
      await assert.rejects(
        store.setGenerationDelivered("pasta-1", "lov-1", { delivered: true, by: "Ana" }),
        (err) => err.status === 409,
      );
    }));

  it("guarda quem gerou o site e quando o agente terminou", () =>
    silenced(async () => {
      const store = await freshStore();
      const gerada = await store.recordGeneration("pasta-1", { id: "lov-1", createdBy: "Ana" });
      assert.equal(gerada.createdBy, "Ana");
      assert.equal(gerada.agentDoneAt, null);

      const pronta = await store.setGenerationAgent("pasta-1", "lov-1", { agentState: "done" });
      assert.ok(pronta.agentDoneAt);

      // Conferir de novo um site já pronto não empurra a data da conclusão.
      const data = await readDisk();
      data.generations["pasta-1"][0].agentDoneAt = "2026-09-01T10:00:00.000Z";
      await fs.writeFile(dataFile, JSON.stringify(data));
      const relida = await (await freshStore()).setGenerationAgent("pasta-1", "lov-1", {
        agentState: "done",
      });
      assert.equal(relida.agentDoneAt, "2026-09-01T10:00:00.000Z");

      // Geração de antes do registro: sem responsável, e a tela diz isso.
      const antiga = await store.recordGeneration("pasta-1", { id: "lov-2" });
      assert.equal(antiga.createdBy, null);
    }));

  it("o link do cliente passa a ser a pasta da área depois de conferida", () =>
    silenced(async () => {
      const store = await freshStore();
      await store.recordGeneration("pasta-1", { id: "lov-1" });
      await store.setGenerationPreview("pasta-1", "lov-1", {
        sharePreviewUrl: "https://lovable.dev/preview/abcdefgh",
        shortUrl: "https://curto.com/ze",
      });

      const publicando = await store.setGenerationDevArea("pasta-1", "lov-1", {
        state: "publishing",
        url: "https://area.dev/zezinho/",
      });
      // Enquanto a pasta não foi conferida, o link antigo continua valendo.
      assert.equal(publicando.clientUrl, "https://curto.com/ze");

      const noAr = await store.setGenerationDevArea(
        "pasta-1",
        "lov-1",
        { state: "live", publishedSha: "abc" },
        { state: "alive", detail: null },
      );
      assert.equal(noAr.clientUrl, "https://area.dev/zezinho/");
      assert.equal(noAr.devArea.url, "https://area.dev/zezinho/");
      assert.equal(noAr.previewState, "alive");

      const [lida] = (await store.listGenerations())["pasta-1"];
      assert.equal(lida.clientUrl, "https://area.dev/zezinho/");
      const entregue = await store.setGenerationDelivered("pasta-1", "lov-1", { delivered: true, by: "Ana" });
      assert.equal(entregue.clientUrl, "https://area.dev/zezinho/");
    }));

  it("chave de acesso: mostrada uma vez, guardada só em hash, revogável", () =>
    silenced(async () => {
      const store = await freshStore();
      const { user, key } = await store.createAccessUser("Ana", ["organizar"]);

      assert.deepEqual(user.permissions, ["organizar"]);
      assert.equal((await store.findAccessUserByKey(key))?.id, user.id);
      assert.equal(await store.findAccessUserByKey(`${key}x`), null);

      const disk = await fs.readFile(dataFile, "utf8");
      assert.ok(!disk.includes(key), "a chave foi gravada em claro");

      await assert.rejects(store.createAccessUser(" ana ", []), (err) => err.status === 409);
      await assert.rejects(store.setAccessUserPermissions(user.id, ["voar"]), (err) => err.status === 400);

      await store.revokeAccessUser(user.id);
      assert.equal(await store.findAccessUserByKey(key), null);
    }));

  it("histórico de publicação guarda os últimos 20 disparos", () =>
    silenced(async () => {
      const store = await freshStore();
      await store.recordPublicationConfig("org/site", { domain: "site.com.br", branch: "main", by: "Ana" });

      for (let n = 0; n < 25; n += 1) {
        await store.recordDeploy("org/site", { by: "Ana", dryRun: false, branch: "main" });
      }
      const real = (await store.listPublications())[0];
      assert.equal(real.deploys.length, 20);
      assert.equal(real.domain, "site.com.br");
    }));

  it("disparo real marca 'publicando'; o resultado vem das execuções", () =>
    silenced(async () => {
      const store = await freshStore();
      await store.recordPublicationConfig("org/site", { domain: "site.com.br", branch: "main", by: "Ana" });

      const { deploy } = await store.recordDeploy("org/site", { by: "Ana", dryRun: false, branch: "main" });
      let pub = (await store.listPublications())[0];
      assert.equal(pub.lastDeployAt, undefined);
      assert.deepEqual(store.lastAttemptOf(pub), { at: deploy.at, status: "pending", runUrl: null, progress: null });

      await store.setPublicationRuns("org/site", {
        lastRun: { at: "2026-09-23T12:00:05Z", status: "success", runUrl: "https://gh/run/1", event: "workflow_dispatch" },
        lastSuccessAt: "2026-09-23T12:00:05Z",
      });
      pub = (await store.listPublications())[0];
      assert.equal(pub.lastDeployAt, "2026-09-23T12:00:05Z");

      // Nenhum sucesso na janela lida não apaga o que se sabia.
      await store.setPublicationRuns("org/site", {
        lastRun: { at: "2026-09-23T13:00:00Z", status: "failure", runUrl: "https://gh/run/2", event: "push" },
        lastSuccessAt: null,
      });
      pub = (await store.listPublications())[0];
      assert.equal(pub.lastDeployAt, "2026-09-23T12:00:05Z");
      assert.equal(store.lastAttemptOf(pub)?.status, "failure");

      // Publicar de novo move o último sucesso; o primeiro fica onde estava.
      await store.setPublicationRuns("org/site", {
        lastRun: { at: "2026-09-25T09:00:00Z", status: "success", runUrl: "https://gh/run/3", event: "push" },
        lastSuccessAt: "2026-09-25T09:00:00Z",
      });
      pub = (await store.listPublications())[0];
      assert.equal(pub.lastDeployAt, "2026-09-25T09:00:00Z");
      assert.equal(pub.firstDeployAt, "2026-09-23T12:00:05Z");
      await store.setPublicationRuns("org/site", {
        lastRun: { at: "2026-09-25T10:00:00Z", status: "failure", runUrl: "https://gh/run/4", event: "push" },
        lastSuccessAt: null,
      });

      // Simulação não mexe no estado da publicação.
      await store.recordDeploy("org/site", { by: "Ana", dryRun: true, branch: "main" });
      pub = (await store.listPublications())[0];
      assert.equal(store.lastAttemptOf(pub)?.status, "failure");
    }));

  it("trocar o projeto do Lovable mantém o link do cliente e a pasta, e zera o resto", () =>
    silenced(async () => {
      const store = await freshStore();
      await store.recordGeneration("pasta-1", { id: "lov-velho" });
      await store.setGenerationPreview("pasta-1", "lov-velho", {
        sharePreviewUrl: "https://lovable.dev/preview/velho",
        shortLinkId: 7,
        shortSlug: "aurora-eng-br",
        shortUrl: "https://formularios.joinvix.com.br/aurora-eng-br",
      });
      await store.setGenerationDevArea("pasta-1", "lov-velho", {
        slug: "aurora-eng-br",
        url: "https://area/aurora-eng-br/",
        repoFullName: "org/velho",
        branch: "main",
        state: "live",
        publishedSha: "abc",
      });

      const { generation, previousRepo, previousBranch } = await store.changeGenerationProject(
        "pasta-1",
        "lov-velho",
        { id: "lov-novo", url: "https://lovable.dev/projects/lov-novo", lovableName: "Aurora Novo" },
      );
      assert.equal(generation.id, "lov-novo");
      assert.equal(generation.lovableName, "Aurora Novo");
      assert.equal(generation.sharePreviewUrl, null);
      assert.equal(generation.repoFullName, null);
      // O cliente continua com o mesmo endereço.
      assert.equal(generation.shortUrl, "https://formularios.joinvix.com.br/aurora-eng-br");
      assert.equal(generation.clientUrl, "https://formularios.joinvix.com.br/aurora-eng-br");
      // A pasta fica; o repositório antigo sai.
      assert.deepEqual(generation.devArea, { slug: "aurora-eng-br", url: "https://area/aurora-eng-br/", state: "retired" });
      assert.equal(previousRepo, "org/velho");
      assert.equal(previousBranch, "main");

      const lista = (await store.listGenerations())["pasta-1"];
      assert.equal(lista.length, 1);
      await assert.rejects(
        store.changeGenerationProject("pasta-1", "lov-inexistente", { id: "x", url: "u", lovableName: null }),
        /não encontrada/,
      );
    }));

  it("vincular um site antigo guarda a data de criação no Lovable, e não a do vínculo", () =>
    silenced(async () => {
      const store = await freshStore();
      const antigo = await store.linkGeneration("pasta-1", {
        id: "lov-antigo",
        url: "https://lovable.dev/projects/lov-antigo",
        createdAt: "2026-08-24T18:33:48.780Z",
        by: "Claude",
      });
      assert.equal(antigo.createdAt, "2026-08-24T18:33:48.780Z");
      assert.ok(antigo.linkedAt > antigo.createdAt);
      assert.equal(antigo.linkedBy, "Claude");

      // Sem a data do Lovable (ou com uma no futuro), vale a hora do vínculo.
      const semData = await store.linkGeneration("pasta-2", { id: "lov-x" });
      assert.equal(semData.createdAt, semData.linkedAt);
      const futuro = await store.linkGeneration("pasta-3", { id: "lov-y", createdAt: "2999-01-01T00:00:00.000Z" });
      assert.equal(futuro.createdAt, futuro.linkedAt);
    }));

  it("o consumo de cada execução terminada fica no projeto, uma vez só, e sobrevive à saída da execução", () =>
    silenced(async () => {
      const store = await freshStore();
      const base = { projectId: "p1", tipo: "ajuste", data: "2026-10-20T12:00:00.000Z", por: "Ana", modelo: "claude-opus-5-5" };
      await store.recordClaudeRun({ ...base, id: "r1", status: "rodando" });
      assert.deepEqual(await store.listClaudeUsage("p1"), [], "rodando ainda não consumiu");

      const tokens = { entrada: 10, saida: 200, cache_leitura: 3000, cache_escrita: 400 };
      const fim = { ...base, id: "r1", status: "sucesso", total_cost_usd: 1.25, tokens, duracao_ms: 60_000, turnos: 8 };
      await store.recordClaudeRun(fim);
      // Regravada (o executor grava mais de uma vez no fim): não conta em dobro.
      await store.recordClaudeRun(fim);
      assert.deepEqual(await store.listClaudeUsage("p1"), [
        {
          runId: "r1",
          at: "2026-10-20T12:00:00.000Z",
          type: "ajuste",
          status: "sucesso",
          by: "Ana",
          costUsd: 1.25,
          sessionCostUsd: 1.25,
          sessionId: null,
          resumed: null,
          tokens: { input: 10, output: 200, cacheRead: 3000, cacheWrite: 400 },
          durationMs: 60_000,
          turns: 8,
          model: "claude-opus-5-5",
        },
      ]);

      // Execução sem projeto não entra; a de outro projeto fica no dele.
      await store.recordClaudeRun({ id: "teste", tipo: "teste", status: "sucesso", total_cost_usd: 0.01 });
      await store.recordClaudeRun({ ...base, id: "r2", projectId: "p2", status: "falha", total_cost_usd: null });
      assert.equal((await store.listClaudeUsage("p1")).length, 1);
      assert.deepEqual(
        (await store.listClaudeUsage("p2")).map((item) => [item.runId, item.costUsd, item.tokens]),
        [["r2", null, null]],
      );

      // Trezentas execuções depois, a primeira saiu do registro, mas o consumo dela fica.
      for (let i = 0; i < 300; i += 1) {
        await store.recordClaudeRun({ id: `x${i}`, projectId: "p3", tipo: "refinar", status: "sucesso" });
      }
      assert.equal((await store.listClaudeRuns({ projectId: "p1" })).length, 0);
      assert.equal((await store.listClaudeUsage("p1"))[0].costUsd, 1.25);

      resetStoreForTests();
      assert.equal((await store.listClaudeUsage("p1"))[0].runId, "r1", "gravado em disco");
    }));

  it("as execuções de antes do registro de consumo entram uma vez, com os tokens do stream", () =>
    silenced(async () => {
      await fs.writeFile(
        dataFile,
        JSON.stringify({
          claude: {
            projects: {},
            queue: [],
            runs: [
              { id: "b", projectId: "p1", tipo: "refinar", data: "2026-10-09T10:00:00.000Z", status: "sucesso", total_cost_usd: 2, log: "b.jsonl" },
              { id: "a", projectId: "p1", tipo: "cliente", data: "2026-10-08T10:00:00.000Z", status: "interrompida", log: "a.jsonl" },
              { id: "c", projectId: "p1", tipo: "ajuste", data: "2026-10-10T10:00:00.000Z", status: "rodando" },
            ],
          },
        }),
      );
      const store = await freshStore();
      const lidos = [];
      const doStream = (run) => {
        lidos.push(run.id);
        return run.id === "b" ? { entrada: 1, saida: 2, cache_leitura: 3, cache_escrita: 4 } : null;
      };
      assert.equal(await store.backfillClaudeUsage(doStream), 2);
      // Na ordem do tempo, e sem a que ainda roda.
      assert.deepEqual(
        (await store.listClaudeUsage("p1")).map((item) => [item.runId, item.costUsd, item.tokens]),
        [
          ["a", null, null],
          ["b", 2, { input: 1, output: 2, cacheRead: 3, cacheWrite: 4 }],
        ],
      );
      // Os tokens recuperados ficam também na execução: o stream não é lido de novo.
      assert.deepEqual(
        (await readDisk()).claude.runs.find((run) => run.id === "b").tokens,
        { entrada: 1, saida: 2, cache_leitura: 3, cache_escrita: 4 },
      );

      assert.equal(await store.backfillClaudeUsage(doStream), 0);
      assert.deepEqual(lidos, ["b", "a"]);
    }));

  it("o custo de quem retomou a sessão é o que ela somou, não o acumulado que o Claude Code informa", () =>
    silenced(async () => {
      const store = await freshStore();
      const rodar = (id, hora, tipo, session_id, total_cost_usd, retomou) =>
        store.recordClaudeRun({
          id,
          projectId: "p1",
          tipo,
          data: `2026-10-20T${hora}:00:00.000Z`,
          status: total_cost_usd === null ? "interrompida" : "sucesso",
          session_id,
          total_cost_usd,
          ...(retomou ? { retomou } : {}),
        });
      await rodar("gerar", "10", "cliente", "site", 10, null);
      await rodar("criticar", "11", "criticar", "critica", 2, null);
      await rodar("refinar", "12", "refinar", "site", 14, "site");
      // Parou antes do resultado: o que ela gastou entra no acumulado da seguinte.
      await rodar("caiu", "13", "ajuste", "site", null, "site");
      await rodar("ajuste", "14", "ajuste", "site", 15.5, "site");
      // A sessão começou fora do painel: sem o anterior, vale o informado.
      await rodar("de-fora", "15", "ajuste", "antiga", 3, "antiga");
      // Informado menor que o anterior: o Claude Code não restaurou o acumulado.
      await rodar("sem-acumulado", "16", "ajuste", "site", 0.8, "site");
      assert.deepEqual(
        (await store.listClaudeUsage("p1")).map((item) => [item.runId, item.costUsd]),
        [
          ["gerar", 10],
          ["criticar", 2],
          ["refinar", 4],
          ["caiu", null],
          ["ajuste", 1.5],
          ["de-fora", 3],
          ["sem-acumulado", 0.8],
        ],
      );
      // A lista de execuções mostra o mesmo custo.
      assert.equal((await store.claudeRunCosts("p1")).get("ajuste"), 1.5);
    }));

  it("o consumo gravado com o acumulado é recalculado uma vez na subida, com a sessão do registro da execução", () =>
    silenced(async () => {
      const entrada = (runId, hora, costUsd) => ({
        runId,
        at: `2026-10-20T${hora}:00:00.000Z`,
        type: "ajuste",
        status: "sucesso",
        by: null,
        costUsd,
        tokens: null,
        durationMs: null,
        turns: null,
        model: null,
      });
      await fs.writeFile(
        dataFile,
        JSON.stringify({
          claude: {
            projects: {},
            queue: [],
            runs: [
              { id: "gerar", projectId: "p1", tipo: "cliente", status: "sucesso", session_id: "site", total_cost_usd: 10 },
              { id: "a1", projectId: "p1", tipo: "ajuste", status: "sucesso", session_id: "site", retomou: "site", total_cost_usd: 13 },
              { id: "a2", projectId: "p1", tipo: "ajuste", status: "sucesso", session_id: "site", retomou: "site", total_cost_usd: 17 },
            ],
            usage: { p1: [entrada("a2", "12", 17), entrada("gerar", "10", 10), entrada("a1", "11", 13), entrada("solta", "13", 1)] },
          },
        }),
      );
      const store = await freshStore();
      assert.equal(await store.backfillClaudeUsage(() => null), 0);
      const lista = await store.listClaudeUsage("p1");
      assert.deepEqual(
        lista.map((item) => [item.runId, item.costUsd, item.sessionCostUsd]),
        [
          ["gerar", 10, 10],
          ["a1", 3, 13],
          ["a2", 4, 17],
          // Sem o registro da execução, não há sessão: fica como estava.
          ["solta", 1, 1],
        ],
      );
      assert.deepEqual((await readDisk()).claude.usage.p1, lista, "gravado em disco");

      // Na subida seguinte, nada muda.
      resetStoreForTests();
      await store.backfillClaudeUsage(() => null);
      assert.deepEqual(await store.listClaudeUsage("p1"), lista);
    }));
});
