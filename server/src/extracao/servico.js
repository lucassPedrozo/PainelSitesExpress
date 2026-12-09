import fs from "node:fs/promises";
import path from "node:path";
import { config } from "../config.js";
import { acharNavegador } from "../copia/servico.js";
import { criarGuardaDeRede, enderecoDoSite } from "../copia/rede.js";
import { httpError, publicMessageOf } from "../http.js";
import { localFileId, replaceFolder } from "../local/storage.js";
import { setLocalProjectExtraction } from "../store/local-projects.js";
import { ExtracaoCancelada, extrairSite, LIMITES_DA_EXTRACAO, PASTA_DO_CONTEUDO } from "./extracao.js";

/**
 * A extração de conteúdo de um site: o trabalho longo, fora do pedido HTTP.
 *
 * Pede-se a extração, e ela roda aqui. Só no fim a pasta `conteudo-do-site/` do
 * projeto é trocada pela nova: cancelar ou falhar deixa o projeto como estava.
 * Daí em diante o conteúdo é material do projeto como qualquer outro — o motor
 * Claude o lê no briefing e na geração, e ele aparece em "Arquivos".
 *
 * O estado mora no registro do projeto; o andamento, só em memória. Uma
 * extração de cada vez, em todo o painel: o Chrome pesa, e a leitura é
 * sequencial de propósito, para não martelar o site de ninguém.
 */

/** @typedef {"running" | "done" | "failed" | "canceled" | "interrupted"} EstadoDaExtracao */

/** @type {Map<string, { controle: AbortController, andamento: Record<string, any> }>} */
const emAndamento = new Map();

async function abrirNavegadorPadrao() {
  const executavel = acharNavegador();
  if (!executavel) {
    throw httpError(422, "A extração precisa do Google Chrome ou do Microsoft Edge instalado na máquina do painel, e nenhum dos dois foi encontrado.");
  }
  // Carregado só aqui: é pesado, e a maior parte do tempo o painel não extrai nada.
  const { chromium } = await import("playwright-core");
  return chromium.launch({ executablePath: executavel, headless: true });
}

/** O que os testes trocam: nenhum deles pode falar com a internet. */
let dependencias = {
  abrirNavegador: abrirNavegadorPadrao,
  permitirRedeLocal: false,
  /** @type {Partial<typeof LIMITES_DA_EXTRACAO> | null} */
  limites: null,
};

/** @param {Partial<typeof dependencias>} novas */
export function usarDependenciasDaExtracao(novas) {
  dependencias = { ...dependencias, ...novas };
}

const pastaDeTrabalho = (projectId) => path.join(config.dataDir, "projetos", ".extracoes", projectId);

/**
 * O estado da extração de um projeto, como a tela recebe. Marcada como rodando
 * mas sem trabalho na memória: o painel reiniciou no meio.
 *
 * @param {{ id: string, extraction?: Record<string, any> | null }} projeto
 */
export function estadoDaExtracao(projeto) {
  const extracao = projeto.extraction;
  if (!extracao) return null;
  const trabalho = emAndamento.get(projeto.id);
  if (extracao.state === "running" && !trabalho) return { ...extracao, state: "interrupted" };
  return trabalho ? { ...extracao, progress: trabalho.andamento } : extracao;
}

/**
 * O estado com os endereços das fotos de amostra, para a tela de resultado.
 * @param {{ id: string, extraction?: Record<string, any> | null }} projeto
 */
export function detalheDaExtracao(projeto) {
  const extracao = estadoDaExtracao(projeto);
  if (!extracao?.report) return extracao;
  const arquivo = (caminho) => `/api/files/${encodeURIComponent(localFileId(projeto.id, `${PASTA_DO_CONTEUDO}/${caminho}`))}`;
  return {
    ...extracao,
    folder: PASTA_DO_CONTEUDO,
    samples: (extracao.report.amostras ?? []).map((nome) => ({ name: nome, thumbnail: `${arquivo(`imagens/${nome}`)}/thumbnail` })),
    logo: extracao.report.logo ? { name: extracao.report.logo, thumbnail: `${arquivo(`imagens/${extracao.report.logo}`)}/thumbnail` } : null,
  };
}

/**
 * O que a lista de projetos precisa saber, sem o relatório inteiro.
 * @param {{ id: string, extraction?: Record<string, any> | null }} projeto
 */
export function resumoDaExtracao(projeto) {
  const extracao = estadoDaExtracao(projeto);
  if (!extracao) return null;
  return {
    state: extracao.state,
    url: extracao.url ?? null,
    pages: extracao.report?.paginas?.length ?? null,
    images: extracao.report?.imagens ?? null,
  };
}

/** @param {{ id: string }} projeto */
const assertLivre = (projeto) => {
  if (emAndamento.has(projeto.id)) throw httpError(409, "A extração deste projeto já está em andamento.");
  if (emAndamento.size) {
    throw httpError(409, "Já há uma extração em andamento. O painel lê um site de cada vez: aguarde terminar.");
  }
};

/**
 * Extrai o conteúdo de um site para o projeto, em segundo plano.
 *
 * @param {{ id: string, extraction?: Record<string, any> | null }} projeto
 * @param {{ url: unknown, by?: string | null }} pedido
 * @param {() => void} [aoTerminar] chamada no fim, com sucesso ou não
 */
export async function extrairPorEndereco(projeto, { url, by = null }, aoTerminar) {
  const { permitirRedeLocal } = dependencias;
  const inicio = enderecoDoSite(url, { permitirRedeLocal });
  assertLivre(projeto);
  const guarda = criarGuardaDeRede({ permitirRedeLocal });
  if (!(await guarda.hostPermitido(inicio.hostname))) {
    throw httpError(422, `Não foi possível encontrar ${inicio.hostname} na internet. Confira o endereço.`);
  }
  assertLivre(projeto);

  const inicial = {
    url: inicio.href,
    state: "running",
    startedAt: new Date().toISOString(),
    finishedAt: null,
    by,
    error: null,
    report: null,
  };
  await setLocalProjectExtraction(projeto.id, inicial);

  const controle = new AbortController();
  const andamento = { fase: "inicio", paginas: 0, imagens: 0, atual: null };
  emAndamento.set(projeto.id, { controle, andamento });

  const concluir = async (fim) => {
    const { progress: _progress, ...final } = { ...inicial, ...fim, finishedAt: new Date().toISOString() };
    await setLocalProjectExtraction(projeto.id, final).catch((erro) => {
      console.error(`[extracao] ${projeto.id}: não gravou o resultado:`, erro?.message ?? erro);
    });
  };

  void (async () => {
    const pasta = pastaDeTrabalho(projeto.id);
    let navegador = null;
    try {
      await fs.rm(pasta, { recursive: true, force: true, maxRetries: 3 });
      await fs.mkdir(pasta, { recursive: true });
      navegador = await dependencias.abrirNavegador();
      const { pasta: conteudo, relatorio } = await extrairSite({
        inicio,
        pastaDeTrabalho: pasta,
        navegador,
        guarda,
        sinal: controle.signal,
        aoProgredir: (progresso) => Object.assign(andamento, progresso),
        limites: { ...LIMITES_DA_EXTRACAO, ...dependencias.limites },
      });
      if (controle.signal.aborted) throw new ExtracaoCancelada();
      await replaceFolder(projeto.id, PASTA_DO_CONTEUDO, conteudo);
      await concluir({ state: "done", error: null, report: relatorio });
      console.log(`[extracao] ${projeto.id}: ${relatorio.paginas.length} páginas, ${relatorio.imagens} imagens.`);
    } catch (/** @type {any} */ erro) {
      if (erro instanceof ExtracaoCancelada || controle.signal.aborted) {
        await concluir({ state: "canceled", error: null });
      } else {
        console.warn(`[extracao] ${projeto.id}:`, erro?.message ?? erro);
        await concluir({ state: "failed", error: publicMessageOf(erro, erro?.status ?? 500) });
      }
    } finally {
      await navegador?.close().catch(() => undefined);
      await fs.rm(pasta, { recursive: true, force: true, maxRetries: 3 }).catch(() => undefined);
      emAndamento.delete(projeto.id);
      aoTerminar?.();
    }
  })();
}

/** @param {string} projectId @returns {boolean} se havia o que cancelar */
export function cancelarExtracao(projectId) {
  const trabalho = emAndamento.get(projectId);
  if (!trabalho) return false;
  trabalho.controle.abort();
  return true;
}

/** Espera a extração em andamento acabar. Para os testes. */
export async function aguardarExtracoes(limiteMs = 120_000) {
  const fim = Date.now() + limiteMs;
  /* eslint-disable no-await-in-loop -- é uma espera */
  while (emAndamento.size && Date.now() < fim) await new Promise((pronto) => setTimeout(pronto, 50));
  /* eslint-enable no-await-in-loop */
}
