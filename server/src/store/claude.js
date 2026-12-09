import { randomBytes } from "node:crypto";
import { flush, read } from "./db.js";

/* ------------------------------------------------------------------ *
 * Motor Claude
 *
 * O site gerado pelo Claude entra em `generations`, como qualquer outro, e
 * daí em diante segue o caminho de sempre (GitHub, área de aprovação, entrega,
 * domínio). Aqui fica o que é só do motor:
 *
 * - `projects`: por projeto do painel, a pasta de trabalho dele, o modelo e o
 *   esforço que ele escolheu para as execuções e um resumo do que há na pasta
 *   (briefing, site, última execução) — é o que o card mostra, sem o painel
 *   ter de perguntar ao motor a cada atualização da lista;
 * - `queue`: os pedidos que esperam ou estavam rodando, para o painel reabrir
 *   sabendo o que havia;
 * - `runs`: cada execução do `claude -p`, com sessão, duração, situação e o
 *   nome do arquivo do stream bruto;
 * - `usage`: por projeto, o que cada execução terminada consumiu (custo
 *   estimado, tokens, duração). É curto e não sai junto com as execuções
 *   velhas: o total de um projeto vale desde a primeira execução dele.
 *
 * Os registros de execução e os itens da fila chegam do executor com os
 * campos dele, em português (`tipo`, `status`, `duracao_ms`…): é o formato que
 * o relatório do motor também lê, e não é traduzido aqui.
 * ------------------------------------------------------------------ */

/** As execuções mais recentes ficam; as demais saem, com o stream delas. */
const MAX_RUNS = 300;

/** Quantos registros de consumo cada projeto guarda; os mais antigos saem. */
const MAX_USAGE_PER_PROJECT = 2000;

const FOLDER_BASE_LENGTH = 32;

/**
 * O nome da pasta de trabalho: o nome do projeto, limpo, mais um sufixo
 * sorteado. É o painel que o escolhe, nunca o modelo — ele vira caminho em
 * disco, parte do pedido digitado ao claude e, depois, o nome do site.
 *
 * @param {string} base
 * @param {Set<string>} taken
 */
function newFolderName(base, taken) {
  const limpo =
    String(base ?? "")
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, FOLDER_BASE_LENGTH)
      .replace(/-+$/, "") || "site";
  for (;;) {
    const folder = `${limpo}-${randomBytes(2).toString("hex")}`;
    if (!taken.has(folder)) return folder;
  }
}

/** @returns {Promise<Record<string, any>>} */
export async function listClaudeProjects() {
  return (await read()).claude.projects;
}

/** @param {string} projectId */
export async function getClaudeProject(projectId) {
  return (await listClaudeProjects())[projectId] ?? null;
}

/**
 * O registro do projeto no motor, criado na primeira vez — com a pasta de
 * trabalho dele.
 *
 * @param {string} projectId
 * @param {{ name: string, by?: string | null }} input
 */
export async function ensureClaudeProject(projectId, { name, by = null }) {
  const data = await read();
  const existente = data.claude.projects[projectId];
  if (existente) return existente;

  const taken = new Set(Object.values(data.claude.projects).map((item) => item.folder));
  const entry = {
    folder: newFolderName(name, taken),
    createdAt: new Date().toISOString(),
    createdBy: by,
    /** A última cópia do material do projeto para a pasta de trabalho. */
    material: null,
    /** `{ state: "ok" | "refused" | "missing", errors, warnings, checkedAt }` */
    briefing: null,
    /**
     * O modelo e o esforço das execuções deste projeto. `null` em cada um é
     * "o das Configurações" — e, sem nada lá, o que o motor espera.
     */
    options: { modelo: null, esforco: null },
    /** O projeto do motor — o site. Nasce durante a geração. */
    slug: null,
    /** `{ awaitingApproval, openStage, delivered, situation, phase, round, rounds, next, checkedAt }` */
    site: null,
    /** `{ id, type, status, message, at, durationMs }` */
    lastRun: null,
  };
  data.claude.projects[projectId] = entry;
  await flush();
  return entry;
}

/**
 * @param {string} projectId
 * @param {Record<string, unknown>} patch
 */
export async function patchClaudeProject(projectId, patch) {
  const data = await read();
  const entry = data.claude.projects[projectId];
  if (!entry) return null;
  Object.assign(entry, patch);
  await flush();
  return entry;
}

/* ------------------------------------------------------------------ *
 * Fila
 * ------------------------------------------------------------------ */

/** @returns {Promise<any[]>} */
export async function loadClaudeQueue() {
  return structuredClone((await read()).claude.queue);
}

/** @param {any[]} items */
export async function saveClaudeQueue(items) {
  const data = await read();
  data.claude.queue = structuredClone(items);
  await flush();
}

/* ------------------------------------------------------------------ *
 * Execuções
 * ------------------------------------------------------------------ */

/**
 * Grava ou atualiza uma execução — ela é regravada várias vezes enquanto roda
 * (a sessão aparece, a etapa muda, termina).
 *
 * @param {Record<string, any>} run
 * @returns {Promise<string[]>} os arquivos de stream das execuções que saíram
 *   do registro por excesso, para quem chama apagá-los
 */
export async function recordClaudeRun(run) {
  const data = await read();
  const runs = data.claude.runs;
  const indice = runs.findIndex((item) => item.id === run.id);
  if (indice >= 0) runs[indice] = { ...run };
  else runs.push({ ...run });
  if (run.status !== "rodando") anotarConsumo(data, run);

  /** @type {string[]} */
  const descartados = [];
  while (runs.length > MAX_RUNS) {
    // Só sai o que já terminou: uma execução em andamento nunca perde o registro.
    const velha = runs.findIndex((item) => item.status !== "rodando");
    if (velha < 0) break;
    const [fora] = runs.splice(velha, 1);
    if (typeof fora.log === "string") descartados.push(fora.log);
  }
  await flush();
  return descartados;
}

/**
 * @typedef {{ input: number, output: number, cacheRead: number, cacheWrite: number }} UsageTokens
 * @typedef {{
 *   runId: string, at: string, type: string, status: string, by: string | null,
 *   costUsd: number | null, sessionCostUsd: number | null,
 *   sessionId: string | null, resumed: string | null, tokens: UsageTokens | null,
 *   durationMs: number | null, turns: number | null, model: string | null,
 * }} UsageEntry
 *   `costUsd`: o que esta execução custou, pela estimativa do Claude Code a
 *   preço de API — o consumo de verdade sai da assinatura. `null` quando a
 *   execução parou antes do fim. Ver `custosPorExecucao`.
 *   `sessionCostUsd`: o `total_cost_usd` como o Claude Code informou — o da
 *   sessão inteira até ali.
 *   `sessionId`: a sessão em que a execução rodou; `resumed`: a que ela
 *   retomou (`--resume`), quando retomou.
 *   `tokens`: os desta execução (o `usage` do resultado não acumula). `null`
 *   nas gravadas antes de o painel guardá-los e sem o stream para recuperá-los.
 */

/**
 * O custo de cada execução, a partir do que o Claude Code informa.
 *
 * O `total_cost_usd` do resultado é o da sessão, não o da execução: ao
 * retomar (`--resume`), o Claude Code restaura o custo acumulado da sessão e
 * soma o novo a ele. Ajustes, refinos e continuações retomam a sessão de quem
 * escreveu o site, então somar o informado contava a geração de novo a cada
 * ajuste — um site com dez ajustes chegava a quatro vezes o gasto de verdade.
 *
 * O custo de uma execução que retomou é o informado menos o último informado
 * da sessão retomada. Sem o anterior (a sessão começou fora do painel), ou com
 * um informado menor que ele (o Claude Code não restaurou o acumulado), vale o
 * informado. Recalcula a lista inteira, na ordem em que as execuções começaram.
 *
 * @param {UsageEntry[]} lista
 */
export function custosPorExecucao(lista) {
  /** O último custo informado de cada sessão. */
  const ultimo = new Map();
  for (const entry of lista) {
    const informado = entry.sessionCostUsd;
    if (typeof informado !== "number") {
      entry.costUsd = null;
      continue;
    }
    const anterior = entry.resumed ? ultimo.get(entry.resumed) : undefined;
    const custo = anterior !== undefined && informado >= anterior ? informado - anterior : informado;
    // Sem o ruído da subtração em ponto flutuante.
    entry.costUsd = Math.round(custo * 1e6) / 1e6;
    const sessao = entry.sessionId ?? entry.resumed;
    if (sessao) ultimo.set(sessao, informado);
  }
}

/** A ordem do tempo: é nela que o acumulado de uma sessão cresce. */
const porInicio = (a, b) => a.at.localeCompare(b.at);

/**
 * @param {any} tokens os do registro da execução (`stream.js`, `tokensDoResultado`)
 * @returns {UsageTokens | null}
 */
function tokensDoConsumo(tokens) {
  if (!tokens || typeof tokens !== "object") return null;
  const n = (valor) => (Number.isFinite(valor) ? valor : 0);
  return {
    input: n(tokens.entrada),
    output: n(tokens.saida),
    cacheRead: n(tokens.cache_leitura),
    cacheWrite: n(tokens.cache_escrita),
  };
}

/**
 * Registra (ou corrige) o consumo de uma execução que terminou. É pelo id
 * dela: a mesma execução regravada não conta duas vezes.
 *
 * @param {any} data
 * @param {Record<string, any>} run
 */
function anotarConsumo(data, run) {
  if (!run.projectId || !run.id) return;
  /** @type {UsageEntry} */
  const entry = {
    runId: run.id,
    at: run.data ?? new Date().toISOString(),
    type: run.tipo ?? "",
    status: run.status ?? "",
    by: run.por ?? null,
    // Calculado logo abaixo, com as outras execuções da sessão.
    costUsd: null,
    sessionCostUsd: typeof run.total_cost_usd === "number" ? run.total_cost_usd : null,
    sessionId: run.session_id ?? null,
    resumed: run.retomou ?? null,
    tokens: tokensDoConsumo(run.tokens),
    durationMs: typeof run.duracao_ms === "number" ? run.duracao_ms : null,
    turns: typeof run.turnos === "number" ? run.turnos : null,
    model: run.modelo ?? null,
  };
  const lista = (data.claude.usage[run.projectId] ??= []);
  const indice = lista.findIndex((item) => item.runId === entry.runId);
  if (indice >= 0) lista[indice] = entry;
  else lista.push(entry);
  lista.sort(porInicio);
  if (lista.length > MAX_USAGE_PER_PROJECT) lista.splice(0, lista.length - MAX_USAGE_PER_PROJECT);
  custosPorExecucao(lista);
}

/**
 * Os registros gravados antes de o painel separar o custo da execução do da
 * sessão: o `costUsd` deles é o informado. A sessão e a retomada vêm do
 * registro da execução, quando ele ainda está lá; sem ele, o registro fica
 * como uma execução que não retomou nada.
 *
 * @param {any} data
 * @returns {boolean} se algum registro mudou
 */
function separarCustosDasSessoes(data) {
  const execucoes = new Map(data.claude.runs.map((run) => [run.id, run]));
  let mudou = false;
  for (const lista of Object.values(data.claude.usage)) {
    if (!lista.some((entry) => !("sessionCostUsd" in entry))) continue;
    for (const entry of lista) {
      if ("sessionCostUsd" in entry) continue;
      const run = execucoes.get(entry.runId);
      entry.sessionCostUsd = entry.costUsd;
      entry.sessionId = run?.session_id ?? null;
      entry.resumed = run?.retomou ?? null;
    }
    lista.sort(porInicio);
    custosPorExecucao(lista);
    mudou = true;
  }
  return mudou;
}

/**
 * O consumo de todos os projetos a partir de um instante, da execução mais
 * antiga para a mais recente — o gráfico do mês na tela de Projetos.
 *
 * @param {string} desde ISO
 * @returns {Promise<Array<UsageEntry & { projectId: string }>>}
 */
export async function listClaudeUsageSince(desde) {
  const { usage } = (await read()).claude;
  return Object.entries(usage)
    .flatMap(([projectId, lista]) => lista.filter((entry) => entry.at >= desde).map((entry) => ({ ...structuredClone(entry), projectId })))
    .sort(porInicio);
}

/**
 * O custo de cada execução do projeto, pelo id — o que a lista de execuções
 * mostra no lugar do acumulado da sessão.
 *
 * @param {string} projectId
 * @returns {Promise<Map<string, number | null>>}
 */
export async function claudeRunCosts(projectId) {
  const { usage } = (await read()).claude;
  return new Map((usage[projectId] ?? []).map((entry) => [entry.runId, entry.costUsd]));
}

/**
 * O consumo do projeto, da execução mais antiga para a mais recente.
 *
 * @param {string} projectId
 * @returns {Promise<UsageEntry[]>}
 */
export async function listClaudeUsage(projectId) {
  const { usage } = (await read()).claude;
  return structuredClone(usage[projectId] ?? []);
}

/**
 * Na subida do painel: as execuções terminadas que ainda não têm consumo
 * registrado entram no registro — as de antes dele existir, e as que o painel
 * marcou como interrompidas. As gravadas antes de o painel guardar os tokens
 * os ganham do stream delas, quando ele ainda está em disco.
 *
 * @param {(run: Record<string, any>) => Promise<any> | any} tokensDoStream
 *   os tokens de uma execução, lidos do stream (`null` sem stream)
 * @returns {Promise<number>} quantas entraram
 */
export async function backfillClaudeUsage(tokensDoStream) {
  const data = await read();
  if (separarCustosDasSessoes(data)) await flush();
  const anotadas = new Set(Object.values(data.claude.usage).flatMap((lista) => lista.map((item) => item.runId)));
  let entraram = 0;
  for (const run of data.claude.runs) {
    if (run.status === "rodando" || !run.projectId || anotadas.has(run.id)) continue;
    if (run.tokens === undefined) run.tokens = (await Promise.resolve(tokensDoStream(run)).catch(() => null)) ?? null;
    anotarConsumo(data, run);
    entraram += 1;
  }
  // O registro segue a ordem do tempo, também quando execuções antigas entram depois.
  if (entraram) {
    for (const lista of Object.values(data.claude.usage)) lista.sort((a, b) => a.at.localeCompare(b.at));
    await flush();
  }
  return entraram;
}

/**
 * @param {{ projectId?: string }} [filter]
 * @returns {Promise<Array<Record<string, any>>>} da mais recente para a mais antiga
 */
export async function listClaudeRuns({ projectId } = {}) {
  const { runs } = (await read()).claude;
  return runs
    .filter((run) => !projectId || run.projectId === projectId)
    .map((run) => ({ ...run }))
    .reverse();
}

/** @param {string} id */
export async function getClaudeRun(id) {
  const { runs } = (await read()).claude;
  const achada = runs.find((run) => run.id === id);
  return achada ? { ...achada } : null;
}

/**
 * Na subida do painel: o que ficou marcado como rodando não está mais — o
 * processo que cuidava dela morreu junto com o painel anterior. Vira
 * interrompida, para a pessoa decidir entre retomar e descartar.
 *
 * @param {(run: Record<string, any>) => boolean} [alive] a execução ainda é
 *   de um processo vivo? (outro painel aberto na mesma pasta de dados)
 * @returns {Promise<number>} quantas mudaram
 */
export async function interruptRunningClaudeRuns(alive = () => false) {
  const data = await read();
  let mudaram = 0;
  for (const run of data.claude.runs) {
    if (run.status !== "rodando" || alive(run)) continue;
    run.status = "interrompida";
    run.mensagem = "O painel foi encerrado no meio desta execução.";
    delete run.pid;
    mudaram += 1;
  }
  if (mudaram) await flush();
  return mudaram;
}
