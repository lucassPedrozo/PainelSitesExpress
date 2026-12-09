import type { ClaudeExchange, ClaudeUsageEntry } from "@/lib/api";
import type { MonthPoint } from "./month-line-plot";
import { monthLabel } from "./month-intake";

/**
 * O gasto estimado do Claude no mês, dia a dia, somado entre todos os
 * projetos — o gráfico ao lado do de projetos, nos mesmos eixos.
 *
 * O gasto de cada execução é o que o servidor já separou do acumulado da
 * sessão (`custosPorExecucao`): a estimativa do Claude Code a preço de API,
 * em dólar. Com cotação, o gráfico fica em reais; sem, em dólar. O dia é o do
 * começo da execução, no fuso de quem olha; uma data à frente do relógio conta
 * hoje, como no gráfico de projetos.
 */

export type SpendDay = MonthPoint & {
  /** Quantas execuções terminaram com gasto no dia. */
  runs: number;
};

export type MonthSpend = {
  /** O primeiro dia do mês, à meia-noite. */
  monthStart: number;
  /** "Outubro de 2026". */
  label: string;
  days: SpendDay[];
  /** O dia de hoje no mês (1–31). */
  today: number;
  /** A moeda do gráfico: reais pela cotação, ou dólar sem ela. */
  currency: "BRL" | "USD";
  /** O total do mês, na moeda do gráfico. */
  total: number;
  totalUsd: number;
  runs: number;
};

/** O começo do mês de quem olha: é dele que o servidor manda o consumo. */
export const monthStartOf = (reference: number) => {
  const agora = new Date(reference);
  return new Date(agora.getFullYear(), agora.getMonth(), 1).getTime();
};

export function monthSpend(entries: Pick<ClaudeUsageEntry, "at" | "costUsd">[], exchange: ClaudeExchange | null, reference: number): MonthSpend {
  const agora = new Date(reference);
  const ano = agora.getFullYear();
  const mes = agora.getMonth();
  const totalDeDias = new Date(ano, mes + 1, 0).getDate();
  const hoje = agora.getDate();
  const taxa = exchange?.brlPerUsd ?? 1;

  const usd = new Array<number>(totalDeDias).fill(0);
  const runs = new Array<number>(totalDeDias).fill(0);
  for (const entry of entries) {
    const time = Date.parse(entry.at);
    const custo = typeof entry.costUsd === "number" && entry.costUsd > 0 ? entry.costUsd : 0;
    if (!Number.isFinite(time) || custo === 0) continue;
    const quando = new Date(time);
    if (quando.getFullYear() !== ano || quando.getMonth() !== mes) continue;
    const indice = Math.min(quando.getDate(), hoje) - 1;
    usd[indice] += custo;
    runs[indice] += 1;
  }

  const days = Array.from({ length: totalDeDias }, (_, index) => {
    const day = index + 1;
    const passou = day <= hoje;
    return { day, at: new Date(ano, mes, day).getTime(), value: passou ? usd[index] * taxa : null, runs: passou ? runs[index] : 0 };
  });

  const totalUsd = usd.reduce((a, b) => a + b, 0);
  return {
    monthStart: new Date(ano, mes, 1).getTime(),
    label: monthLabel(agora),
    days,
    today: hoje,
    currency: exchange ? "BRL" : "USD",
    total: totalUsd * taxa,
    totalUsd,
    runs: runs.reduce((a, b) => a + b, 0),
  };
}
