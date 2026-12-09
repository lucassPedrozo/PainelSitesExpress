import type { DashboardRow } from "@/features/dashboard/dashboard-metrics";

/**
 * Os projetos do mês, dia a dia, nas duas leituras do gráfico do topo:
 *
 * - **novos**: os recebidos pelo Drive e os criados no painel, juntos. A conta
 *   é a do Dashboard ("Recebidos"): as mesmas linhas (`buildRows` — sem
 *   ocultos, sem projeto só de arquivos, sem coleta repetida de um domínio) e a
 *   mesma data, a da chegada da pasta ou da criação no painel;
 * - **gerados**: os projetos cuja geração começou no dia — a mesma conta do
 *   "Gerados" do Dashboard (`generatedAt`, sem os sites vinculados de fora).
 *
 * Assim o número daqui nunca diverge do de lá.
 */
export type IntakeKey = "received" | "generated";

export type IntakeDay = {
  /** O dia do mês, de 1 a 31. */
  day: number;
  /** Meia-noite do dia, no fuso de quem olha. */
  at: number;
  /** `null` nos dias que ainda não chegaram: a linha para no dia de hoje. */
  received: number | null;
  generated: number | null;
};

export type MonthIntake = {
  /** O primeiro dia do mês, à meia-noite. */
  monthStart: number;
  /** "Outubro de 2026". */
  label: string;
  /** Todos os dias do mês, do 1 ao último. */
  days: IntakeDay[];
  /** O dia de hoje no mês (1–31). */
  today: number;
  totals: Record<IntakeKey, number>;
  /** Dos novos do mês, quantos vieram de cada lado. */
  receivedBySource: { drive: number; panel: number };
};

export const monthLabel = (date: Date) => {
  const texto = date.toLocaleDateString("pt-BR", { month: "long", year: "numeric" });
  return `${texto.charAt(0).toLocaleUpperCase("pt-BR")}${texto.slice(1)}`;
};

export function monthIntake(rows: DashboardRow[], reference: number): MonthIntake {
  const agora = new Date(reference);
  const ano = agora.getFullYear();
  const mes = agora.getMonth();
  const total = new Date(ano, mes + 1, 0).getDate();
  const hoje = agora.getDate();

  // O índice do dia no mês, ou `null` fora dele. Uma data à frente do relógio
  // (fuso, relógio da pasta) conta hoje.
  const diaDe = (time: number | null) => {
    if (time === null) return null;
    const quando = new Date(time);
    if (quando.getFullYear() !== ano || quando.getMonth() !== mes) return null;
    return Math.min(quando.getDate(), hoje) - 1;
  };

  const received = new Array<number>(total).fill(0);
  const generated = new Array<number>(total).fill(0);
  const receivedBySource = { drive: 0, panel: 0 };
  for (const row of rows) {
    const chegou = diaDe(row.receivedAt);
    if (chegou !== null) {
      received[chegou] += 1;
      receivedBySource[row.project.source === "panel" ? "panel" : "drive"] += 1;
    }
    const gerou = row.linked ? null : diaDe(row.generatedAt);
    if (gerou !== null) generated[gerou] += 1;
  }

  const days = Array.from({ length: total }, (_, index) => {
    const day = index + 1;
    const passou = day <= hoje;
    return {
      day,
      at: new Date(ano, mes, day).getTime(),
      received: passou ? received[index] : null,
      generated: passou ? generated[index] : null,
    };
  });

  const soma = (lista: number[]) => lista.reduce((a, b) => a + b, 0);
  return {
    monthStart: new Date(ano, mes, 1).getTime(),
    label: monthLabel(agora),
    days,
    today: hoje,
    totals: { received: soma(received), generated: soma(generated) },
    receivedBySource,
  };
}

/**
 * As marcas do eixo dos projetos: números inteiros redondos, do zero a um
 * teto que cabe o maior dia. Um mês parado ainda mostra a escala de 0 a 4.
 */
export function countTicks(max: number): number[] {
  const passo = max <= 4 ? 1 : max <= 10 ? 2 : max <= 25 ? 5 : max <= 50 ? 10 : Math.ceil(max / 50) * 10;
  const teto = Math.max(4, Math.ceil(max / passo) * passo);
  const marcas: number[] = [];
  for (let valor = 0; valor <= teto; valor += passo) marcas.push(valor);
  return marcas;
}
