import { useMemo, useState } from "react";
import type { Project } from "@/lib/api";
import { pluralize } from "@/lib/format";
import { SectionCard } from "@/components/section-card";
import { Segmented } from "@/components/segmented";
import { Skeleton } from "@/components/ui/skeleton";
import { buildRows } from "@/features/dashboard/dashboard-metrics";
import { cn } from "@/lib/utils";
import { MonthLinePlot } from "./month-line-plot";
import { countTicks, monthIntake, type IntakeKey } from "./month-intake";

/**
 * O topo da tela de Projetos: os projetos do mês, dia a dia, num gráfico de
 * uma linha só. A troca nas ações do cartão escolhe a leitura — os novos
 * (recebidos pelo Drive e criados no painel, juntos) ou os gerados. O eixo de
 * baixo tem todos os dias do mês; a linha para hoje.
 *
 * As contas são as do Dashboard (ver `month-intake.ts`). O desenho (eixos,
 * mira, dica, a linha que se escreve até hoje) é o de `month-line-plot.tsx`,
 * o mesmo do gráfico de gasto ao lado; aqui ficam a legenda com o total do
 * mês e a troca de leitura.
 */

const SERIES = {
  received: {
    option: "Novos",
    title: "novos",
    label: "Projetos novos",
    description: "Recebidos pelo Drive e criados no painel, dia a dia.",
    color: "--chart-novos",
    stroke: "stroke-chart-novos",
    fill: "fill-chart-novos",
    bg: "bg-chart-novos",
  },
  generated: {
    option: "Gerados",
    title: "gerados",
    label: "Projetos gerados",
    description: "Projetos que começaram a ser gerados, dia a dia.",
    color: "--chart-gerados",
    stroke: "stroke-chart-gerados",
    fill: "fill-chart-gerados",
    bg: "bg-chart-gerados",
  },
} as const satisfies Record<IntakeKey, unknown>;

export function MonthIntakeChart({
  projects,
  finishedTagId,
  reference,
  loading,
  unavailable = false,
}: {
  projects: Project[];
  finishedTagId: string | null;
  /** O "agora": o mês e o dia de hoje saem dele. */
  reference: number;
  loading: boolean;
  /** A lista não carregou: sem dado, o gráfico não desenha zero nenhum. */
  unavailable?: boolean;
}) {
  const rows = useMemo(() => buildRows(projects, finishedTagId), [projects, finishedTagId]);
  const mes = useMemo(() => monthIntake(rows, reference), [rows, reference]);
  const [modo, setModo] = useState<IntakeKey>("received");
  const nomeDoMes = mes.label.split(" ")[0].toLocaleLowerCase("pt-BR");
  const comDado = !loading && !unavailable;

  return (
    <SectionCard
      title={`Projetos ${SERIES[modo].title} em ${nomeDoMes}`}
      description={SERIES[modo].description}
      actions={
        <Segmented
          label="O que o gráfico conta"
          value={modo}
          onChange={setModo}
          options={(Object.keys(SERIES) as IntakeKey[]).map((key) => ({
            value: key,
            label: SERIES[key].option,
            count: comDado ? mes.totals[key] : undefined,
          }))}
        />
      }
    >
      {loading ? (
        <Skeleton className="h-45.5 w-full rounded-lg" />
      ) : unavailable ? (
        <p className="grid h-37.5 place-items-center text-sm text-muted-foreground">Sem a lista de projetos, não há o que contar.</p>
      ) : (
        <>
          <Legend mes={mes} modo={modo} />
          <Plot mes={mes} modo={modo} />
        </>
      )}
    </SectionCard>
  );
}

/** A legenda: o traço da cor da linha, o nome e o total do mês; nos novos, de onde vieram. */
function Legend({ mes, modo }: { mes: ReturnType<typeof monthIntake>; modo: IntakeKey }) {
  const serie = SERIES[modo];
  const { drive, panel } = mes.receivedBySource;
  return (
    <ul className="mb-3 flex flex-wrap items-center gap-x-5 gap-y-1 text-sm" aria-label="Legenda">
      <li className="flex items-center gap-2">
        <span aria-hidden className={cn("h-0.5 w-3 rounded-full", serie.bg)} />
        <span className="text-muted-foreground">{serie.label}</span>
        <span className="font-semibold tabular-nums">{mes.totals[modo]}</span>
      </li>
      {modo === "received" && mes.totals.received > 0 && (
        <li className="text-muted-foreground tabular-nums">
          {drive} pelo Drive · {panel} no painel
        </li>
      )}
    </ul>
  );
}

function Plot({ mes, modo }: { mes: ReturnType<typeof monthIntake>; modo: IntakeKey }) {
  const serie = SERIES[modo];
  const summary =
    modo === "received"
      ? `${pluralize(mes.totals.received, "projeto novo", "projetos novos")} até hoje: ${mes.receivedBySource.drive} pelo Drive e ${mes.receivedBySource.panel} no painel`
      : `${pluralize(mes.totals.generated, "projeto gerado", "projetos gerados")} até hoje`;
  return (
    <MonthLinePlot
      days={mes.days.map((d) => ({ day: d.day, at: d.at, value: d[modo] }))}
      today={mes.today}
      monthLabel={mes.label}
      series={serie}
      ticks={countTicks}
      summary={summary}
      animationKey={modo}
    />
  );
}
