import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";

/**
 * A edição livre de ponta a ponta: um site "do Lovable" num repositório Git
 * (um repositório local faz o papel do GitHub), o claude falso no lugar do
 * executável e o serviço do motor de verdade — fila, memória dos ajustes,
 * clone, build, commit e envio.
 *
 * Nenhum teste chama o claude de verdade nem o GitHub.
 */

const raiz = fs.mkdtempSync(path.join(os.tmpdir(), "painel-edicao-"));
const dataDir = path.join(raiz, "dados");
process.env.PANEL_DATA_DIR = dataDir;
process.env.PREVIEW_WATCH_INTERVAL_MS = "0";

const { linkGeneration, setGenerationDevArea } = await import("../../../store/generations.js");
const memoria = await import("../../../store/repo-edits.js");
const { CLAUDE_FALSO, SEGREDOS_DO_PAINEL } = await import("../fixtures/apoio.mjs");
const { criarMotorFalso } = await import("../fixtures/motor-falso.mjs");
const { conferirSaida } = await import("../publish.js");
const { criarServicoClaude } = await import("../service.js");
const { caminhosDoMotor } = await import("../workspace.js");
const { criarGit } = await import("./git.js");
const { origemDoCommit, ultimaAlteracao } = await import("./origem.js");

const temGit = spawnSync("git", ["--version"], { encoding: "utf8" }).status === 0;

const REPO = "joinvix-sites/aurora-eng";
const PROJETO = "projeto-aurora";
const TOKEN = "github_pat_de_teste_0123456789abcdef";
const remoto = path.join(raiz, "github", "aurora.git");
const REPO_ESTATICO = "joinvix-sites/copia-fiel";
const PROJETO_ESTATICO = "projeto-copia-fiel";
const remotoEstatico = path.join(raiz, "github", "copia-fiel.git");
const chamadasEm = path.join(raiz, "chamadas.jsonl");
const engineDir = path.join(raiz, "pacote");
fs.mkdirSync(path.join(engineDir, "node_modules"), { recursive: true });

/** Um comando git num repositório, como alguém de fora (o Lovable, uma pessoa). */
function g(cwd, args, env = {}) {
  const r = spawnSync("git", args, { cwd, encoding: "utf8", env: { ...process.env, GIT_TERMINAL_PROMPT: "0", ...env } });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
  return r.stdout.trim();
}

const COMO_LOVABLE = {
  GIT_AUTHOR_NAME: "lovable-dev[bot]",
  GIT_AUTHOR_EMAIL: "123456+lovable-dev[bot]@users.noreply.github.com",
  GIT_COMMITTER_NAME: "gpt-engineer-app[bot]",
  GIT_COMMITTER_EMAIL: "159125892+gpt-engineer-app[bot]@users.noreply.github.com",
};
const COMO_PAINEL = { GIT_AUTHOR_NAME: "joinvix", GIT_AUTHOR_EMAIL: "joinvix@users.noreply.github.com", GIT_COMMITTER_NAME: "joinvix", GIT_COMMITTER_EMAIL: "joinvix@users.noreply.github.com" };

/** Uma cópia de trabalho do "GitHub", para o teste editar como o Lovable editaria. */
const lovable = path.join(raiz, "lovable");

/** O Lovable muda um arquivo e envia ao GitHub. */
function editarNoLovable(arquivo, transformar, mensagem) {
  g(lovable, ["pull", "--quiet", "origin", "main"]);
  const caminho = path.join(lovable, arquivo);
  fs.writeFileSync(caminho, transformar(fs.readFileSync(caminho, "utf8")));
  g(lovable, ["add", "-A"]);
  g(lovable, ["commit", "-q", "-m", mensagem], COMO_LOVABLE);
  g(lovable, ["push", "-q", "origin", "main"]);
}

const controle = { cenario: "edicao", sinal: "", pronto: "" };
const acompanhadas = [];

const servico = criarServicoClaude({
  dataDir,
  motor: criarMotorFalso({ trabalho: caminhosDoMotor({ dataDir, dirMotor: engineDir }).trabalho }).motor,
  lerConfig: () => ({
    enableGeneration: true,
    bin: CLAUDE_FALSO,
    model: "",
    effort: "",
    reviewRounds: null,
    parallelSites: null,
    parallelAdjustments: null,
    artDirection: "",
    motion: "",
    browserPath: "",
    humanApproval: null,
    engineDir,
  }),
  base: () => ({ ...process.env, ...SEGREDOS_DO_PAINEL, GITHUB_TOKEN: TOKEN }),
  ambienteExtra: () => ({
    CLAUDE_FALSO_CENARIO: controle.cenario,
    CLAUDE_FALSO_REGISTRO: chamadasEm,
    CLAUDE_FALSO_SINAL: controle.sinal,
    CLAUDE_FALSO_PRONTO: controle.pronto,
  }),
  github: {
    conta: () => ({ githubToken: TOKEN, organization: "joinvix-sites" }),
    config: () => ({}),
    getRepository: async () => ({ default_branch: "main", full_name: REPO }),
    createOrgRepository: async () => {
      throw new Error("não deveria criar repositório");
    },
    commitSite: async () => {
      throw new Error("a edição livre não usa a API de commits");
    },
  },
  areaDeAprovacao: { configurada: () => true, publicar: async () => ({}), acompanhar: (projectId, id) => acompanhadas.push([projectId, id]) },
  git: criarGit({ token: () => TOKEN, remoto: (repo) => (repo === REPO_ESTATICO ? remotoEstatico : remoto) }),
  log: () => undefined,
});

/** Espera o ajuste sair da fila e devolve o registro dele na memória. */
async function terminado(editId, projeto = PROJETO, prazoMs = 60_000) {
  const ate = Date.now() + prazoMs;
  while (Date.now() < ate) {
    const edit = await memoria.getRepoEdit(projeto, editId);
    if (edit && edit.status !== "queued" && edit.status !== "running") {
      // O fim da fila (a memória e a área de aprovação) acabou de gravar.
      await new Promise((ok) => setTimeout(ok, 50));
      return /** @type {NonNullable<typeof edit>} */ (await memoria.getRepoEdit(projeto, editId));
    }
    await new Promise((ok) => setTimeout(ok, 50));
  }
  throw new Error(`o ajuste ${editId} não terminou`);
}

const pedir = async (pedido, cenario = "edicao") => {
  controle.cenario = cenario;
  const { edit } = await servico.pedirEdicao(PROJETO, { pedido }, { quem: "Ana" });
  return terminado(edit.id);
};

const chamadas = () => fs.readFileSync(chamadasEm, "utf8").trim().split("\n").map((linha) => JSON.parse(linha));
const cabecaDoGithub = () => g(remoto, ["rev-parse", "main"]);
const arquivoNoGithub = (arquivo) => g(remoto, ["show", `main:${arquivo}`]);

before(async () => {
  if (!temGit) return;
  // O "GitHub": um repositório nu, com o site que o Lovable escreveu.
  fs.mkdirSync(path.dirname(remoto), { recursive: true });
  g(raiz, ["init", "-q", "--bare", "-b", "main", remoto]);
  g(raiz, ["clone", "-q", remoto, lovable]);
  g(lovable, ["checkout", "-q", "-b", "main"]);
  fs.mkdirSync(path.join(lovable, "src"), { recursive: true });
  fs.writeFileSync(
    path.join(lovable, "package.json"),
    `${JSON.stringify({ name: "aurora", private: true, scripts: { build: "node build.mjs" }, dependencies: { react: "^19.0.0" } }, null, 2)}\n`,
  );
  // O build do site de teste: falha se houver src/QUEBRA.
  fs.writeFileSync(
    path.join(lovable, "build.mjs"),
    'import { existsSync } from "node:fs";\nif (existsSync("src/QUEBRA")) { console.error("erro de build: src/QUEBRA"); process.exit(1); }\nconsole.log("build ok");\n',
  );
  fs.writeFileSync(path.join(lovable, "src", "App.tsx"), 'export default function App() {\n  return <h1>Bem-vindo</h1>;\n}\n');
  fs.writeFileSync(path.join(lovable, "src", "Footer.tsx"), "export const Footer = () => <footer>Aurora</footer>;\n");
  fs.writeFileSync(path.join(lovable, ".gitignore"), "node_modules\ndist\n");
  g(lovable, ["add", "-A"]);
  g(lovable, ["commit", "-q", "-m", "Use tech stack vite_react_shadcn_ts"], COMO_LOVABLE);
  g(lovable, ["push", "-q", "-u", "origin", "main"]);
  // Depois, o painel grava o workflow da área de aprovação: não é alteração do site.
  fs.mkdirSync(path.join(lovable, ".github", "workflows"), { recursive: true });
  fs.writeFileSync(path.join(lovable, ".github", "workflows", "Area.yml"), "name: area\n");
  g(lovable, ["add", "-A"]);
  g(lovable, ["commit", "-q", "-m", "Adicionar workflow da área de desenvolvimento"], COMO_PAINEL);
  g(lovable, ["push", "-q", "origin", "main"]);

  const site = await linkGeneration(PROJETO, { id: "3f1c2b9a-0000-4000-8000-0000000000aa", repoFullName: REPO, by: "Ana" });
  await setGenerationDevArea(PROJETO, site.id, { state: "live", repoFullName: REPO, slug: "aurora", url: "https://aprovacao.exemplo.com.br/aurora/" });
});

after(async () => {
  await servico.parar();
  fs.rmSync(raiz, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

describe("quem fez cada alteração", () => {
  const commit = (extra) => ({ sha: "a", authorName: "", authorEmail: "", committerName: "", committerEmail: "", at: "", subject: "", body: "", files: ["src/App.tsx"], ...extra });

  it("Lovable pelo robô dele, Claude pela marca do ajuste, painel quando só mexe em .github/", () => {
    assert.equal(origemDoCommit(commit({ authorName: "lovable-dev[bot]", committerName: "gpt-engineer-app[bot]" })), "lovable");
    assert.equal(origemDoCommit(commit({ authorName: "x", body: "texto\n\nAjuste-Painel: aj-1" })), "claude");
    assert.equal(origemDoCommit(commit({ authorName: "joinvix", files: [".github/workflows/Build.yml"] })), "panel");
    assert.equal(origemDoCommit(commit({ authorName: "Ana" })), "person");
  });

  it("a última alteração do site pula a configuração de publicação do painel", () => {
    const lista = [
      commit({ sha: "b", authorName: "joinvix", files: [".github/workflows/Area.yml"] }),
      commit({ sha: "a", authorName: "lovable-dev[bot]" }),
    ];
    assert.equal(ultimaAlteracao(lista)?.sha, "a");
  });
});

describe("a edição livre", { skip: !temGit }, () => {
  it("a aba sabe o repositório; a versão diz que a última alteração foi do Lovable", async () => {
    const aba = await servico.edicoes(PROJETO);
    assert.equal(aba.available, true);
    assert.equal(aba.repo, REPO);
    assert.deepEqual(aba.edits, []);

    const versao = await servico.versaoDaEdicao(PROJETO);
    assert.equal(versao.head.origin, "panel");
    assert.equal(versao.last.origin, "lovable");
    assert.equal(versao.last.author, "Lovable");
    assert.equal(versao.commits.length, 2);
  });

  it("o ajuste parte da última versão, vai ao GitHub com a marca do Claude e fica na memória", async () => {
    const antes = cabecaDoGithub();
    const edit = await pedir("Troque o título da página inicial");
    assert.equal(edit.status, "pushed", edit.error ?? "");
    assert.equal(edit.base?.origin, "lovable");
    assert.equal(edit.commit?.origin, "claude");
    assert.deepEqual(edit.commit?.files, ["src/App.tsx"]);
    assert.match(edit.summary ?? "", /Título da página inicial/);
    assert.equal(edit.by, "Ana");

    // No GitHub: um commit novo em cima do de antes (nada reescrito), com o autor e a marca do painel.
    assert.equal(g(remoto, ["rev-parse", "main~1"]), antes);
    assert.match(arquivoNoGithub("src/App.tsx"), /Bem-vindo à Aurora/);
    const mensagem = g(remoto, ["log", "-1", "--format=%an|%B", "main"]);
    assert.match(mensagem, /^Claude \(Painel Sites Express\)\|Ajuste pelo Claude: Troque o título/);
    assert.match(mensagem, new RegExp(`Ajuste-Painel: ${edit.id}`));
    assert.match(mensagem, /Pedido por Ana/);

    // A área de aprovação republica pelo push: o painel passa a acompanhar.
    assert.deepEqual(acompanhadas.at(-1), [PROJETO, "3f1c2b9a-0000-4000-8000-0000000000aa"]);

    // A versão agora diz que a última alteração foi do Claude.
    const versao = await servico.versaoDaEdicao(PROJETO);
    assert.equal(versao.last.origin, "claude");
    assert.equal(versao.last.editId, edit.id);
  });

  it("o claude roda no clone, com o contrato da edição e sem os segredos do painel", () => {
    const chamada = chamadas().at(-1);
    assert.match(chamada.cwd.replace(/\\/g, "/"), /edicao-joinvix-sites--aurora-eng$/);
    const negadas = chamada.args.slice(chamada.args.indexOf("--disallowedTools") + 1);
    for (const regra of ["Bash(git *)", "Edit(./package.json)", "Edit(./.github/**)", "Bash(npm install *)"]) {
      assert.ok(negadas.includes(regra), `falta negar ${regra}`);
    }
    assert.ok(chamada.args.includes("Edit(./**)"));
    for (const segredo of [...Object.keys(SEGREDOS_DO_PAINEL), "GITHUB_TOKEN"]) {
      assert.ok(!chamada.variaveis.includes(segredo), `${segredo} chegou ao claude`);
    }
    // O banco do painel e o resto da pasta de dados não são legíveis.
    const deny = chamada.configuracoes.permissions.deny.join("\n");
    assert.match(deny, /painel\.json|Read\(\/\/.*dados/);
    assert.match(chamada.runbook, /Ajuste de um site institucional/);
    // O token nunca fica gravado no clone.
    const config = fs.readFileSync(path.join(chamada.cwd, ".git", "config"), "utf8");
    assert.ok(!config.includes(TOKEN));
  });

  it("o pedido seguinte leva a memória dos ajustes anteriores", async () => {
    const edit = await pedir("Agora deixe o rodapé com o nome completo", "edicao-nada");
    assert.equal(edit.status, "unchanged");
    assert.equal(edit.commit, null);
    const entrada = chamadas().at(-1).entrada;
    assert.match(entrada, /Ajustes anteriores neste site/);
    assert.match(entrada, /Troque o título da página inicial/);
    assert.match(entrada, /feita por você \(Claude\)/);
  });

  it("o Lovable edita no meio do ajuste: as alterações se juntam, sem reescrever o histórico", async () => {
    controle.pronto = path.join(raiz, "pronto-1");
    controle.sinal = path.join(raiz, "sinal-1");
    controle.cenario = "edicao";
    // Volta o título, para o cenário ter o que trocar.
    editarNoLovable("src/App.tsx", (t) => t.replace("Bem-vindo à Aurora", "Bem-vindo"), "Volta o título");
    const { edit: pedido } = await servico.pedirEdicao(PROJETO, { pedido: "Troque o título de novo" }, { quem: "Ana" });
    for (let i = 0; i < 400 && !fs.existsSync(controle.pronto); i++) await new Promise((ok) => setTimeout(ok, 50));
    editarNoLovable("src/Footer.tsx", (t) => t.replace("Aurora", "Aurora Engenharia"), "Rodapé com o nome completo");
    const doLovable = cabecaDoGithub();
    fs.writeFileSync(controle.sinal, "ok");
    const edit = await terminado(pedido.id);
    controle.pronto = "";
    controle.sinal = "";

    assert.equal(edit.status, "pushed", edit.error ?? "");
    // O commit do Lovable continua no histórico, logo abaixo do ajuste.
    assert.equal(g(remoto, ["rev-parse", "main~1"]), doLovable);
    assert.match(arquivoNoGithub("src/Footer.tsx"), /Aurora Engenharia/);
    assert.match(arquivoNoGithub("src/App.tsx"), /Bem-vindo à Aurora/);
  });

  it("o Lovable mexe na mesma linha no meio do ajuste: conflito, e nada é enviado", async () => {
    editarNoLovable("src/App.tsx", (t) => t.replace("Bem-vindo à Aurora", "Bem-vindo"), "Volta o título");
    controle.pronto = path.join(raiz, "pronto-2");
    controle.sinal = path.join(raiz, "sinal-2");
    controle.cenario = "edicao";
    const { edit: pedido } = await servico.pedirEdicao(PROJETO, { pedido: "Troque o título" }, { quem: "Ana" });
    for (let i = 0; i < 400 && !fs.existsSync(controle.pronto); i++) await new Promise((ok) => setTimeout(ok, 50));
    editarNoLovable("src/App.tsx", (t) => t.replace("Bem-vindo", "Olá, seja bem-vindo"), "Novo título no Lovable");
    const doLovable = cabecaDoGithub();
    fs.writeFileSync(controle.sinal, "ok");
    const edit = await terminado(pedido.id);
    controle.pronto = "";
    controle.sinal = "";

    assert.equal(edit.status, "conflict");
    assert.match(edit.error ?? "", /mudou no GitHub/);
    assert.equal(cabecaDoGithub(), doLovable);
  });

  it("build quebrado ou pacote fora do package.json: falha, e nada é enviado", async () => {
    const antes = cabecaDoGithub();
    const quebrado = await pedir("Algo que quebra o build", "edicao-quebra");
    assert.equal(quebrado.status, "failed");
    assert.match(quebrado.error ?? "", /build não passa/);
    assert.equal(cabecaDoGithub(), antes);

    const comImport = await pedir("Ponha confete na página", "edicao-import");
    assert.equal(comImport.status, "failed");
    assert.match(comImport.error ?? "", /pacote-que-nao-existe/);
    assert.equal(cabecaDoGithub(), antes);
  });

  it("a memória lista do mais recente para o mais antigo, com o log de cada ajuste", async () => {
    const aba = await servico.edicoes(PROJETO);
    assert.deepEqual(
      aba.edits.map((edit) => edit.status),
      ["failed", "failed", "conflict", "pushed", "unchanged", "pushed"],
    );
    const { lines } = await servico.logDaEdicao(PROJETO, aba.edits.at(-1).id);
    assert.ok(lines.some((linha) => linha.tipo === "resultado" || /Título/.test(linha.texto)));
    // Nada de caminho desta máquina nem de segredo no log.
    const texto = lines.map((linha) => linha.texto).join("\n");
    assert.ok(!texto.includes(raiz) && !texto.includes(raiz.replace(/\\/g, "/")));
    assert.ok(!texto.includes(TOKEN));
  });

  it("o ajuste não enviado roda de novo, com o mesmo pedido e os mesmos anexos", async () => {
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
    const anexo = await servico.anexarNaEdicao(PROJETO, { nome: "Fachada.png", corpo: png });
    controle.cenario = "edicao-quebra";
    const { edit: pedido } = await servico.pedirEdicao(
      PROJETO,
      { pedido: "Ponha a fachada no topo", anexos: { draft: anexo.draft, items: [{ file: anexo.file, name: anexo.name, use: false }] } },
      { quem: "Ana" },
    );
    const falhou = await terminado(pedido.id);
    assert.equal(falhou.status, "failed");

    controle.cenario = "edicao-nada";
    const { edit: novo } = await servico.repetirEdicao(PROJETO, falhou.id, { quem: "Bia" });
    const repetido = await terminado(novo.id);
    assert.equal(repetido.retryOf, falhou.id);
    assert.equal(repetido.request, "Ponha a fachada no topo");
    assert.deepEqual(repetido.attachments, ["Fachada.png"]);
    assert.equal(repetido.by, "Bia");
    assert.equal(repetido.status, "unchanged", repetido.error ?? "");
    assert.match(chamadas().at(-1).entrada, /Arquivos anexados[\s\S]*Fachada\.png/);
    // O que não foi enviado continua no histórico como estava.
    assert.equal((await memoria.getRepoEdit(PROJETO, falhou.id))?.status, "failed");
    // O rascunho dos anexos não vai à tela.
    const aba = await servico.edicoes(PROJETO);
    assert.ok(aba.edits.every((edit) => !("anexos" in JSON.parse(JSON.stringify(edit)))));
  });

  it("os arquivos do projeto vão ao clone, e o que o código cita entra no commit", async () => {
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
    await servico.guardarArquivoDoProjeto(PROJETO, { caminho: "Fotos novas/Fachada.png", corpo: png });
    await servico.guardarArquivoDoProjeto(PROJETO, { caminho: "Fotos novas/Equipe.png", corpo: png });
    assert.ok((await servico.arquivosDoProjeto(PROJETO)).files.every((arquivo) => arquivo.isNew));

    const edit = await pedir("Ponha a foto nova da fachada no topo", "edicao-arquivo");
    assert.equal(edit.status, "pushed", edit.error ?? "");
    // Só a citada vai ao repositório; a cópia do painel fica fora do Git.
    assert.deepEqual([...(edit.commit?.files ?? [])].sort(), ["public/arquivos-do-projeto/fotos-novas/fachada.png", "src/App.tsx"]);
    assert.ok(arquivoNoGithub("public/arquivos-do-projeto/fotos-novas/fachada.png").length > 0);
    assert.throws(() => arquivoNoGithub(".painel-arquivos/fotos-novas/equipe.png"));

    const entrada = chamadas().at(-1).entrada;
    assert.match(entrada, /## Arquivos do projeto[\s\S]*Todos chegaram depois do último ajuste/);
    assert.match(entrada, /`\.painel-arquivos\/fotos-novas\/fachada\.png` \(enviado como "Fotos novas\/Fachada\.png"\) — novo/);
    // Depois do ajuste, nenhum é novo; o próximo pedido ainda recebe a lista.
    assert.ok((await servico.arquivosDoProjeto(PROJETO)).files.every((arquivo) => !arquivo.isNew));
    await pedir("Troque o título", "edicao-nada");
    assert.match(chamadas().at(-1).entrada, /## Arquivos do projeto[\s\S]*\(enviado como "Fotos novas\/Fachada\.png"\)\n/);
    assert.doesNotMatch(chamadas().at(-1).entrada, /— novo/);
    await servico.removerArquivoDoProjeto(PROJETO, { caminho: "Fotos novas" });
  });

  it("só o que não foi enviado roda de novo", async () => {
    const enviado = (await memoria.listRepoEdits(PROJETO)).find((edit) => edit.status === "pushed");
    await assert.rejects(servico.repetirEdicao(PROJETO, enviado?.id), /não foi enviado ao GitHub pode rodar de novo/);
    await assert.rejects(servico.repetirEdicao(PROJETO, "aj-nao-existe"), /não encontrado/);
  });
});

describe("um site estático, sem package.json", { skip: !temGit }, () => {
  const copia = path.join(raiz, "copia-fiel");
  const noGithub = (arquivo) => g(remotoEstatico, ["show", `main:${arquivo}`]);
  const pedirNaCopia = async (pedido, cenario) => {
    controle.cenario = cenario;
    const { edit } = await servico.pedirEdicao(PROJETO_ESTATICO, { pedido }, { quem: "Ana" });
    return terminado(edit.id, PROJETO_ESTATICO);
  };

  before(async () => {
    if (!temGit) return;
    g(raiz, ["init", "-q", "--bare", "-b", "main", remotoEstatico]);
    g(raiz, ["clone", "-q", remotoEstatico, copia]);
    g(copia, ["checkout", "-q", "-b", "main"]);
    // O index.html é o site; o src/App.tsx é o que o claude falso sabe editar.
    fs.mkdirSync(path.join(copia, "src"), { recursive: true });
    fs.writeFileSync(path.join(copia, "index.html"), "<h1>Copia</h1>\n");
    fs.writeFileSync(path.join(copia, "src", "App.tsx"), "export default function App() {\n  return <h1>Bem-vindo</h1>;\n}\n");
    g(copia, ["add", "-A"]);
    g(copia, ["commit", "-q", "-m", "Site enviado pelo painel Sites Express"], COMO_PAINEL);
    g(copia, ["push", "-q", "-u", "origin", "main"]);
    await linkGeneration(PROJETO_ESTATICO, { id: "3f1c2b9a-0000-4000-8000-0000000000bb", repoFullName: REPO_ESTATICO, by: "Ana" });
  });

  it("o ajuste vai ao GitHub sem npm nem build, e o pedido avisa que o site é estático", async () => {
    const edit = await pedirNaCopia("Troque o título", "edicao");
    assert.equal(edit.status, "pushed", edit.error ?? "");
    assert.match(noGithub("src/App.tsx"), /Bem-vindo à Aurora/);
    assert.throws(() => noGithub("package.json"));
    assert.match(chamadas().at(-1).entrada, /## Este site é estático/);

    const { lines } = await servico.logDaEdicao(PROJETO_ESTATICO, edit.id);
    const texto = lines.map((linha) => linha.texto).join("\n");
    assert.match(texto, /Site estático, sem build: o resultado não foi testado/);
    assert.doesNotMatch(texto, /Dependências do site instaladas|Build aprovado/);
  });

  it("um arquivo do projeto citado no código fica na raiz, que é o que se publica", async () => {
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
    await servico.guardarArquivoDoProjeto(PROJETO_ESTATICO, { caminho: "Fotos novas/Fachada.png", corpo: png });
    const edit = await pedirNaCopia("Ponha a foto nova da fachada no topo", "edicao-arquivo");
    assert.equal(edit.status, "pushed", edit.error ?? "");
    assert.ok(noGithub("arquivos-do-projeto/fotos-novas/fachada.png").length > 0);
    assert.throws(() => noGithub("public/arquivos-do-projeto/fotos-novas/fachada.png"));
    await servico.removerArquivoDoProjeto(PROJETO_ESTATICO, { caminho: "Fotos novas" });
  });

  it("um site com package.json não recebe o aviso", async () => {
    await pedir("Troque o título", "edicao-nada");
    assert.doesNotMatch(chamadas().at(-1).entrada, /Este site é estático/);
  });

  it("sem package.json e sem index.html não há site: o Claude nem é chamado", async () => {
    g(copia, ["pull", "--quiet", "origin", "main"]);
    fs.rmSync(path.join(copia, "index.html"));
    g(copia, ["add", "-A"]);
    g(copia, ["commit", "-q", "-m", "Sem a página inicial"], COMO_PAINEL);
    g(copia, ["push", "-q", "origin", "main"]);
    const antes = chamadas().length;
    const edit = await pedirNaCopia("Troque o título", "edicao");
    assert.equal(edit.status, "failed");
    assert.match(edit.error ?? "", /nem index\.html/);
    assert.equal(chamadas().length, antes);
  });

  it("a conferência de um site estático ignora imports, e continua barrando credencial, inclusive em PHP", async () => {
    const dir = path.join(raiz, "conferencia");
    fs.mkdirSync(dir, { recursive: true });
    const arquivo = (nome, conteudo) => {
      const absolute = path.join(dir, nome);
      fs.writeFileSync(absolute, conteudo);
      return { path: nome, absolute, size: conteudo.length, origem: /** @type {const} */ ("projeto") };
    };
    const js = arquivo("tema.js", 'import "pacote-solto";\nimport("outro-pacote");\n');
    assert.deepEqual(await conferirSaida([js], { declaradas: null }), []);
    const php = arquivo("enviar.php", '<?php $senha = "valor-do-segredo-123";\n');
    const motivos = await conferirSaida([php], { declaradas: null, segredos: [["SMTP_PASS", "valor-do-segredo-123"]] });
    assert.match(motivos.join("\n"), /enviar\.php contém o valor de SMTP_PASS/);
  });
});

describe("a instalação das dependências do site", () => {
  // Um npm falso: anota cada chamada e, sem `--legacy-peer-deps`, quebra como
  // o npm 11 quebrou nas pares opcionais do vitest (ou falha por outro motivo).
  const pasta = path.join(raiz, "npm-falso");
  const chamadas = path.join(pasta, "chamadas.jsonl");
  const script = path.join(pasta, "npm.mjs");
  const bin = path.join(pasta, process.platform === "win32" ? "npm.cmd" : "npm");
  fs.mkdirSync(pasta, { recursive: true });
  fs.writeFileSync(
    script,
    `import fs from "node:fs";
const args = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(chamadas)}, JSON.stringify(args) + "\\n");
if (fs.existsSync("falha-de-rede")) { console.error("npm error code ECONNRESET"); process.exit(1); }
if (args[0] === "ci" && fs.readFileSync("package-lock.json", "utf8").includes("velha")) {
  console.error("npm error \`npm ci\` can only install packages when your package.json and package-lock.json are in sync.\\nnpm error Missing: framer-motion@12.35.2 from lock file");
  process.exit(1);
}
if (!fs.existsSync("pares-ok") && !args.includes("--legacy-peer-deps")) { console.error("npm error Cannot read properties of null (reading 'edgesOut')"); process.exit(1); }
fs.mkdirSync("node_modules", { recursive: true });
`,
  );
  if (process.platform === "win32") fs.writeFileSync(bin, `@node "${script}" %*\r\n`);
  else fs.writeFileSync(bin, `#!/bin/sh\nexec node "${script}" "$@"\n`, { mode: 0o755 });

  const site = (nome) => {
    const dir = path.join(pasta, nome);
    fs.mkdirSync(path.join(dir, ".git"), { recursive: true });
    fs.writeFileSync(path.join(dir, "package.json"), JSON.stringify({ name: nome, devDependencies: { vitest: "^4.1.10" } }));
    fs.writeFileSync(path.join(dir, "bun.lock"), "{}");
    return dir;
  };
  const lidas = () => fs.readFileSync(chamadas, "utf8").trim().split("\n").map((linha) => JSON.parse(linha));

  it("sem package.json, o npm nunca roda: ele subiria até o package.json de uma pasta de cima", async () => {
    fs.rmSync(chamadas, { force: true });
    const git = criarGit({ token: () => TOKEN, npmBin: bin });
    const dir = path.join(pasta, "estatico");
    fs.mkdirSync(path.join(dir, ".git"), { recursive: true });
    assert.equal(git.temPacote(dir), false);
    assert.deepEqual(await git.instalar(dir), { instalou: false });
    assert.deepEqual(await git.build(dir), { ok: true, saida: "" });
    assert.equal(await git.dependenciasDeclaradas(dir), null);
    assert.ok(!fs.existsSync(chamadas), "o npm foi chamado");
  });

  it("o npm se perde nas dependências pares: tenta de novo com --legacy-peer-deps", async () => {
    fs.rmSync(chamadas, { force: true });
    const git = criarGit({ token: () => TOKEN, npmBin: bin });
    assert.deepEqual(await git.instalar(site("pares")), { instalou: true });
    const feitas = lidas();
    assert.equal(feitas.length, 2);
    assert.ok(!feitas[0].includes("--legacy-peer-deps"));
    assert.deepEqual(feitas[1], [...feitas[0], "--legacy-peer-deps"]);
  });

  it("o package-lock.json ficou para trás: instala sem ele, e ele fica como estava", async () => {
    fs.rmSync(chamadas, { force: true });
    const git = criarGit({ token: () => TOKEN, npmBin: bin });
    const dir = site("trava-velha");
    fs.writeFileSync(path.join(dir, "package-lock.json"), '{"velha":true}');
    fs.writeFileSync(path.join(dir, "pares-ok"), "");
    assert.deepEqual(await git.instalar(dir), { instalou: true });
    const feitas = lidas();
    assert.equal(feitas.length, 2);
    assert.equal(feitas[0][0], "ci");
    assert.deepEqual(feitas[1], ["install", "--ignore-scripts", "--no-audit", "--no-fund", "--no-package-lock"]);
    assert.equal(fs.readFileSync(path.join(dir, "package-lock.json"), "utf8"), '{"velha":true}');
  });

  it("trava velha e pares quebradas: as duas segundas tentativas, em ordem", async () => {
    fs.rmSync(chamadas, { force: true });
    const git = criarGit({ token: () => TOKEN, npmBin: bin });
    const dir = site("trava-velha-pares");
    fs.writeFileSync(path.join(dir, "package-lock.json"), '{"velha":true}');
    assert.deepEqual(await git.instalar(dir), { instalou: true });
    const feitas = lidas();
    assert.equal(feitas.length, 3);
    assert.deepEqual(feitas[2], [...feitas[1], "--legacy-peer-deps"]);
    assert.ok(feitas[2].includes("--no-package-lock"));
  });

  it("outra falha do npm não ganha segunda tentativa", async () => {
    fs.rmSync(chamadas, { force: true });
    const git = criarGit({ token: () => TOKEN, npmBin: bin });
    const dir = site("rede");
    fs.writeFileSync(path.join(dir, "falha-de-rede"), "");
    await assert.rejects(git.instalar(dir), /instalação das dependências do site falhou \(npm install\).*ECONNRESET/s);
    assert.equal(lidas().length, 1);
  });
});
