import type { ClaudeExchange, ClaudeRequestType, ClaudeUsageEntry } from "@/lib/api";
import { requestLabels } from "@/features/claude/claude-text";

/**
 * As contas do consumo do Claude num projeto, para o Resumo: o total, os
 * tokens, os ajustes, o que cada tipo de pedido custou e o gasto dia a dia.
 *
 * Tudo parte da estimativa do Claude Code, em dólar e a preço de API — o
 * consumo de verdade sai da assinatura. Os reais são essa estimativa vezes a
 * cotação que o servidor manda (a fixada nas Configurações ou a do dia); sem
 * cotação, a tela fica no dólar.
 */

/** Os pedidos que mexem num site pronto: os ajustes do motor e os do repositório. */
const AJUSTES = new Set<string>(["ajuste", "edicao"]);

/** Até quantos dias o gráfico conta dia a dia; acima disso, semana a semana. */
const DIAS_NO_GRAFICO = 62;

const DIA_MS = 24 * 60 * 60_000;

export type UsageBucket = {
  /** O começo do dia (ou da semana), meia-noite no fuso de quem vê. */
  at: number;
  usd: number;
  runs: number;
  /** Os pedidos que rodaram nele, na língua de quem opera, sem repetir. */
  types: string[];
};

export type UsageByType = { type: string; label: string; runs: number; usd: number };

export type UsageSummary = {
  runs: number;
  /** Execuções que pararam com falha, cancelada ou interrompida. */
  unfinished: number;
  usd: number;
  /** `null` sem cotação. */
  brl: number | null;
  tokens: { total: number; input: number; output: number; cacheRead: number; cacheWrite: number };
  /** Execuções antigas sem a contagem de tokens: o total de tokens fica abaixo do real. */
  withoutTokens: number;
  /** Ajustes que terminaram bem, do motor e do repositório. */
  adjustments: number;
  /** O custo médio de um ajuste, contando também os que falharam (eles gastaram). */
  adjustmentAvgUsd: number | null;
  durationMs: number;
  byType: UsageByType[];
  bucket: "day" | "week";
  buckets: UsageBucket[];
  /** Os dias de maior gasto, do maior para o menor (até três, só os que gastaram). */
  topDays: UsageBucket[];
  first: string | null;
  last: string | null;
};

const labelOf = (type: string) => requestLabels[type as ClaudeRequestType] ?? type;

const inicioDoDia = (time: number) => {
  const data = new Date(time);
  return new Date(data.getFullYear(), data.getMonth(), data.getDate()).getTime();
};

/** A segunda-feira da semana, meia-noite. */
const inicioDaSemana = (time: number) => {
  const data = new Date(inicioDoDia(time));
  const recuo = (data.getDay() + 6) % 7;
  return new Date(data.getFullYear(), data.getMonth(), data.getDate() - recuo).getTime();
};

/** O dia seguinte, pelo calendário: um dia de horário de verão não tem 24 h. */
const proximo = (time: number, dias: number) => {
  const data = new Date(time);
  return new Date(data.getFullYear(), data.getMonth(), data.getDate() + dias).getTime();
};

export function summarizeUsage(entries: ClaudeUsageEntry[], exchange: ClaudeExchange | null, now: number): UsageSummary {
  const validas = entries.filter((entry) => Number.isFinite(Date.parse(entry.at)));
  const custo = (entry: ClaudeUsageEntry) => (typeof entry.costUsd === "number" && entry.costUsd > 0 ? entry.costUsd : 0);

  const tokens = { total: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
  let withoutTokens = 0;
  let usd = 0;
  let durationMs = 0;
  let unfinished = 0;
  let adjustments = 0;
  let ajustesUsd = 0;
  let ajustesRodados = 0;
  const porTipo = new Map<string, UsageByType>();

  for (const entry of validas) {
    usd += custo(entry);
    durationMs += entry.durationMs ?? 0;
    if (entry.status === "falha" || entry.status === "cancelada" || entry.status === "interrompida") unfinished += 1;
    if (entry.tokens) {
      tokens.input += entry.tokens.input;
      tokens.output += entry.tokens.output;
      tokens.cacheRead += entry.tokens.cacheRead;
      tokens.cacheWrite += entry.tokens.cacheWrite;
    } else {
      withoutTokens += 1;
    }
    if (AJUSTES.has(entry.type)) {
      ajustesRodados += 1;
      ajustesUsd += custo(entry);
      if (entry.status === "sucesso") adjustments += 1;
    }
    const tipo = porTipo.get(entry.type) ?? { type: entry.type, label: labelOf(entry.type), runs: 0, usd: 0 };
    tipo.runs += 1;
    tipo.usd += custo(entry);
    porTipo.set(entry.type, tipo);
  }
  tokens.total = tokens.input + tokens.output + tokens.cacheRead + tokens.cacheWrite;

  const ordenadas = [...validas].sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  const first = ordenadas[0]?.at ?? null;
  const last = ordenadas.at(-1)?.at ?? null;

  // O eixo vai do primeiro dia com execução até hoje, sem buraco: um dia sem
  // gasto é uma barra vazia, não um dia que some.
  const primeiro = first ? inicioDoDia(Date.parse(first)) : inicioDoDia(now);
  const fim = Math.max(inicioDoDia(now), last ? inicioDoDia(Date.parse(last)) : 0);
  const bucket: UsageSummary["bucket"] = Math.round((fim - primeiro) / DIA_MS) + 1 > DIAS_NO_GRAFICO ? "week" : "day";
  const inicioDe = bucket === "day" ? inicioDoDia : inicioDaSemana;
  const passo = bucket === "day" ? 1 : 7;

  const buckets: UsageBucket[] = [];
  const indice = new Map<number, UsageBucket>();
  for (let at = inicioDe(primeiro); at <= fim; at = proximo(at, passo)) {
    const vazio = { at, usd: 0, runs: 0, types: [] };
    buckets.push(vazio);
    indice.set(at, vazio);
  }
  for (const entry of ordenadas) {
    const alvo = indice.get(inicioDe(Date.parse(entry.at)));
    if (!alvo) continue;
    alvo.usd += custo(entry);
    alvo.runs += 1;
    const label = labelOf(entry.type);
    if (!alvo.types.includes(label)) alvo.types.push(label);
  }

  // Os dias de maior gasto são sempre dias, também quando o gráfico conta semanas.
  const dias = new Map<number, UsageBucket>();
  for (const entry of ordenadas) {
    const at = inicioDoDia(Date.parse(entry.at));
    const dia = dias.get(at) ?? { at, usd: 0, runs: 0, types: [] };
    dia.usd += custo(entry);
    dia.runs += 1;
    const label = labelOf(entry.type);
    if (!dia.types.includes(label)) dia.types.push(label);
    dias.set(at, dia);
  }
  const topDays = [...dias.values()]
    .filter((dia) => dia.usd > 0)
    .sort((a, b) => b.usd - a.usd || a.at - b.at)
    .slice(0, 3);

  return {
    runs: validas.length,
    unfinished,
    usd,
    brl: exchange ? usd * exchange.brlPerUsd : null,
    tokens,
    withoutTokens,
    adjustments,
    adjustmentAvgUsd: ajustesRodados ? ajustesUsd / ajustesRodados : null,
    durationMs,
    byType: [...porTipo.values()].sort((a, b) => b.usd - a.usd || b.runs - a.runs),
    bucket,
    buckets,
    topDays,
    first,
    last,
  };
}

/**
 * As marcas do eixo do dinheiro: do zero a um teto redondo, em três a cinco
 * degraus de 1, 2, 2,5 ou 5 vezes uma potência de dez.
 */
export function moneyTicks(max: number): number[] {
  if (!Number.isFinite(max) || max <= 0) return [0, 1];
  const bruto = max / 4;
  const potencia = 10 ** Math.floor(Math.log10(bruto));
  const passo = [1, 2, 2.5, 5, 10].map((fator) => fator * potencia).find((valor) => valor >= bruto) ?? 10 * potencia;
  const marcas: number[] = [];
  for (let i = 0; i * passo < max + passo * 1e-9 || marcas.length < 2; i += 1) marcas.push(Number((i * passo).toPrecision(12)));
  if (marcas.at(-1)! < max) marcas.push(Number((marcas.length * passo).toPrecision(12)));
  return marcas;
}
