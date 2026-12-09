import { existsSync } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { claudeConfig, config } from "../config.js";
import { httpError, publicMessageOf } from "../http.js";
import { openSiteSource } from "../local/site-source.js";
import { localFileId, replaceFolder } from "../local/storage.js";
import { setLocalProjectCopy } from "../store/local-projects.js";
import { capturarSite, CopiaCancelada } from "./captura.js";
import { criarGuardaDeRede, enderecoDoSite } from "./rede.js";
import { compararComOOriginal } from "./verificacao.js";

/**
 * A cópia fiel de um site: o trabalho longo, fora do pedido HTTP.
 *
 * Pede-se a cópia, e ela roda aqui: captura (quando vem de um endereço), compara
 * com o original e só então troca a pasta `site/` do projeto. Até o fim, nada do
 * projeto muda: cancelar ou falhar deixa tudo como estava. Daí em diante o site é
 * um projeto como os outros: "Enviar ao GitHub", prévia, cliente e domínio.
 *
 * O estado mora no registro do projeto. O andamento (o que muda a cada arquivo)
 * fica só em memória: gravar no banco a cada arquivo não serviria para nada.
 *
 * Um site de cada vez, em todo o painel: o Chrome pesa, e o trabalho é sequencial
 * de propósito, para não martelar o servidor de quem está sendo copiado.
 */

/** @typedef {"running" | "done" | "failed" | "canceled" | "interrupted"} EstadoDaCopia */

const PASTA_DO_SITE = "site";
const PASTA_DAS_TELAS = "copia/telas";

/** @type {Map<string, { controle: AbortController, andamento: Record<string, any> }>} */
const emAndamento = new Map();

const NAVEGADORES = () => {
  const programas = [process.env.ProgramFiles, process.env["ProgramFiles(x86)"], process.env.LOCALAPPDATA].filter(Boolean);
  return [
    ...programas.flatMap((pasta) => [
      path.join(/** @type {string} */ (pasta), "Google", "Chrome", "Application", "chrome.exe"),
      path.join(/** @type {string} */ (pasta), "Microsoft", "Edge", "Application", "msedge.exe"),
    ]),
    "/usr/bin/google-chrome",
    "/usr/bin/google-chrome-stable",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
    "/usr/bin/microsoft-edge",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  ];
};

/** O Chrome ou o Edge desta máquina; o configurado para o motor Claude vem primeiro. */
export function acharNavegador() {
  const escolhido = claudeConfig().browserPath;
  if (escolhido && existsSync(escolhido)) return escolhido;
  return NAVEGADORES().find((caminho) => existsSync(caminho)) ?? null;
}

async function abrirNavegadorPadrao() {
  const executavel = acharNavegador();
  if (!executavel) {
    throw httpError(422, "A cópia precisa do Google Chrome ou do Microsoft Edge instalado na máquina do painel, e nenhum dos dois foi encontrado.");
  }
  // Carregado só aqui: é pesado, e a maior parte do tempo o painel não copia nada.
  const { chromium } = await import("playwright-core");
  return chromium.launch({ executablePath: executavel, headless: true });
}

/** O que os testes trocam: nenhum deles pode falar com a internet. */
let dependencias = {
  abrirNavegador: abrirNavegadorPadrao,
  permitirRedeLocal: false,
};

/** @param {Partial<typeof dependencias>} novas */
export function usarDependenciasDaCopia(novas) {
  dependencias = { ...dependencias, ...novas };
}

const pastaDeTrabalho = (projectId) => path.join(config.dataDir, "projetos", ".copias", projectId);

const paraOGravar = (copia) => {
  const { progress: _progress, ...resto } = copia;
  return resto;
};

/**
 * O estado da cópia de um projeto, como a tela e a lista recebem. Marcada como
 * rodando, mas sem trabalho na memória: o painel reiniciou no meio.
 *
 * @param {{ id: string, copy?: Record<string, any> | null }} projeto
 */
export function estadoDaCopia(projeto) {
  const copia = projeto.copy;
  if (!copia) return null;
  const trabalho = emAndamento.get(projeto.id);
  if (copia.state === "running" && !trabalho) return { ...copia, state: "interrupted" };
  return trabalho ? { ...copia, progress: trabalho.andamento } : copia;
}

/**
 * O estado com os endereços das telas comparadas, para a tela de resultado.
 * @param {{ id: string, copy?: Record<string, any> | null }} projeto
 */
export function detalheDaCopia(projeto) {
  const copia = estadoDaCopia(projeto);
  if (!copia?.report?.comparison?.telas) return copia;
  const imagem = (nome, tipo) => `/api/files/${encodeURIComponent(localFileId(projeto.id, `${PASTA_DAS_TELAS}/${nome}-${tipo}.jpg`))}/raw`;
  const comparison = {
    ...copia.report.comparison,
    telas: copia.report.comparison.telas.map((tela) => ({
      ...tela,
      imagens: { original: imagem(tela.nome, "original"), copia: imagem(tela.nome, "copia"), diferenca: imagem(tela.nome, "diferenca") },
    })),
  };
  return { ...copia, report: { ...copia.report, comparison } };
}

/**
 * O que a lista de projetos precisa saber, sem o relatório inteiro.
 * @param {{ id: string, copy?: Record<string, any> | null }} projeto
 */
export function resumoDaCopia(projeto) {
  const copia = estadoDaCopia(projeto);
  if (!copia) return null;
  return {
    state: copia.state,
    origin: copia.origin,
    url: copia.url ?? null,
    identical: copia.report?.comparison?.identica ?? null,
    fidelity: copia.report?.comparison?.fidelidade ?? null,
    forms: copia.report?.capture?.formularios?.length ?? 0,
  };
}

const lugarOcupado = () => {
  if (emAndamento.size) throw httpError(409, "Já há uma cópia em andamento. O painel copia um site de cada vez: aguarde terminar.");
};

/** @param {{ id: string, copy?: Record<string, any> | null }} projeto */
const assertLivre = (projeto) => {
  if (emAndamento.has(projeto.id)) throw httpError(409, "A cópia deste projeto já está em andamento.");
  lugarOcupado();
};

/**
 * Roda o trabalho em segundo plano e cuida de tudo o que acontece em volta:
 * pasta temporária, navegador, estado final e cancelamento.
 */
function rodar(projectId, inicial, trabalho, aoTerminar) {
  const controle = new AbortController();
  const andamento = { fase: "inicio", paginas: 0, arquivos: 0, bytes: 0, atual: null };
  emAndamento.set(projectId, { controle, andamento });

  const concluir = async (fim) => {
    const final = { ...inicial, ...fim, finishedAt: new Date().toISOString() };
    await setLocalProjectCopy(projectId, paraOGravar(final)).catch((erro) => {
      console.error(`[copia] ${projectId}: não gravou o resultado:`, erro?.message ?? erro);
    });
  };

  void (async () => {
    const pasta = pastaDeTrabalho(projectId);
    let navegador = null;
    try {
      await fs.rm(pasta, { recursive: true, force: true, maxRetries: 3 });
      await fs.mkdir(pasta, { recursive: true });
      navegador = await dependencias.abrirNavegador();
      const report = await trabalho({ pasta, navegador, controle, andamento });
      await concluir({ state: "done", error: null, report });
      console.log(`[copia] ${projectId}: pronta.`);
    } catch (/** @type {any} */ erro) {
      if (erro instanceof CopiaCancelada || controle.signal.aborted) {
        await concluir({ state: "canceled", error: null });
      } else {
        console.warn(`[copia] ${projectId}:`, erro?.message ?? erro);
        await concluir({ state: "failed", error: publicMessageOf(erro, erro?.status ?? 500) });
      }
    } finally {
      await navegador?.close().catch(() => undefined);
      await fs.rm(pasta, { recursive: true, force: true, maxRetries: 3 }).catch(() => undefined);
      emAndamento.delete(projectId);
      aoTerminar?.();
    }
  })();
}

/** A comparação é a prova, não o trabalho: uma falha nela não joga a cópia fora. */
async function compararSemDerrubar(params) {
  try {
    return await compararComOOriginal({ ...params, aoCancelar: () => new CopiaCancelada() });
  } catch (/** @type {any} */ erro) {
    if (erro instanceof CopiaCancelada) throw erro;
    console.warn("[copia] a comparação falhou:", erro?.message ?? erro);
    return { erro: "Não foi possível comparar a cópia com o original. Abra a prévia e confira à mão." };
  }
}

/**
 * Copia um site a partir do endereço.
 *
 * @param {{ id: string, copy?: Record<string, any> | null }} projeto
 * @param {{ url: unknown, signature?: boolean, by?: string | null }} pedido
 * @param {() => void} [aoTerminar] chamada no fim, com sucesso ou não
 */
export async function copiarPorEndereco(projeto, { url, signature = false, by = null }, aoTerminar) {
  const { permitirRedeLocal } = dependencias;
  const inicio = enderecoDoSite(url, { permitirRedeLocal });
  assertLivre(projeto);
  const guarda = criarGuardaDeRede({ permitirRedeLocal });
  if (!(await guarda.hostPermitido(inicio.hostname))) {
    throw httpError(422, `Não foi possível encontrar ${inicio.hostname} na internet. Confira o endereço.`);
  }
  assertLivre(projeto);

  const inicial = {
    origin: "url",
    url: inicio.href,
    signature: signature === true,
    state: "running",
    startedAt: new Date().toISOString(),
    finishedAt: null,
    by,
    error: null,
    report: null,
  };
  await setLocalProjectCopy(projeto.id, inicial);

  rodar(
    projeto.id,
    inicial,
    async ({ pasta, navegador, controle, andamento }) => {
      const captura = await capturarSite({
        inicio,
        pastaDeTrabalho: pasta,
        navegador,
        guarda,
        sinal: controle.signal,
        aoProgredir: (progresso) => Object.assign(andamento, progresso),
      });
      andamento.fase = "comparar";
      const pastaDeTelas = path.join(pasta, "telas");
      const comparison = await compararSemDerrubar({
        navegador,
        pastaDoSite: captura.pastaDoSite,
        paginas: captura.paginas,
        hosts: captura.hosts,
        guarda,
        pastaDeTelas,
        sinal: controle.signal,
        aoProgredir: (atual) => {
          andamento.atual = atual;
        },
      });

      if (controle.signal.aborted) throw new CopiaCancelada();
      // O site antes das telas: é o resultado, e as telas só o explicam.
      await replaceFolder(projeto.id, PASTA_DO_SITE, captura.pastaDoSite);
      await fs.access(pastaDeTelas).then(
        () => replaceFolder(projeto.id, PASTA_DAS_TELAS, pastaDeTelas),
        () => undefined,
      );
      return { capture: captura.relatorio, comparison };
    },
    aoTerminar,
  );
}

/** As páginas de um site em disco, com o endereço de cada uma no original. A entrada vem primeiro. */
function paginasDoSite(arquivos, base) {
  return arquivos
    .filter((arquivo) => /\.html?$/i.test(arquivo))
    .sort((a, b) => Number(b === "index.html") - Number(a === "index.html") || a.split("/").length - b.split("/").length || a.localeCompare(b))
    .map((arquivo) => ({ arquivo, endereco: new URL(arquivo.replace(/(^|\/)index\.html?$/i, "$1"), base).href }));
}

/**
 * Registra como cópia o site enviado em arquivos. Com o endereço do original,
 * compara os dois; sem ele, só confere se há um site publicável ali.
 *
 * @param {{ id: string, copy?: Record<string, any> | null }} projeto
 * @param {{ sourcePath: string, url?: unknown, signature?: boolean, by?: string | null }} pedido
 * @param {() => void} [aoTerminar]
 */
export async function copiarPorArquivos(projeto, { sourcePath, url, signature = false, by = null }, aoTerminar) {
  const { permitirRedeLocal } = dependencias;
  const origem = url ? enderecoDoSite(url, { permitirRedeLocal }) : null;
  assertLivre(projeto);
  // Recusa aqui, com a mensagem certa, o que não é um site publicável.
  const fonte = await openSiteSource(projeto.id, sourcePath);

  const base = {
    origin: "files",
    url: origem?.href ?? null,
    sourcePath,
    signature: signature === true,
    startedAt: new Date().toISOString(),
    by,
    error: null,
  };
  const capture = { arquivos: fonte.files.length, bytes: fonte.totalBytes, kind: fonte.kind, ignorados: fonte.skipped, avisos: fonte.warnings };

  // Com build, o site só existe depois do GitHub: não há o que abrir para comparar aqui.
  if (!origem || fonte.kind !== "static") {
    const copia = {
      ...base,
      state: "done",
      finishedAt: new Date().toISOString(),
      report: { capture, comparison: null, comparacaoIndisponivel: origem ? "build" : "sem-endereco" },
    };
    await setLocalProjectCopy(projeto.id, copia);
    aoTerminar?.();
    return;
  }

  const inicial = { ...base, state: "running", finishedAt: null, report: null };
  await setLocalProjectCopy(projeto.id, inicial);

  rodar(
    projeto.id,
    inicial,
    async ({ pasta, navegador, controle, andamento }) => {
      andamento.fase = "comparar";
      const pastaDoSite = path.join(pasta, "site");
      /* eslint-disable no-await-in-loop -- um arquivo de cada vez: o `.zip` é lido em sequência */
      for (const arquivo of fonte.files) {
        const destino = path.join(pastaDoSite, ...arquivo.path.split("/"));
        await fs.mkdir(path.dirname(destino), { recursive: true });
        await fs.writeFile(destino, await arquivo.read());
      }
      /* eslint-enable no-await-in-loop */
      const guarda = criarGuardaDeRede({ permitirRedeLocal });
      const pastaDeTelas = path.join(pasta, "telas");
      const comparison = await compararSemDerrubar({
        navegador,
        pastaDoSite,
        paginas: paginasDoSite(fonte.files.map((arquivo) => arquivo.path), origem),
        hosts: [origem.hostname],
        guarda,
        pastaDeTelas,
        sinal: controle.signal,
        aoProgredir: (atual) => {
          andamento.atual = atual;
        },
      });
      if (controle.signal.aborted) throw new CopiaCancelada();
      await fs.access(pastaDeTelas).then(
        () => replaceFolder(projeto.id, PASTA_DAS_TELAS, pastaDeTelas),
        () => undefined,
      );
      return { capture, comparison };
    },
    aoTerminar,
  );
}

/** @param {string} projectId @returns {boolean} se havia o que cancelar */
export function cancelarCopia(projectId) {
  const trabalho = emAndamento.get(projectId);
  if (!trabalho) return false;
  trabalho.controle.abort();
  return true;
}

/** Espera a cópia em andamento acabar. Para os testes e para o encerramento do painel. */
export async function aguardarCopias(limiteMs = 120_000) {
  const fim = Date.now() + limiteMs;
  /* eslint-disable no-await-in-loop -- é uma espera */
  while (emAndamento.size && Date.now() < fim) await new Promise((pronto) => setTimeout(pronto, 50));
  /* eslint-enable no-await-in-loop */
}
