import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, beforeEach, describe, it } from "node:test";

/*
 * Como em store.test.js: uma pasta de dados temporária para o arquivo
 * inteiro, e o estado em memória esquecido a cada teste — a primeira leitura
 * volta ao disco, como num reinício.
 */
const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "painel-aberturas-"));
process.env.PANEL_DATA_DIR = dataDir;

const { resetStoreForTests } = await import("./db.js");
const { isNewProject, listProjectOpens, markProjectOpened } = await import("./project-opens.js");

const dataFile = path.join(dataDir, "painel.json");
const readDisk = async () => JSON.parse(await fs.readFile(dataFile, "utf8"));

describe("quem já abriu cada projeto", () => {
  beforeEach(async () => {
    await fs.rm(dataFile, { force: true });
    resetStoreForTests();
  });
  after(() => fs.rm(dataDir, { recursive: true, force: true }));

  it("banco de antes desta versão: o corte nasce na leitura e fica gravado", async () => {
    await fs.writeFile(dataFile, JSON.stringify({ tags: [], finishedTagId: null, stageTagsRetired: true }));
    const antes = Date.now();
    const { since } = await listProjectOpens();
    assert.ok(Date.parse(since) >= antes - 1000);
    assert.equal((await readDisk()).opened.since, since);

    // O corte não anda num reinício.
    resetStoreForTests();
    assert.equal((await listProjectOpens()).since, since);
  });

  it("novo só o que chegou depois do corte e ninguém abriu", () => {
    const opens = { since: "2026-10-20T00:00:00.000Z", projects: { aberto: { at: "2026-10-22T00:00:00.000Z", by: "Ana" } } };
    assert.equal(isNewProject("antigo", "2026-10-19T23:59:00.000Z", opens), false);
    assert.equal(isNewProject("chegou", "2026-10-21T10:00:00.000Z", opens), true);
    assert.equal(isNewProject("aberto", "2026-10-21T10:00:00.000Z", opens), false);
    assert.equal(isNewProject("sem-data", null, opens), false);
  });

  it("a primeira abertura fica; as seguintes não mudam nada", async () => {
    const primeira = await markProjectOpened("pasta-1", { by: "Ana", now: new Date("2026-10-26T10:00:00.000Z") });
    const segunda = await markProjectOpened("pasta-1", { by: "Bia", now: new Date("2026-10-26T11:00:00.000Z") });
    assert.deepEqual(primeira, { at: "2026-10-26T10:00:00.000Z", by: "Ana" });
    assert.deepEqual(segunda, primeira);
    assert.deepEqual((await readDisk()).opened.projects["pasta-1"], primeira);
  });
});
