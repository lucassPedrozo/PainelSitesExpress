/* ------------------------------------------------------------------ *
 * Execuções
 *
 * O que roda agora e o que terminou por último, de todos os sites, numa
 * lista só: a publicação no domínio do cliente e a da área de aprovação (no
 * GitHub Actions), os pedidos ao Claude e o agente do Lovable. Antes, cada
 * uma só aparecia no cartão do próprio projeto, e uma publicação parada não
 * tinha onde ser vista ao lado das outras.
 *
 * Regras puras — o que vem do banco e da fila do Claude entra pronto.
 * ------------------------------------------------------------------ */

/** Quantas execuções terminadas a tela recebe, no máximo. */
export const MAX_HISTORY = 200;
/** O motivo de uma falha cabe numa linha da lista; o resto fica no projeto. */
const MAX_DETAIL = 400;

/**
 * @typedef {"publicacao" | "area" | "claude" | "lovable"} ExecutionKind
 * @typedef {{ total: number, done: number, current: string | null }} RunProgress
 * @typedef {{
 *   id: string,
 *   kind: ExecutionKind,
 *   state: "waiting-github" | "running" | "confirming" | "queued" | "interrupted" | "awaiting",
 *   projectId: string | null,
 *   repoFullName: string | null,
 *   target: string | null,
 *   startedAt: string | null,
 *   runUrl: string | null,
 *   event: string | null,
 *   progress: RunProgress | null,
 *   by: string | null,
 *   claude: { tipo: string, etapa: string | null, position: number | null, chained: boolean } | null,
 *   current: string | null,
 * }} ActiveExecution
 *   `state`:
 *   - `waiting-github`: o painel pediu e o GitHub ainda não mostrou a execução;
 *   - `running`: rodando (no GitHub, no Claude ou no Lovable);
 *   - `confirming`: o GitHub concluiu e o painel confere a versão na pasta;
 *   - `queued`: na fila do Claude, esperando a vez;
 *   - `interrupted`: um reinício do painel interrompeu; espera uma decisão;
 *   - `awaiting`: o agente do Lovable parou esperando uma resposta.
 *   `current`: a última ação do agente do Lovable.
 * @typedef {{
 *   id: string,
 *   kind: "publicacao" | "area" | "claude",
 *   result: "success" | "failure" | "not-started" | "cancelled" | "interrupted" | "awaiting-approval",
 *   projectId: string | null,
 *   repoFullName: string | null,
 *   target: string | null,
 *   startedAt: string,
 *   finishedAt: string | null,
 *   durationMs: number | null,
 *   runUrl: string | null,
 *   event: string | null,
 *   sha: string | null,
 *   by: string | null,
 *   detail: string | null,
 *   claude: { tipo: string, etapa: string | null } | null,
 * }} FinishedExecution
 */

/** @param {string | null | undefined} value */
const time = (value) => Date.parse(value ?? "") || 0;

/** @param {string | null | undefined} text */
const shortDetail = (text) => {
  const limpo = String(text ?? "").replace(/\s+/g, " ").trim();
  if (!limpo) return null;
  return limpo.length > MAX_DETAIL ? `${limpo.slice(0, MAX_DETAIL - 1)}…` : limpo;
};

/**
 * A execução do GitHub em curso: pedida e ainda sem aparecer, rodando, ou
 * concluída esperando a pasta confirmar.
 *
 * @param {{ status?: string, runUrl?: string | null }} run
 * @returns {ActiveExecution["state"]}
 */
const githubState = (run) => {
  if (run.status === "success") return "confirming";
  return run.runUrl ? "running" : "waiting-github";
};

/**
 * O que está em curso agora.
 *
 * Da área de aprovação e do Lovable vale o site mais recente de cada
 * projeto, como no cartão: um site substituído pode ter ficado com um estado
 * velho que ninguém mais confere.
 *
 * @param {{
 *   publications: Array<Record<string, any>>,
 *   generations: Record<string, Array<Record<string, any>>>,
 *   claudeQueue?: Record<string, any> | null,
 * }} input
 * @returns {ActiveExecution[]}
 */
export function activeExecutions({ publications, generations, claudeQueue = null }) {
  /** @type {ActiveExecution[]} */
  const lista = [];
  /** @param {Partial<ActiveExecution> & Pick<ActiveExecution, "id" | "kind" | "state">} item */
  const add = (item) =>
    lista.push({
      projectId: null,
      repoFullName: null,
      target: null,
      startedAt: null,
      runUrl: null,
      event: null,
      progress: null,
      by: null,
      claude: null,
      current: null,
      ...item,
    });

  for (const publicacao of publications) {
    const run = publicacao.lastRun;
    if (run?.status !== "pending") continue;
    add({
      id: `publicacao:${publicacao.repoFullName}`,
      kind: "publicacao",
      state: githubState(run),
      repoFullName: publicacao.repoFullName,
      target: publicacao.domain ?? null,
      startedAt: run.at ?? null,
      runUrl: run.runUrl ?? null,
      event: run.event ?? null,
      progress: run.progress ?? null,
    });
  }

  for (const [projectId, sites] of Object.entries(generations)) {
    const site = sites.at(-1);
    if (!site) continue;
    const area = site.devArea;
    if (area?.state === "publishing") {
      const run = area.lastRun ?? {};
      add({
        id: `area:${projectId}:${site.id}`,
        kind: "area",
        state: githubState(run),
        projectId,
        repoFullName: area.repoFullName ?? null,
        target: area.url ?? null,
        startedAt: run.at ?? area.configuredAt ?? null,
        runUrl: run.runUrl ?? null,
        event: run.event ?? null,
        progress: run.status === "pending" ? (run.progress ?? null) : null,
        by: area.configuredBy ?? null,
      });
    }
    if (site.agentState === "running" || site.agentState === "awaiting") {
      add({
        id: `lovable:${projectId}:${site.id}`,
        kind: "lovable",
        state: site.agentState === "awaiting" ? "awaiting" : "running",
        projectId,
        startedAt: site.agentActivity?.startedAt ?? site.createdAt ?? null,
        current: site.agentActivity?.current ?? null,
      });
    }
  }

  const fila = claudeQueue ?? null;
  if (fila) {
    const rodando = fila.runningAll ?? (fila.running ? [fila.running] : []);
    /**
     * @param {Record<string, any>} item
     * @param {ActiveExecution["state"]} state
     * @param {number | null} position
     */
    const doClaude = (item, state, position) =>
      add({
        id: `claude:${item.id}`,
        kind: "claude",
        state,
        projectId: item.projectId ?? null,
        // Na fila, o relógio conta a espera; rodando, a execução.
        startedAt: state === "running" ? (item.inicio ?? item.criadoEm ?? null) : (item.criadoEm ?? null),
        by: item.por ?? null,
        claude: {
          tipo: item.tipo,
          etapa: item.etapa ?? null,
          position,
          chained: item.encadeado === true,
        },
      });
    for (const item of rodando) doClaude(item, "running", null);
    (fila.waiting ?? []).forEach((item, indice) => doClaude(item, "queued", indice + 1));
    for (const item of fila.interrupted ?? []) doClaude(item, "interrupted", null);
  }

  return lista;
}

const CLAUDE_RESULTS = /** @type {const} */ ({
  sucesso: "success",
  falha: "failure",
  cancelada: "cancelled",
  interrompida: "interrupted",
  aguardando_aprovacao: "awaiting-approval",
});

const GITHUB_RESULTS = /** @type {const} */ ({
  success: "success",
  failure: "failure",
  unknown: "not-started",
});

/**
 * O que terminou, da mais recente para a mais antiga: as execuções do GitHub
 * que o painel acompanhou (`store/run-history.js`) e as do Claude.
 *
 * @param {{
 *   runHistory: Array<import("../store/run-history.js").RunHistoryEntry>,
 *   claudeRuns: Array<Record<string, any>>,
 *   limit?: number,
 * }} input
 * @returns {FinishedExecution[]}
 */
export function executionHistory({ runHistory, claudeRuns, limit = MAX_HISTORY }) {
  /** @type {FinishedExecution[]} */
  const lista = [];

  for (const item of runHistory) {
    const result = GITHUB_RESULTS[item.status];
    if (!result) continue;
    const duracao = item.finishedAt ? time(item.finishedAt) - time(item.startedAt) : null;
    lista.push({
      id: item.id,
      kind: item.kind,
      result,
      projectId: item.projectId ?? null,
      repoFullName: item.repoFullName,
      target: item.target ?? null,
      startedAt: item.startedAt,
      finishedAt: item.finishedAt ?? null,
      durationMs: duracao !== null && duracao >= 0 ? duracao : null,
      runUrl: item.runUrl ?? null,
      event: item.event ?? null,
      sha: item.sha ?? null,
      by: null,
      detail: shortDetail(item.detail),
      claude: null,
    });
  }

  for (const run of claudeRuns) {
    const result = CLAUDE_RESULTS[/** @type {keyof typeof CLAUDE_RESULTS} */ (run.status)];
    if (!result || !run.data) continue;
    const duracao = typeof run.duracao_ms === "number" && run.duracao_ms >= 0 ? run.duracao_ms : null;
    lista.push({
      id: `claude:${run.id}`,
      kind: "claude",
      result,
      projectId: run.projectId ?? null,
      repoFullName: null,
      target: run.slug ?? null,
      startedAt: run.data,
      finishedAt: duracao !== null ? new Date(time(run.data) + duracao).toISOString() : null,
      durationMs: duracao,
      runUrl: null,
      event: null,
      sha: null,
      by: run.por ?? null,
      // O motivo só importa quando não terminou bem.
      detail: result === "success" || result === "awaiting-approval" ? null : shortDetail(run.mensagem),
      claude: { tipo: run.tipo, etapa: run.etapa ?? null },
    });
  }

  return lista
    .sort((a, b) => time(b.finishedAt ?? b.startedAt) - time(a.finishedAt ?? a.startedAt))
    .slice(0, Math.max(0, limit));
}
