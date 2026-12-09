import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { fetchClaudeUsageSince } from "@/lib/api";
import { formatBrl, formatDateTime, formatUsd, pluralize } from "@/lib/format";
import { queryKeys } from "@/lib/query";
import { SectionCard } from "@/components/section-card";
import { Segmented } from "@/components/segmented";
import { Skeleton } from "@/components/ui/skeleton";
import { moneyTicks } from "@/features/project-files/claude-usage";
import { MonthLinePlot, type MonthSeries } from "./month-line-plot";
import { monthSpend, monthStartOf } from "./month-spend";

/**
 * Ao lado dos projetos do mês: o gasto estimado do Claude no mês, dia a dia,
 * somado entre todos os projetos — com o mesmo desenho e os mesmos eixos
 * (`month-line-plot.tsx`). A troca escolhe reais (pela cotação) ou dólar.
 *
 * É a estimativa do Claude Code a preço de API, já separada do acumulado das
 * sessões retomadas; o consumo de verdade sai da assinatura.
 */

type Moeda = "BRL" | "USD";

const SERIE: MonthSeries = {
  label: "Gasto estimado",
  color: "--chart-consumo",
  stroke: "stroke-chart-consumo",
  fill: "fill-chart-consumo",
  bg: "bg-chart-consumo",
};

const compacto = (moeda: Moeda) => {
  const formato = new Intl.NumberFormat("pt-BR", { style: "currency", currency: moeda, notation: "compact", maximumFractionDigits: 1 });
  return (valor: number) => formato.format(valor);
};

export function MonthSpendChart({ reference }: { reference: number }) {
  const desde = new Date(monthStartOf(reference)).toISOString();
  const usage = useQuery({
    queryKey: queryKeys.claudeUsageSince(desde),
    queryFn: () => fetchClaudeUsageSince(desde),
    staleTime: 30_000,
  });
  const exchange = usage.data?.exchange ?? null;
  const [escolhida, setEscolhida] = useState<Moeda>("BRL");
  // Sem cotação, só há o dólar.
  const moeda: Moeda = exchange ? escolhida : "USD";
  const mes = useMemo(
    () => monthSpend(usage.data?.entries ?? [], moeda === "BRL" ? exchange : null, reference),
    [usage.data, exchange, moeda, reference],
  );
  const nomeDoMes = mes.label.split(" ")[0].toLocaleLowerCase("pt-BR");
  const dinheiro = moeda === "BRL" ? formatBrl : formatUsd;

  return (
    <SectionCard
      title={`Gasto estimado em ${nomeDoMes}`}
      // Uma linha só, como a do gráfico ao lado: lado a lado, os dois desenhos começam na mesma altura.
      description="Do Claude em todos os projetos, a preço de API, dia a dia."
      actions={
        exchange && (
          <Segmented
            label="Moeda do gráfico"
            value={moeda}
            onChange={setEscolhida}
            options={[
              { value: "BRL", label: "R$" },
              { value: "USD", label: "US$" },
            ]}
          />
        )
      }
    >
      {usage.isPending ? (
        <Skeleton className="h-45.5 w-full rounded-lg" />
      ) : usage.isError ? (
        <p className="grid h-37.5 place-items-center text-sm text-muted-foreground">Sem o consumo do Claude agora, não há o que somar.</p>
      ) : (
        <>
          <ul className="mb-3 flex flex-wrap items-center gap-x-5 gap-y-1 text-sm" aria-label="Legenda">
            <li className="flex items-center gap-2" title="Estimativa do Claude Code a preço de API: o consumo de verdade sai da assinatura.">
              <span aria-hidden className="h-0.5 w-3 rounded-full bg-chart-consumo" />
              <span className="text-muted-foreground">{SERIE.label}</span>
              <span className="font-semibold tabular-nums">{dinheiro(mes.total)}</span>
              <span className="sr-only">(estimativa a preço de API; o consumo de verdade sai da assinatura)</span>
            </li>
            {mes.runs > 0 && <li className="text-muted-foreground tabular-nums">{pluralize(mes.runs, "execução", "execuções")}</li>}
            {moeda === "BRL" && exchange && (
              <li className="text-muted-foreground tabular-nums">
                {formatBrl(exchange.brlPerUsd)} por dólar{exchange.source === "settings" ? " (fixada)" : `, ${formatDateTime(exchange.at)}`}
              </li>
            )}
          </ul>
          <MonthLinePlot
            days={mes.days}
            today={mes.today}
            monthLabel={mes.label}
            series={SERIE}
            ticks={moneyTicks}
            axisFormat={compacto(moeda)}
            valueFormat={dinheiro}
            detail={(day) => {
              const runs = mes.days[day - 1]?.runs ?? 0;
              return runs ? pluralize(runs, "execução", "execuções") : null;
            }}
            summary={`${dinheiro(mes.total)} até hoje, em ${pluralize(mes.runs, "execução", "execuções")}`}
            animationKey={moeda}
          />
        </>
      )}
    </SectionCard>
  );
}
