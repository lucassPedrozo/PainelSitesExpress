/**
 * A cotação do dólar que converte a estimativa de custo do Claude Code (em
 * dólar, a preço de API) para reais.
 *
 * Com um valor fixo nas Configurações, vale ele. Sem, o painel busca a
 * cotação na AwesomeAPI (pública, sem chave, ao vivo no horário do mercado) e
 * a guarda por uma hora — num dia de disparada, como o de 26/10/2026 (+12%),
 * meio dia de cache deixava o real defasado. Se a busca falhar, continua com
 * a última que deu certo; sem nenhuma, a tela mostra só o dólar.
 */

const FONTE = "https://economia.awesomeapi.com.br/json/last/USD-BRL";
const VALIDADE_MS = 60 * 60_000;
/** Depois de uma falha, quanto esperar até tentar de novo. */
const ESPERA_DEPOIS_DE_FALHA_MS = 30 * 60_000;
const TEMPO_LIMITE_MS = 5_000;

/** Um valor de cotação plausível: nem zero, nem um engano de vírgula. */
const plausivel = (valor) => Number.isFinite(valor) && valor > 0.5 && valor < 50;

/**
 * Lê o valor fixo das Configurações ("5,40" ou "5.40"). `null` quando vazio
 * ou fora do plausível.
 *
 * @param {string | undefined} texto
 */
export function cotacaoFixa(texto) {
  const limpo = String(texto ?? "").trim().replace(",", ".");
  if (!limpo) return null;
  const valor = Number(limpo);
  return plausivel(valor) ? valor : null;
}

/**
 * @typedef {{ brlPerUsd: number, source: "settings" | "awesomeapi", at: string }} Cotacao
 *   `at`: quando a cotação foi tomada (a da fonte, para a do dia).
 */

/**
 * @param {{
 *   fixa?: () => string | undefined,
 *   fetchImpl?: typeof fetch,
 *   agora?: () => number,
 * }} [deps]
 * @returns {() => Promise<Cotacao | null>}
 */
export function criarCotacao({
  fixa = () => process.env.CLAUDE_USD_BRL,
  fetchImpl = (...args) => fetch(...args),
  agora = () => Date.now(),
} = {}) {
  /** @type {(Cotacao & { buscadaEm: number }) | null} */
  let guardada = null;
  /** @type {number | null} */
  let falhouEm = null;
  /** @type {Promise<void> | null} */
  let buscando = null;

  async function buscar() {
    try {
      const resposta = await fetchImpl(FONTE, { signal: AbortSignal.timeout(TEMPO_LIMITE_MS) });
      if (!resposta.ok) throw new Error(`HTTP ${resposta.status}`);
      /** @type {{ USDBRL?: { bid?: unknown, timestamp?: unknown } } | null} */
      const corpo = await resposta.json();
      const valor = Number(corpo?.USDBRL?.bid);
      if (!plausivel(valor)) throw new Error("cotação fora do esperado");
      const segundos = Number(corpo?.USDBRL?.timestamp);
      guardada = {
        brlPerUsd: valor,
        source: "awesomeapi",
        at: Number.isFinite(segundos) && segundos > 0 ? new Date(segundos * 1000).toISOString() : new Date(agora()).toISOString(),
        buscadaEm: agora(),
      };
    } catch (/** @type {any} */ erro) {
      falhouEm = agora();
      console.warn(`[claude] não foi possível buscar a cotação do dólar: ${erro?.message ?? erro}`);
    }
  }

  return async function cotacao() {
    const valorFixo = cotacaoFixa(fixa());
    if (valorFixo !== null) return { brlPerUsd: valorFixo, source: "settings", at: new Date(agora()).toISOString() };

    const vencida = !guardada || agora() - guardada.buscadaEm > VALIDADE_MS;
    const podeTentar = falhouEm === null || agora() - falhouEm > ESPERA_DEPOIS_DE_FALHA_MS;
    if (vencida && podeTentar) {
      // Quem chega durante a busca espera a mesma.
      buscando ??= buscar().finally(() => {
        buscando = null;
      });
      await buscando;
    }
    if (!guardada) return null;
    const { buscadaEm: _, ...publica } = guardada;
    return publica;
  };
}
