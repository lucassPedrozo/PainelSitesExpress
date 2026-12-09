import { read } from "./db.js";

/* ------------------------------------------------------------------ *
 * Histórico das execuções do GitHub
 *
 * O painel guarda de cada publicação e de cada área de aprovação só a
 * última execução: o que estava rodando ontem sumia na seguinte. Aqui fica
 * cada execução concluída que ele acompanhou, para a tela Execuções mostrar
 * o que terminou por último, de todos os sites. As do Claude já têm o
 * registro delas (`claude.runs`).
 * ------------------------------------------------------------------ */

/** As mais recentes ficam; as demais saem. */
export const MAX_RUN_HISTORY = 400;

/** Folga entre o relógio do painel e o do GitHub. */
const CLOCK_SKEW_MS = 60_000;
/**
 * Até quanto tempo depois do pedido uma execução ainda é a dele: passado
 * isto, a que aparece é de outro push, e a espera perdida fica registrada.
 */
const LATE_START_WINDOW_MS = 60 * 60_000;

/**
 * @typedef {"publicacao" | "area"} RunKind
 * @typedef {{
 *   id: string,
 *   kind: RunKind,
 *   repoFullName: string,
 *   projectId: string | null,
 *   siteId: string | null,
 *   target: string | null,
 *   status: "success" | "failure" | "unknown",
 *   startedAt: string,
 *   finishedAt: string | null,
 *   runUrl: string | null,
 *   event: string | null,
 *   sha: string | null,
 *   detail: string | null,
 * }} RunHistoryEntry
 *   `target`: o domínio da publicação ou o endereço da área.
 *   `status: "unknown"`: o GitHub não começou a execução no tempo de espera.
 * @typedef {{ at: string, status: string, runUrl?: string | null,
 *   event?: string | null, sha?: string | null, finishedAt?: string | null }} RunLike
 */

/** @param {string | null | undefined} value */
const time = (value) => Date.parse(value ?? "") || 0;

/** @param {string | null | undefined} runUrl */
const runIdOf = (runUrl) => runUrl?.match(/\/runs\/(\d+)/)?.[1] ?? null;

/**
 * A chave da execução: o id dela no GitHub; sem ele (o GitHub não chegou a
 * começar), o repositório e o momento do pedido.
 *
 * @param {RunKind} kind
 * @param {string} repoFullName
 * @param {RunLike} run
 */
const keyOf = (kind, repoFullName, run) => {
  const runId = runIdOf(run.runUrl);
  return runId ? `${kind}:${runId}` : `${kind}:${repoFullName.toLowerCase()}:${run.at}`;
};

/**
 * Anota uma execução concluída. Muda `data` sem gravar: quem chama grava o
 * estado novo da publicação ou da área, e o histórico vai na mesma escrita.
 * A em andamento não entra — o que roda agora vem do estado de cada
 * publicação e de cada área, não daqui. Anotar de novo a mesma execução só
 * atualiza o registro.
 *
 * Uma execução que aparece depois de uma espera dada como perdida apaga a
 * espera: o GitHub demorou, mas começou — num incidente do Actions a
 * execução chegou a aparecer mais de 15 minutos depois do pedido.
 *
 * @param {{ runHistory?: RunHistoryEntry[] }} data
 * @param {{ kind: RunKind, repoFullName: string | null | undefined,
 *   projectId?: string | null, siteId?: string | null,
 *   target?: string | null, detail?: string | null }} where
 * @param {RunLike | null | undefined} run
 */
export function noteFinishedRun(data, where, run) {
  const { kind, repoFullName } = where;
  if (!run?.at || !repoFullName || !["success", "failure", "unknown"].includes(run.status)) return;
  const lista = (data.runHistory ??= []);
  const id = keyOf(kind, repoFullName, run);
  const repo = repoFullName.toLowerCase();

  if (run.runUrl) {
    const inicio = time(run.at);
    for (let indice = lista.length - 1; indice >= 0; indice -= 1) {
      const item = lista[indice];
      const pedido = time(item.startedAt);
      const esperaPerdida =
        item.kind === kind &&
        !item.runUrl &&
        item.status === "unknown" &&
        item.repoFullName.toLowerCase() === repo &&
        pedido <= inicio + CLOCK_SKEW_MS &&
        inicio - pedido <= LATE_START_WINDOW_MS;
      if (esperaPerdida) lista.splice(indice, 1);
    }
  }

  const atual = lista.find((item) => item.id === id);
  /** @type {RunHistoryEntry} */
  const entrada = {
    id,
    kind,
    repoFullName,
    projectId: where.projectId ?? atual?.projectId ?? null,
    siteId: where.siteId ?? atual?.siteId ?? null,
    target: where.target ?? atual?.target ?? null,
    status: /** @type {RunHistoryEntry["status"]} */ (run.status),
    startedAt: run.at,
    finishedAt: run.finishedAt ?? atual?.finishedAt ?? null,
    runUrl: run.runUrl ?? null,
    event: run.event ?? atual?.event ?? null,
    sha: run.sha ?? atual?.sha ?? null,
    detail: where.detail ?? null,
  };
  if (atual) Object.assign(atual, entrada);
  else lista.push(entrada);

  if (lista.length > MAX_RUN_HISTORY) {
    lista.sort((a, b) => time(b.startedAt) - time(a.startedAt));
    lista.length = MAX_RUN_HISTORY;
  }
}

/**
 * O histórico, da mais recente para a mais antiga.
 *
 * @returns {Promise<RunHistoryEntry[]>}
 */
export async function listRunHistory() {
  const data = await read();
  return [...(data.runHistory ?? [])]
    .sort((a, b) => time(b.finishedAt ?? b.startedAt) - time(a.finishedAt ?? a.startedAt))
    .map((item) => ({ ...item }));
}
