import { QueryClient } from "@tanstack/react-query";
import { ApiError } from "@/lib/api/errors";

/**
 * Cache das leituras da API.
 *
 * Cada tela buscava os próprios dados dentro de um `useEffect`, com o seu par
 * de estados de carregando/erro. Isso custava três coisas: a mesma resposta
 * era buscada de novo a cada abertura de diálogo, duas telas pediam a mesma
 * coisa ao mesmo tempo, e o "recarregar depois de salvar" dependia de cada
 * componente lembrar de avisar os outros. Agora as leituras têm chave, cache e
 * invalidação; as escritas continuam sendo chamadas diretas de `lib/api/`.
 */

/** Chaves do cache, num lugar só — é por elas que a invalidação acontece. */
export const queryKeys = {
  /** Porteiro: se o painel pede chave e se este navegador já tem sessão. */
  gate: ["gate"],
  me: ["me"],
  projects: ["projects"],
  tags: ["tags"],
  /** A sincronização dos projetos do painel entre PCs. */
  sync: ["sync"],
  accessKeys: ["access-keys"],
  folderFiles: (folderId: string) => ["folder-files", folderId],
  archive: (fileId: string) => ["archive", fileId],
  brief: (projectId: string) => ["brief", projectId],
  siteSources: (projectId: string) => ["site-sources", projectId],
  siteCopy: (projectId: string) => ["site-copy", projectId],
  siteExtraction: (projectId: string) => ["site-extraction", projectId],
  buildPackage: (projectId: string) => ["build-package", projectId],
  claudeStatus: ["claude", "status"],
  claudeProject: (projectId: string) => ["claude", "project", projectId],
  claudeMaterial: (projectId: string) => ["claude", "material", projectId],
  claudeUsage: (projectId: string) => ["claude", "usage", projectId],
  /** O gasto de todos os projetos no mês: sob "claude", relido a cada passo de uma execução. */
  claudeUsageSince: (desde: string) => ["claude", "usage-since", desde],
  claudeOptions: (projectId: string) => ["claude", "options", projectId],
  /** Os arquivos do projeto para os ajustes: sob "claude", relidos depois de cada pedido (os novos deixam de ser). */
  claudeProjectFiles: (projectId: string) => ["claude", "project-files", projectId],
  claudePushPlan: (projectId: string) => ["claude", "push-plan", projectId],
  claudeAdoptPlan: (projectId: string) => ["claude", "adopt-plan", projectId],
  // Sob o prefixo "claude": as telas do motor o invalidam a cada passo de uma execução.
  repoEdits: (projectId: string) => ["claude", "repo-edits", projectId],
  repoVersion: (projectId: string) => ["repo-version", projectId],
  lovableStatus: ["lovable", "status"],
  lovableWorkspaces: ["lovable", "workspaces"],
  stockImagesStatus: ["images", "status"],
  assistantStatus: ["assistant", "status"],
  shortlinkStatus: ["shortlinks", "status"],
  deployStatus: ["deploy", "status"],
  deploySettings: ["deploy", "settings"],
  // Fora do prefixo "deploy": salvar a publicação não muda o DNS do cliente.
  domainDns: (domain: string) => ["dns", domain],
  settings: ["settings"],
  // Fora do prefixo "claude": as telas do motor invalidam esse prefixo a cada
  // passo de uma execução, e conferir o motor roda `claude --version`.
  claudeDiagnostics: ["settings-claude"],
  repositories: ["deploy", "repositories"],
  workflows: (repoFullName: string, branch: string) => [
    "deploy",
    "workflows",
    repoFullName,
    branch,
  ],
  runs: (repoFullName: string, branch: string, workflow: string) => [
    "deploy",
    "runs",
    repoFullName,
    branch,
    workflow,
  ],
  publications: ["deploy", "publications"],
  /** A tela Execuções: o que roda agora e o histórico, com quantas terminadas. */
  executions: (limit: number) => ["executions", limit],
} as const;

/**
 * Repetir só faz sentido em falha de rede. Um 4xx é resposta do servidor —
 * chave inválida, permissão que falta, id que não existe — e insistir nele
 * atrasaria a mensagem de erro sem mudar o resultado.
 */
const retry = (failureCount: number, error: unknown) => {
  if (error instanceof ApiError && error.status >= 400 && error.status < 500) {
    return false;
  }
  return failureCount < 2;
};

export const createQueryClient = () =>
  new QueryClient({
    defaultOptions: {
      queries: {
        retry,
        // O painel roda na máquina de quem usa, ao lado da API: revalidar a
        // cada foco de janela seria varrer o Drive à toa.
        refetchOnWindowFocus: false,
        staleTime: 30_000,
      },
      mutations: { retry: false },
    },
  });
