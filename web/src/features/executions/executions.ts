import type {
  ActiveExecution,
  ActiveExecutionState,
  ClaudeRequestType,
  ExecutionKind,
  ExecutionResult,
  FinishedExecution,
  Project,
} from "@/lib/api";
import { projectIdentity, timeOf } from "@/lib/format";
import { requestLabels } from "@/features/claude/claude-text";
import { runStepText, runWaitingText } from "@/features/projects/project-progress";
import { claudeStageLabel } from "@/features/projects/project-status";

/*
 * As regras da tela Execuções: o nome de cada coisa, a ordem da lista e o
 * projeto de cada execução. O servidor manda o que sabe; o nome do projeto
 * vem da lista de projetos que a tela já tem.
 */

/** Esperando o GitHub iniciar há mais que isto: o GitHub está atrasado. */
export const SLOW_GITHUB_MS = 5 * 60_000;

export const kindLabels: Record<ExecutionKind, string> = {
  publicacao: "Publicação no domínio",
  area: "Área de aprovação",
  claude: "Claude",
  lovable: "Lovable",
};

/** O que a execução é, numa frase curta: "Publicação no domínio", "Claude · Ajuste". */
export function executionTitle(item: {
  kind: ExecutionKind;
  claude: { tipo: ClaudeRequestType } | null;
}): string {
  if (item.kind === "claude" && item.claude) return `Claude · ${requestLabels[item.claude.tipo] ?? item.claude.tipo}`;
  return kindLabels[item.kind];
}

/** O que a execução em curso está fazendo agora. */
export function activeStep(item: ActiveExecution): string {
  switch (item.state) {
    case "waiting-github":
      return runWaitingText(false);
    case "confirming":
      return "O GitHub concluiu · conferindo a versão na pasta…";
    case "queued":
      return item.claude?.position ? `Na fila do Claude · ${item.claude.position}º` : "Na fila do Claude";
    case "interrupted":
      return "Interrompida por um reinício do painel · retome ou descarte na fila do Claude";
    case "awaiting":
      return "Parado esperando uma resposta";
    case "running":
      break;
  }
  if (item.kind === "claude") {
    const etapa = claudeStageLabel(item.claude?.etapa);
    return etapa ? `Rodando · ${etapa}` : "Rodando";
  }
  if (item.kind === "lovable") return item.current ?? "Gerando no Lovable";
  return item.progress ? runStepText(item.progress) : runWaitingText(Boolean(item.runUrl));
}

/** A fração do job concluída, para a barra; `null` sem saber. */
export const activeFraction = (item: ActiveExecution): number | null =>
  item.state === "running" && item.progress?.total ? item.progress.done / item.progress.total : null;

/** Pedida ao GitHub há tempo demais sem que ele mostre a execução. */
export const isSlowGitHub = (item: ActiveExecution, now: number): boolean => {
  const inicio = timeOf(item.startedAt);
  return item.state === "waiting-github" && inicio !== null && now - inicio > SLOW_GITHUB_MS;
};

/** A ordem da lista: o que roda, o que espera o GitHub, o que confere, o que espera alguém, a fila. */
const STATE_ORDER: Record<ActiveExecutionState, number> = {
  running: 0,
  "waiting-github": 1,
  confirming: 2,
  awaiting: 3,
  queued: 4,
  interrupted: 5,
};

/** Na mesma situação, a que começou antes vem primeiro: é a que mais pode ter travado. */
export function sortActive(items: ActiveExecution[]): ActiveExecution[] {
  return [...items].sort(
    (a, b) =>
      STATE_ORDER[a.state] - STATE_ORDER[b.state] ||
      (a.claude?.position ?? 0) - (b.claude?.position ?? 0) ||
      (timeOf(a.startedAt) ?? 0) - (timeOf(b.startedAt) ?? 0),
  );
}

export type ResultTone = "success" | "failure" | "warning" | "info" | "neutral";

/** Como terminou, com as palavras da aba Claude e do Deploy. */
export const resultLabels: Record<ExecutionResult, { label: string; tone: ResultTone }> = {
  success: { label: "Concluída", tone: "success" },
  failure: { label: "Falhou", tone: "failure" },
  "not-started": { label: "Não iniciou", tone: "warning" },
  cancelled: { label: "Cancelada", tone: "neutral" },
  interrupted: { label: "Interrompida", tone: "warning" },
  "awaiting-approval": { label: "Esperando aprovação", tone: "info" },
};

/** O recorte do histórico: tudo, só as do GitHub, só as do Claude, só o que deu errado. */
export type HistoryFilter = "all" | "github" | "claude" | "problems";

const PROBLEMS: ReadonlySet<ExecutionResult> = new Set(["failure", "not-started", "interrupted"]);

export const matchesFilter = (item: FinishedExecution, filter: HistoryFilter): boolean =>
  filter === "all" ||
  (filter === "github" && (item.kind === "publicacao" || item.kind === "area")) ||
  (filter === "claude" && item.kind === "claude") ||
  (filter === "problems" && PROBLEMS.has(item.result));

/**
 * Por onde achar o projeto de uma execução: pelo id, quando o servidor sabe,
 * e pelo repositório — a publicação no domínio é gravada por repositório, não
 * por projeto.
 */
export type ProjectIndex = { byId: Map<string, Project>; byRepo: Map<string, Project> };

export function projectIndex(projects: Project[]): ProjectIndex {
  const byId = new Map(projects.map((project) => [project.id, project]));
  const byRepo = new Map<string, Project>();
  const ligar = (repo: string | null | undefined, project: Project) => {
    const chave = repo?.toLowerCase();
    if (chave && !byRepo.has(chave)) byRepo.set(chave, project);
  };
  // Primeiro as publicações: é por elas que o domínio pertence ao projeto.
  for (const project of projects) ligar(project.publication?.repoFullName, project);
  for (const project of projects) {
    for (const site of [...project.generations].reverse()) {
      ligar(site.devArea?.repoFullName, project);
      ligar(site.repoFullName, project);
    }
  }
  return { byId, byRepo };
}

export function projectOf(
  index: ProjectIndex,
  item: Pick<ActiveExecution, "projectId" | "repoFullName">,
): Project | null {
  return (
    (item.projectId ? index.byId.get(item.projectId) : undefined) ??
    (item.repoFullName ? index.byRepo.get(item.repoFullName.toLowerCase()) : undefined) ??
    null
  );
}

/**
 * Como a execução se chama na lista: o projeto, quando a tela o conhece; senão
 * o domínio ou o endereço, e por fim o repositório.
 */
export function executionName(
  project: Project | null,
  item: Pick<ActiveExecution, "target" | "repoFullName" | "kind">,
): string {
  if (project) return projectIdentity(project).label;
  if (item.target && item.kind !== "claude") return item.target.replace(/^https?:\/\//, "").replace(/\/$/, "");
  return item.repoFullName?.split("/").pop() ?? item.target ?? "Projeto não encontrado";
}
