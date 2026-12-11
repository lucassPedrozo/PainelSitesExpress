import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

/**
 * A sincronização dos projetos entre PCs: a regra de decisão, as seções do
 * projeto e, de ponta a ponta, dois "PCs" (dois processos, cada um com a sua
 * pasta de dados) trocando projetos por um repositório local no lugar do
 * GitHub. Nada sai da máquina.
 */

const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "painel-sync-unit-"));
process.env.PANEL_DATA_DIR = dataDir;
process.env.PANEL_ACCESS_TOKEN = "";

const { decidir, hashDe, jsonEstavel } = await import("./decisao.js");
const { aplicarSecao, montarSecoes } = await import("./secoes.js");
const { caminhoDoRepositorio, caminhoParaORepositorio, shaDoArquivo } = await import("./arquivos.js");
const { blobShaOf } = await import("../deploy/github/git-data.js");

describe("a regra de decisão", () => {
  it("o que só mudou aqui sobe; o que só mudou lá desce; nos dois, vale o repositório", () => {
    assert.equal(decidir("a", "a", "a", "a"), "igual");
    assert.equal(decidir("b", "a", "a", "a"), "enviar");
    assert.equal(decidir("a", "b", "a", "a"), "receber");
    assert.equal(decidir("b", "c", "a", "a"), "conflito");
  });

  it("criar, editar e excluir são a mesma coisa: mudar para ou de nada", () => {
    // Novo aqui, o repositório não tem.
    assert.equal(decidir("a", null, null, null), "enviar");
    // Novo lá.
    assert.equal(decidir(null, "a", null, null), "receber");
    // Excluído aqui (a base tinha), igual lá: a exclusão sobe.
    assert.equal(decidir(null, "a", "a", "a"), "enviar");
    // Excluído lá: a exclusão desce.
    assert.equal(decidir("a", null, "a", "a"), "receber");
    // Excluído lá, editado aqui: conflito (a edição é guardada).
    assert.equal(decidir("b", null, "a", "a"), "conflito");
    // Nunca sincronizado e diferente nos dois lados.
    assert.equal(decidir("a", "b", null, null), "conflito");
  });

  it("uma forma que muda na ida e volta não vira conflito", () => {
    // Aplicado aqui, o conteúdo volta escrito de outro jeito (h2); nada mudou desde então.
    assert.equal(decidir("h2", "h1", "h2", "h1"), "igual");
  });

  it("o hash não depende da ordem das chaves", () => {
    assert.equal(hashDe({ a: 1, b: { c: 2, d: 3 } }), hashDe({ b: { d: 3, c: 2 }, a: 1 }));
    assert.notEqual(hashDe({ a: 1 }), hashDe({ a: 2 }));
    assert.equal(hashDe(null), null);
    assert.equal(jsonEstavel({ b: 1, a: 2 }), '{"a":2,"b":1}');
  });
});

describe("os arquivos", () => {
  it("nomes que o Git trataria como dele vão com @ e voltam iguais", () => {
    for (const caminho of ["a/.gitignore", ".git/config", "x/.GitAttributes", "@raro/.git", "normal/arquivo.txt", ".env"]) {
      assert.equal(caminhoDoRepositorio(caminhoParaORepositorio(caminho)), caminho);
    }
    assert.equal(caminhoParaORepositorio("a/.gitignore"), "a/@.gitignore");
    assert.equal(caminhoParaORepositorio("normal/arquivo.txt"), "normal/arquivo.txt");
  });

  it("o hash do arquivo é o do blob do Git", async () => {
    const arquivo = path.join(dataDir, "amostra.bin");
    const bytes = Buffer.from("conteúdo de teste\n".repeat(5000));
    await fs.writeFile(arquivo, bytes);
    assert.equal(await shaDoArquivo(arquivo, bytes.length), blobShaOf(bytes));
  });
});

describe("as seções do projeto", () => {
  const estado = () => ({
    localProjects: [],
    tags: [{ id: "t1", name: "Aguardando cliente", color: "amber" }],
    projectTags: {},
    names: {},
    details: {},
    generations: {},
    opened: { since: "2026-01-01T00:00:00Z", projects: {} },
    claude: { projects: {}, queue: [], runs: [], usage: {} },
  });
  const id = "painel-0123456789abcdef";
  const registro = { id, name: "site.com.br", kind: "site", createdAt: "2026-12-01T10:00:00.000Z", createdBy: "Lucas" };

  it("o que se monta de um estado, aplicado em outro, volta idêntico", () => {
    const origem = estado();
    origem.localProjects.push({ ...registro, copy: { status: "running" } });
    origem.names[id] = "Cliente Novo";
    origem.details[id] = { domain: "site.com.br" };
    origem.projectTags[id] = ["t1"];
    origem.generations[id] = [{ id: "ext-1", engine: "claude", previewState: "alive", previewCheckedAt: "2026-12-11T00:00:00Z", repoFullName: "org/site" }];

    const secoes = montarSecoes(origem, id);
    // O andamento da cópia e a conferência de prévia são da máquina: não viajam.
    assert.equal("copy" in secoes.projeto, false);
    assert.equal("previewState" in secoes.geracoes[0], false);

    const destino = estado();
    destino.tags = []; // a etiqueta nasce no outro PC
    for (const [nome, valor] of Object.entries(secoes)) aplicarSecao(destino, id, /** @type {any} */ (nome), valor);

    assert.equal(destino.tags.length, 1);
    assert.equal(destino.tags[0].name, "Aguardando cliente");
    assert.deepEqual(
      Object.fromEntries(Object.entries(montarSecoes(destino, id)).map(([n, v]) => [n, hashDe(v)])),
      Object.fromEntries(Object.entries(secoes).map(([n, v]) => [n, hashDe(v)])),
    );
  });

  it("aplicar mantém o que é da máquina: cópia em andamento e a conferência de prévia", () => {
    const local = estado();
    local.localProjects.push({ ...registro, copy: { status: "running" } });
    local.generations[id] = [{ id: "ext-1", previewState: "alive", repoFullName: "org/a" }];

    aplicarSecao(local, id, "projeto", { ...registro, name: "outro.com.br" });
    aplicarSecao(local, id, "geracoes", [{ id: "ext-1", repoFullName: "org/b" }]);

    assert.equal(local.localProjects[0].name, "outro.com.br");
    assert.deepEqual(local.localProjects[0].copy, { status: "running" });
    assert.equal(local.generations[id][0].repoFullName, "org/b");
    assert.equal(local.generations[id][0].previewState, "alive");
  });

  it("projeto nulo leva tudo o que era dele", () => {
    const local = estado();
    local.localProjects.push({ ...registro });
    local.names[id] = "x";
    local.details[id] = { note: "y" };
    local.projectTags[id] = ["t1"];
    local.generations[id] = [{ id: "ext-1" }];
    aplicarSecao(local, id, "projeto", null);
    assert.equal(local.localProjects.length, 0);
    assert.deepEqual([local.names[id], local.details[id], local.projectTags[id], local.generations[id]], [undefined, undefined, undefined, undefined]);
  });

  it("recusa registro do repositório que não é do projeto", () => {
    const local = estado();
    assert.throws(() => aplicarSecao(local, id, "projeto", { ...registro, id: "painel-ffffffffffffffff" }), /inválido/);
    assert.throws(() => aplicarSecao(local, "../fora", "projeto", { ...registro, id: "../fora" }), /inválido/);
    assert.throws(() => aplicarSecao(local, id, "projeto", { ...registro, name: "   " }), /inválido/);
  });
});

describe("dois PCs por um repositório", () => {
  const aqui = path.dirname(fileURLToPath(import.meta.url));
  let raiz;
  let bare;
  const pcs = {};

  /** Roda operações num PC e devolve a saída de cada uma. */
  const rodar = (pc, ...ops) => {
    let texto;
    try {
      texto = execFileSync(process.execPath, [path.join(aqui, "pc-de-teste.mjs"), JSON.stringify(ops)], {
        env: { ...process.env, PANEL_DATA_DIR: pcs[pc], SYNC_BARE: bare, PANEL_ACCESS_TOKEN: "" },
        encoding: "utf8",
        timeout: 120_000,
      });
    } catch (erro) {
      // Uma operação que falha sai com código 1 e conta o motivo numa linha JSON.
      if (!String(erro.stdout ?? "").includes('{"erro"')) throw new Error(`PC ${pc} falhou: ${erro.stdout ?? ""}${erro.stderr ?? ""}`);
      texto = erro.stdout;
    }
    return texto.trim().split("\n").filter((l) => l.startsWith("{")).map((l) => JSON.parse(l));
  };
  const dump = (pc) => rodar(pc, { op: "dump" })[0];
  const sync = (pc) => {
    const [r] = rodar(pc, { op: "sync" });
    assert.equal(r.ok, true, JSON.stringify(r));
    return r;
  };

  before(async () => {
    raiz = await fs.mkdtemp(path.join(os.tmpdir(), "painel-sync-pcs-"));
    bare = path.join(raiz, "dados.git");
    const inicio = path.join(raiz, "inicio");
    execFileSync("git", ["init", "--bare", "-b", "main", bare], { stdio: "ignore" });
    execFileSync("git", ["init", "-b", "main", inicio], { stdio: "ignore" });
    await fs.writeFile(path.join(inicio, "LEIAME.md"), "dados\n");
    const git = (...args) => execFileSync("git", ["-C", inicio, "-c", "user.name=t", "-c", "user.email=t@t", ...args], { stdio: "ignore" });
    git("add", "-A");
    git("commit", "-m", "início");
    git("push", bare, "main");
    for (const pc of ["A", "B"]) {
      pcs[pc] = path.join(raiz, `pc-${pc}`);
      await fs.mkdir(pcs[pc], { recursive: true });
    }
  });

  after(async () => {
    await fs.rm(raiz, { recursive: true, force: true });
    await fs.rm(dataDir, { recursive: true, force: true });
  });

  it("o projeto criado num PC aparece no outro, com arquivos, apelido e etiqueta", () => {
    const [{ id }] = rodar("A", { op: "criar", name: "aurora.eng.br" });
    rodar(
      "A",
      { op: "arquivo", id, path: "logo/logo.svg", texto: "<svg/>" },
      { op: "arquivo", id, path: "briefing.txt", texto: "texto do cliente" },
      { op: "arquivo", id, path: "site/.gitignore", texto: "node_modules\n" },
      { op: "apelido", id, nome: "Aurora" },
      { op: "tag", id, nome: "Aguardando cliente" },
    );
    const enviado = sync("A");
    assert.equal(enviado.projetosEnviados, 1);
    assert.equal(enviado.arquivosEnviados, 3);

    const recebido = sync("B");
    assert.equal(recebido.projetosRecebidos, 1);
    const b = dump("B").projetos;
    assert.equal(b.length, 1);
    assert.equal(b[0].id, id);
    assert.equal(b[0].name, "aurora.eng.br");
    assert.equal(b[0].apelido, "Aurora");
    assert.deepEqual(b[0].tags, ["Aguardando cliente"]);
    assert.deepEqual(b[0].arquivos, { "logo/logo.svg": "<svg/>", "briefing.txt": "texto do cliente", "site/.gitignore": "node_modules\n" });
  });

  it("repetir a sincronização sem mudar nada não faz nada", () => {
    for (const pc of ["A", "B", "A"]) {
      const r = sync(pc);
      assert.deepEqual(
        [r.projetosRecebidos, r.projetosEnviados, r.projetosExcluidos, r.arquivosRecebidos, r.arquivosEnviados, r.arquivosExcluidos, r.conflitos],
        [0, 0, 0, 0, 0, 0, 0],
        `PC ${pc}: ${JSON.stringify(r)}`,
      );
    }
  });

  it("mudanças em partes diferentes do mesmo projeto se juntam", () => {
    const [{ id }] = [{ id: dump("A").projetos[0].id }];
    rodar("A", { op: "arquivo", id, path: "novo-do-a.txt", texto: "A" }, { op: "apelido", id, nome: "Aurora 2" });
    rodar("B", { op: "arquivo", id, path: "novo-do-b.txt", texto: "B" }, { op: "tag", id, nome: "Finalizado", cor: "slate" });
    sync("A");
    sync("B");
    sync("A");
    for (const pc of ["A", "B"]) {
      const p = dump(pc).projetos[0];
      assert.equal(p.apelido, "Aurora 2", `PC ${pc}`);
      assert.deepEqual(p.tags, ["Finalizado"], `PC ${pc}`);
      assert.equal(p.arquivos["novo-do-a.txt"], "A", `PC ${pc}`);
      assert.equal(p.arquivos["novo-do-b.txt"], "B", `PC ${pc}`);
    }
    assert.deepEqual(dump("A").conflitos, []);
    assert.deepEqual(dump("B").conflitos, []);
  });

  it("arquivo apagado num PC some do outro", () => {
    const id = dump("A").projetos[0].id;
    rodar("A", { op: "apagar-arquivo", id, path: "briefing.txt" });
    sync("A");
    const r = sync("B");
    assert.equal(r.arquivosExcluidos, 1);
    assert.equal("briefing.txt" in dump("B").projetos[0].arquivos, false);
  });

  it("o mesmo campo mudado nos dois: vale o primeiro a sincronizar, e o outro é guardado", () => {
    const id = dump("A").projetos[0].id;
    rodar("A", { op: "apelido", id, nome: "do A" });
    rodar("B", { op: "apelido", id, nome: "do B" });
    sync("A");
    const r = sync("B");
    assert.equal(r.conflitos, 1);
    assert.equal(dump("B").projetos[0].apelido, "do A");
    assert.equal(dump("B").conflitos.length, 1);
    assert.match(dump("B").conflitos[0], /apelido\.json$/);
  });

  it("projeto excluído num PC some do outro, com os arquivos", async () => {
    const id = dump("A").projetos[0].id;
    rodar("A", { op: "excluir", id });
    sync("A");
    const r = sync("B");
    assert.equal(r.projetosExcluidos, 1);
    assert.deepEqual(dump("B").projetos, []);
    await assert.rejects(fs.stat(path.join(pcs.B, "projetos", id)), { code: "ENOENT" });
  });

  it("um projeto novo de cada lado, ao mesmo tempo, vive nos dois", () => {
    rodar("A", { op: "criar", name: "a.com.br" });
    rodar("B", { op: "criar", name: "b.com.br", kind: "files" });
    sync("A");
    sync("B");
    sync("A");
    const nomes = (pc) => dump(pc).projetos.map((p) => p.name).sort();
    assert.deepEqual(nomes("A"), ["a.com.br", "b.com.br"]);
    assert.deepEqual(nomes("B"), ["a.com.br", "b.com.br"]);
  });

  it("recusa apagar a maioria dos projetos daqui porque o repositório ficou vazio", async () => {
    const dados = dump("A");
    for (let i = 0; i < 4; i += 1) rodar("A", { op: "criar", name: `extra${i}.com.br` });
    sync("A");
    sync("B");
    // O repositório é esvaziado por engano (um force push de um repositório vazio).
    const vazio = path.join(raiz, "vazio");
    execFileSync("git", ["init", "-b", "main", vazio], { stdio: "ignore" });
    await fs.writeFile(path.join(vazio, "LEIAME.md"), "vazio\n");
    const g = (...args) => execFileSync("git", ["-C", vazio, "-c", "user.name=t", "-c", "user.email=t@t", ...args], { stdio: "ignore" });
    g("add", "-A");
    g("commit", "-m", "vazio");
    g("push", "--force", bare, "main");

    const antes = dump("B").projetos.length;
    assert.ok(antes >= 5, `${antes} projetos (e ${dados.projetos.length} antes)`);
    const [r] = rodar("B", { op: "sync" });
    assert.match(r.erro ?? "", /apagaria/);
    assert.equal(dump("B").projetos.length, antes);
  });
});

describe("a rota e a configuração", () => {
  let servidor;
  let base;

  before(async () => {
    const { createApp } = await import("../app.js");
    servidor = await new Promise((resolve) => {
      const ouvindo = createApp().listen(0, "127.0.0.1", () => resolve(ouvindo));
    });
    base = `http://127.0.0.1:${servidor.address().port}`;
  });

  after(() => {
    delete process.env.PANEL_SYNC_REPO;
    servidor.close();
  });

  it("desligada por padrão: sem PANEL_SYNC_REPO nada é enviado a lugar nenhum", async () => {
    delete process.env.PANEL_SYNC_REPO;
    const resposta = await fetch(`${base}/api/sync`);
    assert.equal(resposta.status, 200);
    const corpo = await resposta.json();
    assert.equal(corpo.ligada, false);
    assert.match(corpo.motivo, /PANEL_SYNC_REPO/);

    const sincronizar = await fetch(`${base}/api/sync`, { method: "POST" });
    assert.equal(sincronizar.status, 409);
  });

  it("recusa um nome de repositório que não é um nome", async () => {
    for (const nome of ["../fora", "com espaço", "a/b", ".."]) {
      process.env.PANEL_SYNC_REPO = nome;
      const corpo = await (await fetch(`${base}/api/sync`)).json();
      assert.equal(corpo.ligada, false, nome);
      assert.match(corpo.motivo, /nome de repositório válido/, nome);
    }
  });

  it("com o nome certo mas sem token do GitHub, continua desligada", async () => {
    process.env.PANEL_SYNC_REPO = "painel-dados";
    const corpo = await (await fetch(`${base}/api/sync`)).json();
    assert.equal(corpo.ligada, false);
    assert.match(corpo.motivo, /GITHUB_TOKEN/);
  });
});

describe("o repositório de dados no GitHub", () => {
  const anterior = { fetch: globalThis.fetch, env: { ...process.env } };

  /** Um GitHub de mentira: responde pelas rotas e anota o que foi pedido. */
  const githubDeMentira = (rotas) => {
    const pedidos = [];
    globalThis.fetch = async (url, init = {}) => {
      const chave = `${init.method ?? "GET"} ${new URL(String(url)).pathname}`;
      pedidos.push({ chave, corpo: init.body ? JSON.parse(String(init.body)) : null });
      const resposta = rotas[chave];
      if (!resposta) return new Response(JSON.stringify({ message: "Not Found" }), { status: 404 });
      return new Response(JSON.stringify(resposta.corpo), { status: resposta.status ?? 200 });
    };
    return pedidos;
  };

  const configurar = async () => {
    process.env.PANEL_SYNC_REPO = "painel-dados";
    process.env.GITHUB_ORG = "Sites-profissionais";
    process.env.GITHUB_TOKEN = "github_pat_de_teste";
    const { resetRuntimeConfig } = await import("../config.js");
    resetRuntimeConfig();
    return (await import("./index.js")).repositorioDeDados;
  };

  after(async () => {
    globalThis.fetch = anterior.fetch;
    for (const chave of ["PANEL_SYNC_REPO", "GITHUB_ORG", "GITHUB_TOKEN"]) {
      if (anterior.env[chave] === undefined) delete process.env[chave];
      else process.env[chave] = anterior.env[chave];
    }
    (await import("../config.js")).resetRuntimeConfig();
  });

  it("não envia material de cliente para um repositório público", async () => {
    const repo = await configurar();
    githubDeMentira({
      "GET /repos/Sites-profissionais/painel-dados": { corpo: { full_name: "Sites-profissionais/painel-dados", private: false, default_branch: "main" } },
    });
    await assert.rejects(repo.garantir({ criar: false }), /público/);
  });

  it("usa o repositório privado e a branch padrão dele", async () => {
    const repo = await configurar();
    githubDeMentira({
      "GET /repos/Sites-profissionais/painel-dados": { corpo: { full_name: "Sites-profissionais/painel-dados", private: true, default_branch: "principal" } },
    });
    assert.deepEqual(await repo.garantir({ criar: false }), { nome: "Sites-profissionais/painel-dados", branch: "principal" });
  });

  it("sem o repositório, só cria quando uma pessoa pede, e privado", async () => {
    const repo = await configurar();
    const pedidos = githubDeMentira({
      "POST /orgs/Sites-profissionais/repos": { status: 201, corpo: { full_name: "Sites-profissionais/painel-dados", private: true, default_branch: "main" } },
    });
    await assert.rejects(repo.garantir({ criar: false }), /ainda não existe/);
    assert.equal(pedidos.some((p) => p.chave.startsWith("POST")), false);

    const criado = await repo.garantir({ criar: true });
    assert.equal(criado.nome, "Sites-profissionais/painel-dados");
    const criacao = pedidos.find((p) => p.chave.startsWith("POST"));
    assert.equal(criacao.corpo.private, true);
    assert.equal(criacao.corpo.name, "painel-dados");
  });
});
