import path from "node:path";
import { config, runtimeConfig, syncConfig } from "../config.js";
import { createOrgRepository, getRepository } from "../deploy/github/git-data.js";
import { getGitHubConfig } from "../deploy/github/client.js";
import { criarGit } from "../engines/claude/edicao/git.js";
import { criarSincronizador } from "./servico.js";

/**
 * A sincronização do painel desta máquina: o repositório de dados da
 * organização, o token do GitHub de sempre e as pastas em `server/data/`.
 * A lógica mora em `servico.js`; aqui ela é ligada ao `.env`.
 */

/** Um clone ou envio de centenas de MB numa rede lenta passa dos 5 minutos de um site. */
const PRAZO_DE_REDE_MS = 30 * 60_000;

const espera = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** @returns {{ ligada: boolean, motivo: string | null, repo: string | null }} */
export function situacaoDaConfiguracao() {
  const { repo, repoInvalido } = syncConfig();
  const { githubToken, organization } = runtimeConfig();
  if (repoInvalido) return { ligada: false, repo: null, motivo: "PANEL_SYNC_REPO não é um nome de repositório válido." };
  if (!repo) return { ligada: false, repo: null, motivo: "Defina PANEL_SYNC_REPO no .env para ligar a sincronização." };
  if (!organization || !githubToken) {
    return { ligada: false, repo: null, motivo: "A sincronização usa GITHUB_TOKEN e GITHUB_ORG, que não estão definidos." };
  }
  return { ligada: true, repo: `${organization}/${repo}`, motivo: null };
}

/** O repositório de dados: precisa existir (ou ser criado por uma pessoa) e ser privado. */
export const repositorioDeDados = {
  async garantir({ criar }) {
    const situacao = situacaoDaConfiguracao();
    if (!situacao.ligada) throw new Error(situacao.motivo ?? "A sincronização não está configurada.");
    const { repo } = syncConfig();
    const { organization, githubToken } = runtimeConfig();
    const github = getGitHubConfig({ token: githubToken });

    let dados = await getRepository(github, { owner: organization, repo });
    if (!dados) {
      if (!criar) {
        throw new Error(`O repositório ${organization}/${repo} ainda não existe. Use “Sincronizar” no painel uma vez para criá-lo.`);
      }
      dados = await createOrgRepository(github, {
        organization,
        name: repo,
        isPrivate: true,
        description: "Dados do Painel Sites Express: projetos criados no painel e seus arquivos. Mantenha privado.",
      });
      // O GitHub leva alguns segundos para ter o primeiro commit clonável.
      await espera(4000);
    }
    if (dados.private !== true) {
      throw new Error(
        `${dados.full_name} é público. Material de cliente só vai para um repositório privado; nada foi enviado.`,
      );
    }
    return { nome: dados.full_name, branch: dados.default_branch || "main" };
  },
};

/** @type {ReturnType<typeof criarSincronizador> | null} */
let instancia = null;

export function sincronizador() {
  instancia ??= criarSincronizador({
    dir: path.join(config.dataDir, "sync"),
    projetosDir: path.join(config.dataDir, "projetos"),
    git: criarGit({ token: () => runtimeConfig().githubToken, prazoDeRede: PRAZO_DE_REDE_MS }),
    repositorio: repositorioDeDados,
  });
  return instancia;
}

/** Liga a sincronização periódica, se o `.env` a pede. Chamada na partida do painel. */
export function iniciarSincronizacao() {
  const situacao = situacaoDaConfiguracao();
  if (!situacao.ligada) return false;
  const { minutos } = syncConfig();
  sincronizador().iniciar({ minutos });
  console.log(
    minutos > 0
      ? `[sync] projetos do painel sincronizados com ${situacao.repo} a cada ${minutos} min.`
      : `[sync] sincronização com ${situacao.repo} só pelo botão (PANEL_SYNC_MINUTES=0).`,
  );
  return true;
}

/** Pede uma sincronização em breve (depois de criar, excluir ou enviar arquivos). Sem a configuração, não faz nada. */
export function agendarSincronizacao() {
  if (situacaoDaConfiguracao().ligada && syncConfig().minutos > 0) sincronizador().agendar();
}

/** O que a tela mostra: a configuração e o resultado da última sincronização. */
export async function situacao() {
  const configuracao = situacaoDaConfiguracao();
  if (!configuracao.ligada) return { ...configuracao, minutos: 0, rodando: false, ultima: null };
  return { ...configuracao, minutos: syncConfig().minutos, ...(await sincronizador().estado()) };
}
