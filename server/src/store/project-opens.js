import { flush, read } from "./db.js";

/* ------------------------------------------------------------------ *
 * Quem já abriu cada projeto
 *
 * Projeto que chegou e ninguém abriu ainda é "novo": a lista marca com uma
 * bolinha até a primeira pessoa da equipe abri-lo. Vale para todos — abrir
 * uma vez apaga a marca para a equipe inteira.
 *
 * `since` é quando o painel começou a contar. O que chegou antes já era
 * conhecido da equipe; sem esse corte, a primeira leitura depois desta
 * versão acenderia a bolinha em todas as coletas da história.
 * ------------------------------------------------------------------ */

/**
 * @typedef {{ since: string, projects: Record<string, { at: string, by: string | null }> }} ProjectOpens
 */

/** @returns {Promise<ProjectOpens>} */
export async function listProjectOpens() {
  const { opened } = await read();
  return opened;
}

/**
 * Novo: chegou depois que o painel começou a contar, e ninguém abriu.
 * `createdTime` é o da pasta (ou do projeto do painel), não a data corrigida
 * à mão — o que importa é quando ele apareceu aqui.
 *
 * @param {string} projectId
 * @param {string | null | undefined} createdTime
 * @param {ProjectOpens} opens
 */
export function isNewProject(projectId, createdTime, opens) {
  if (opens.projects[projectId]) return false;
  const chegada = Date.parse(String(createdTime ?? ""));
  return Number.isFinite(chegada) && chegada >= Date.parse(opens.since);
}

/**
 * Marca o projeto como aberto. Só a primeira abertura fica: as seguintes
 * não gravam nada.
 *
 * @param {string} projectId
 * @param {{ by?: string | null, now?: Date }} [options]
 */
export async function markProjectOpened(projectId, { by = null, now = new Date() } = {}) {
  const data = await read();
  const atual = data.opened.projects[projectId];
  if (atual) return atual;
  const registro = { at: now.toISOString(), by: by ?? null };
  data.opened.projects[projectId] = registro;
  await flush();
  return registro;
}
