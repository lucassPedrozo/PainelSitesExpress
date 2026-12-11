import { randomUUID } from "node:crypto";
import { MAX_PROJECT_NAME } from "../../../shared/project-fields.js";
import { TAG_COLORS } from "../../../shared/tag-colors.js";
import { normalize } from "../store/db.js";
import { forgetLocalProject, isLocalProjectId } from "../store/local-projects.js";

/**
 * O que um projeto do painel leva de um PC para outro, em seções.
 *
 * A sincronização decide seção por seção (`decisao.js`), então quem mudou o
 * apelido num PC e as etiquetas no outro não entra em conflito. Fica de fora o
 * que só faz sentido na máquina que gerou: a pasta de trabalho do motor Claude,
 * o andamento de uma cópia ou extração, o histórico de ajustes e de publicação.
 * O site pronto não depende disso — está no GitHub.
 */

/** @typedef {"projeto" | "apelido" | "detalhes" | "etiquetas" | "geracoes"} Secao */

/** @type {readonly Secao[]} A seção `projeto` vem primeiro: sem ela, o resto não existe. */
export const SECOES = /** @type {const} */ (["projeto", "apelido", "detalhes", "etiquetas", "geracoes"]);

/** O estado da conferência de prévia, refeito a cada checagem: mudaria a cada sincronização. */
const VOLATEIS_DA_GERACAO = ["previewState", "previewDetail", "previewCheckedAt"];

/** O que o registro guarda só da máquina: o andamento da cópia fiel e da extração. */
const SO_DESTA_MAQUINA = ["copy", "extraction"];

const KINDS = ["site", "files"];

const sem = (objeto, chaves) => Object.fromEntries(Object.entries(objeto).filter(([chave]) => !chaves.includes(chave)));

/**
 * As seções de um projeto, como estão neste PC. Seção vazia é `null`: o
 * mesmo que "não existe" na decisão.
 *
 * @param {Awaited<ReturnType<typeof import("../store/db.js").read>>} data
 * @param {string} id
 * @returns {Record<Secao, any>}
 */
export function montarSecoes(data, id) {
  const registro = data.localProjects.find((projeto) => projeto.id === id);
  if (!registro) return { projeto: null, apelido: null, detalhes: null, etiquetas: null, geracoes: null };

  const etiquetas = (data.projectTags[id] ?? [])
    .map((tagId) => data.tags.find((tag) => tag.id === tagId))
    .filter(Boolean)
    .map((tag) => ({ name: tag.name, color: tag.color }))
    .sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));
  const detalhes = data.details[id];
  const geracoes = (data.generations[id] ?? []).map((geracao) => sem(geracao, VOLATEIS_DA_GERACAO));

  return {
    projeto: sem(registro, SO_DESTA_MAQUINA),
    apelido: data.names[id] || null,
    detalhes: detalhes && Object.keys(detalhes).length ? detalhes : null,
    etiquetas: etiquetas.length ? etiquetas : null,
    geracoes: geracoes.length ? geracoes : null,
  };
}

/** O registro vindo do repositório, só com os campos que o painel conhece. */
function registroConferido(id, valor) {
  const texto = (campo) => (typeof campo === "string" ? campo : null);
  const nome = texto(valor?.name)?.trim();
  if (valor?.id !== id || !isLocalProjectId(id) || !nome || nome.length > MAX_PROJECT_NAME) {
    throw new Error(`O registro de ${id} no repositório está inválido.`);
  }
  return {
    id,
    name: nome,
    kind: KINDS.includes(valor.kind) ? valor.kind : "site",
    createdAt: texto(valor.createdAt) ?? new Date().toISOString(),
    createdBy: texto(valor.createdBy),
  };
}

/**
 * Grava uma seção no estado em memória (quem chama grava o banco). Seção
 * `null` apaga. A seção `projeto` nula leva o projeto inteiro.
 *
 * @param {Awaited<ReturnType<typeof import("../store/db.js").read>>} data
 * @param {string} id
 * @param {Secao} secao
 * @param {any} valor
 */
export function aplicarSecao(data, id, secao, valor) {
  switch (secao) {
    case "projeto": {
      if (valor == null) {
        forgetLocalProject(data, id);
        return;
      }
      const novo = registroConferido(id, valor);
      const atual = data.localProjects.find((projeto) => projeto.id === id);
      if (atual) Object.assign(atual, novo);
      else data.localProjects.push(novo);
      return;
    }
    case "apelido": {
      if (typeof valor === "string" && valor.trim()) data.names[id] = valor.trim().slice(0, MAX_PROJECT_NAME);
      else delete data.names[id];
      return;
    }
    case "detalhes": {
      if (valor && typeof valor === "object" && !Array.isArray(valor)) data.details[id] = valor;
      else delete data.details[id];
      return;
    }
    case "etiquetas": {
      const ids = [];
      for (const item of Array.isArray(valor) ? valor : []) {
        const nome = typeof item?.name === "string" ? item.name.trim() : "";
        if (!nome) continue;
        let tag = data.tags.find((existente) => normalize(existente.name) === normalize(nome));
        if (!tag) {
          // A etiqueta nasceu no outro PC: aqui ela é criada com o mesmo nome e cor.
          tag = {
            id: randomUUID(),
            name: nome.slice(0, 40),
            color: TAG_COLORS.includes(item.color) ? item.color : "slate",
            createdAt: new Date().toISOString(),
          };
          data.tags.push(tag);
        }
        if (!ids.includes(tag.id)) ids.push(tag.id);
      }
      if (ids.length) data.projectTags[id] = ids;
      else delete data.projectTags[id];
      return;
    }
    case "geracoes": {
      if (!Array.isArray(valor) || !valor.length) {
        delete data.generations[id];
        return;
      }
      const locais = new Map((data.generations[id] ?? []).map((geracao) => [geracao.id, geracao]));
      data.generations[id] = valor
        .filter((geracao) => geracao && typeof geracao === "object" && typeof geracao.id === "string")
        .map((geracao) => {
          const local = locais.get(geracao.id);
          // A conferência de prévia é daqui: o que o outro PC viu não vale.
          const volateis = local ? Object.fromEntries(VOLATEIS_DA_GERACAO.filter((c) => c in local).map((c) => [c, local[c]])) : {};
          return { ...geracao, ...volateis };
        });
      return;
    }
    default:
      throw new Error(`Seção desconhecida: ${secao}`);
  }
}
