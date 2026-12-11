/**
 * Um "PC" para os testes da sincronização: um processo com a própria pasta de
 * dados (`PANEL_DATA_DIR`) e o repositório de dados trocado por um repositório
 * local (`SYNC_BARE`). O banco do painel é um singleton por processo, então
 * dois PCs são dois processos.
 *
 * Uso: node pc-de-teste.mjs '<lista JSON de operações>'
 * Imprime uma linha JSON por operação.
 */
import { Readable } from "node:stream";
import fs from "node:fs/promises";
import path from "node:path";

const { config } = await import("../config.js");
const { criarGit } = await import("../engines/claude/edicao/git.js");
const { read } = await import("../store/db.js");
const { createLocalProject, deleteLocalProject } = await import("../store/local-projects.js");
const { setProjectName } = await import("../store/project-names.js");
const { createTag, setProjectTags } = await import("../store/tags.js");
const { removeProjectFiles, walkFiles, writeFile } = await import("../local/storage.js");
const { criarSincronizador } = await import("./servico.js");

const sync = criarSincronizador({
  dir: path.join(config.dataDir, "sync"),
  projetosDir: path.join(config.dataDir, "projetos"),
  git: criarGit({ token: () => "", remoto: () => process.env.SYNC_BARE, prazoDeRede: 60_000 }),
  repositorio: { garantir: async () => ({ nome: "org/dados", branch: "main" }) },
  log: { log: () => undefined, error: () => undefined },
});

const saida = (valor) => console.log(JSON.stringify(valor));

for (const op of JSON.parse(process.argv[2])) {
  try {
    switch (op.op) {
      case "criar": {
        const projeto = await createLocalProject({ name: op.name, kind: op.kind ?? "site", by: op.by ?? "teste" });
        saida({ id: projeto.id });
        break;
      }
      case "arquivo":
        await writeFile(op.id, op.path, Readable.from([Buffer.from(op.texto)]));
        saida({ ok: true });
        break;
      case "apagar-arquivo":
        await fs.rm(path.join(config.dataDir, "projetos", op.id, ...op.path.split("/")), { force: true });
        saida({ ok: true });
        break;
      case "apelido":
        await setProjectName(op.id, op.nome);
        saida({ ok: true });
        break;
      case "tag": {
        const dados = await read();
        let tag = dados.tags.find((t) => t.name === op.nome);
        tag ??= await createTag({ name: op.nome, color: op.cor ?? "red" });
        await setProjectTags(op.id, [tag.id]);
        saida({ ok: true });
        break;
      }
      case "excluir":
        await deleteLocalProject(op.id);
        await removeProjectFiles(op.id);
        saida({ ok: true });
        break;
      case "sync": {
        const resultado = await sync.sincronizar({ por: "teste" });
        saida(resultado);
        break;
      }
      case "dump": {
        const dados = await read();
        const projetos = [];
        for (const p of dados.localProjects) {
          const arquivos = {};
          for (const f of await walkFiles(p.id)) arquivos[f.path] = await fs.readFile(f.absolute, "utf8");
          const tags = (dados.projectTags[p.id] ?? []).map((id) => dados.tags.find((t) => t.id === id)?.name);
          projetos.push({ id: p.id, name: p.name, kind: p.kind, apelido: dados.names[p.id] ?? null, tags, arquivos });
        }
        const conflitos = [];
        try {
          for (const id of await fs.readdir(path.join(config.dataDir, "sync", "conflitos"))) {
            for (const nome of await fs.readdir(path.join(config.dataDir, "sync", "conflitos", id))) conflitos.push(`${id}/${nome}`);
          }
        } catch {
          // sem conflitos
        }
        saida({ projetos, conflitos });
        break;
      }
      default:
        throw new Error(`operação desconhecida: ${op.op}`);
    }
  } catch (erro) {
    saida({ erro: erro.message });
    process.exitCode = 1;
    break;
  }
}
process.exit(process.exitCode ?? 0);
