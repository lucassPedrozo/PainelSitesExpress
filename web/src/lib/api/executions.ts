import type { ClaudeRequestType } from "./claude";
import type { RunProgress } from "./projects";
import { get } from "./http";

/*
 * Execuções: o que roda agora e o que terminou por último, de todos os
 * sites — a publicação no domínio e a da área de aprovação (GitHub Actions),
 * os pedidos ao Claude e o agente do Lovable.
 */

export type ExecutionKind = "publicacao" | "area" | "claude" | "lovable";

/**
 * - `waiting-github`: o painel pediu e o GitHub ainda não mostrou a execução;
 * - `running`: rodando (no GitHub, no Claude ou no Lovable);
 * - `confirming`: o GitHub concluiu e o painel confere a versão na pasta;
 * - `queued`: na fila do Claude, esperando a vez;
 * - `interrupted`: um reinício do painel interrompeu; espera uma decisão;
 * - `awaiting`: o agente do Lovable parou esperando uma resposta.
 */
export type ActiveExecutionState = "waiting-github" | "running" | "confirming" | "queued" | "interrupted" | "awaiting";

export type ActiveExecution = {
  id: string;
  kind: ExecutionKind;
  state: ActiveExecutionState;
  projectId: string | null;
  repoFullName: string | null;
  /** O domínio da publicação ou o endereço da área de aprovação. */
  target: string | null;
  /** Rodando, o começo da execução; na fila, o pedido. */
  startedAt: string | null;
  runUrl: string | null;
  /** `push` ou `workflow_dispatch`, nas do GitHub. */
  event: string | null;
  progress: RunProgress | null;
  by: string | null;
  claude: { tipo: ClaudeRequestType; etapa: string | null; position: number | null; chained: boolean } | null;
  /** A última ação do agente do Lovable. */
  current: string | null;
};

export type ExecutionResult = "success" | "failure" | "not-started" | "cancelled" | "interrupted" | "awaiting-approval";

export type FinishedExecution = {
  id: string;
  kind: Exclude<ExecutionKind, "lovable">;
  result: ExecutionResult;
  projectId: string | null;
  repoFullName: string | null;
  /** O domínio, o endereço da área ou, no Claude, a pasta do site. */
  target: string | null;
  startedAt: string;
  finishedAt: string | null;
  durationMs: number | null;
  runUrl: string | null;
  event: string | null;
  sha: string | null;
  by: string | null;
  /** O motivo, quando não terminou bem. */
  detail: string | null;
  claude: { tipo: ClaudeRequestType; etapa: string | null } | null;
};

export type ExecutionsResponse = {
  active: ActiveExecution[];
  /** A fila do Claude voltou pausada de um reinício: nada dele roda até alguém retomar. */
  claudePaused: boolean;
  /** Da que terminou por último para trás. */
  history: FinishedExecution[];
  checkedAt: string;
};

export const getExecutions = (limit?: number) =>
  get<ExecutionsResponse>(`/api/executions${limit ? `?limit=${limit}` : ""}`);
