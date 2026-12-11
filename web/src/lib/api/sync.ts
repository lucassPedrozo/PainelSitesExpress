import { get, send } from "./http";

/** O resultado de uma sincronização dos projetos do painel entre PCs (servidor: `sync/servico.js`). */
export type SyncResult = {
  ok: boolean;
  iniciadoEm: string;
  terminadoEm: string;
  por: string | null;
  projetosRecebidos: number;
  projetosEnviados: number;
  projetosExcluidos: number;
  arquivosRecebidos: number;
  arquivosEnviados: number;
  arquivosExcluidos: number;
  conflitos: number;
  ignorados: Array<{ caminho: string; motivo: string }>;
  erro?: string;
};

export type SyncStatus = {
  /** `false` sem `PANEL_SYNC_REPO` no .env: a tela não mostra nada. */
  ligada: boolean;
  motivo: string | null;
  repo: string | null;
  minutos: number;
  rodando: boolean;
  ultima: SyncResult | null;
};

export const fetchSync = () => get<SyncStatus>("/api/sync");

/** Sincroniza agora; a primeira vez cria o repositório de dados, se faltar. */
export const runSync = () => send<SyncStatus & { resultado: SyncResult }>("POST", "/api/sync");
