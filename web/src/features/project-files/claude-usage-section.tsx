import { useMemo, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import type { ClaudeExchange, Project } from "@/lib/api";
import { fetchClaudeUsage } from "@/lib/api";
import { formatBrl, formatDateTime, formatDay, formatElapsed, formatTokens, formatUsd, pluralize } from "@/lib/format";
import { queryKeys } from "@/lib/query";
import { rootScale } from "@/lib/root-scale";
import { useWidth } from "@/lib/use-width";
import { cn } from "@/lib/utils";
import { ClaudeIcon } from "@/components/brand-icons";
import { Skeleton } from "@/components/ui/skeleton";
import { moneyTicks, summarizeUsage, type UsageBucket, type UsageSummary } from "./claude-usage";
import { Section } from "./summary-section";

/**
 * O consumo do Claude no projeto, no Resumo: quanto já foi gasto (em reais,
 * pela cotação, e em dólar), os tokens, os ajustes e o tempo de execução; o
 * gasto dia a dia num gráfico de barras; os dias que mais gastaram e o que
 * cada tipo de pedido custou.
 *
 * É a estimativa do Claude Code, a preço de API: o consumo de verdade sai da
 * assinatura, e a tela diz isso junto do número. Sem nenhuma execução no
 * projeto, o bloco não aparece.
 *
 * O gráfico é SVG feito aqui, como o de Projetos: uma série só (sem legenda;
 * o título a nomeia), barras finas de cantos de 4 px em cima e apoiadas na
 * base, 2 px entre elas, grade de 1 px no tom da borda, o valor escrito só na
 * barra mais alta, dica no ponteiro e nas setas do teclado, e a tabela para o
 * leitor de tela. Não anima: o gesto longo é só o do gráfico de Projetos.
 */
export function ClaudeUsageSection({ project, now }: { project: Project; now: number }) {
  const usage = useQuery({
    queryKey: queryKeys.claudeUsage(project.id),
    queryFn: () => fetchClaudeUsage(project.id),
    staleTime: 30_000,
  });
  const exchange = usage.data?.exchange ?? null;
  const resumo = useMemo(
    () => (usage.data ? summarizeUsage(usage.data.entries, exchange, now) : null),
    [usage.data, exchange, now],
  );

  if (usage.isPending) {
    return (
      <div className="space-y-3" aria-busy="true" aria-label="Lendo o consumo do Claude">
        <Skeleton className="h-5 w-40" />
        <Skeleton className="h-18 w-full rounded-xl" />
        <Skeleton className="h-42 w-full rounded-lg" />
      </div>
    );
  }
  if (usage.error) {
    return (
      <Section id="resumo-consumo" title="Consumo do Claude" icon={<ClaudeIcon />}>
        <p className="text-xs text-destructive">Não foi possível ler o consumo do Claude neste projeto.</p>
      </Section>
    );
  }
  if (!resumo || resumo.runs === 0) return null;

  const dinheiro = (usd: number) => (exchange ? formatBrl(usd * exchange.brlPerUsd) : formatUsd(usd));

  return (
    <Section
      id="resumo-consumo"
      title="Consumo do Claude"
      icon={<ClaudeIcon />}
      meta={resumo.first && <>desde {formatDay(resumo.first, now)}</>}
    >
      <Numbers resumo={resumo} exchange={exchange} dinheiro={dinheiro} />
      <UsageChart resumo={resumo} exchange={exchange} dinheiro={dinheiro} />
      <div className="grid gap-x-8 gap-y-6 pt-1 @2xl:grid-cols-2">
        <TopDays resumo={resumo} dinheiro={dinheiro} />
        {/* Com um tipo só, a divisão repetiria o total numa régua cheia. */}
        {resumo.byType.length > 1 && <ByType resumo={resumo} dinheiro={dinheiro} />}
      </div>
      <p className="text-xs text-muted-foreground">
        Estimativa do Claude Code a preço de API: o consumo de verdade sai da assinatura.{" "}
        {exchange
          ? exchange.source === "settings"
            ? `Em reais pela cotação fixada nas Configurações (${formatBrl(exchange.brlPerUsd)} por dólar).`
            : `Em reais pela cotação de ${formatDateTime(exchange.at)} (${formatBrl(exchange.brlPerUsd)} por dólar), relida a cada hora.`
          : "Sem a cotação do dólar agora, os valores ficam em dólar."}
        {resumo.withoutTokens > 0 &&
          ` ${pluralize(resumo.withoutTokens, "execução", "execuções")} sem a contagem de tokens (o stream não estava mais em disco).`}
      </p>
    </Section>
  );
}

/* ------------------------------------------------------------------ *
 * Os números
 * ------------------------------------------------------------------ */

function Numbers({
  resumo,
  exchange,
  dinheiro,
}: {
  resumo: UsageSummary;
  exchange: ClaudeExchange | null;
  dinheiro: (usd: number) => string;
}) {
  const semTerminar = resumo.unfinished > 0 ? ` · ${resumo.unfinished} sem terminar` : "";
  return (
    <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border bg-border @2xl:grid-cols-4">
      <Stat label="Gasto estimado" value={dinheiro(resumo.usd)} detail={exchange ? formatUsd(resumo.usd) : "em dólar"} />
      <Stat
        label="Tokens"
        value={formatTokens(resumo.tokens.total)}
        detail={`${formatTokens(resumo.tokens.output)} escritos pelo Claude`}
        title={[
          `${resumo.tokens.input.toLocaleString("pt-BR")} de entrada`,
          `${resumo.tokens.output.toLocaleString("pt-BR")} de saída (com o raciocínio)`,
          `${resumo.tokens.cacheRead.toLocaleString("pt-BR")} lidos do cache`,
          `${resumo.tokens.cacheWrite.toLocaleString("pt-BR")} gravados no cache`,
        ].join("\n")}
      />
      <Stat
        label="Ajustes feitos"
        value={resumo.adjustments.toLocaleString("pt-BR")}
        detail={resumo.adjustmentAvgUsd !== null ? `${dinheiro(resumo.adjustmentAvgUsd)} em média` : "nenhum ainda"}
      />
      <Stat
        label="Execuções"
        value={resumo.runs.toLocaleString("pt-BR")}
        detail={`${duracao(resumo.durationMs)} rodando${semTerminar}`}
      />
    </dl>
  );
}

/** "45 s", "57 min", "2 h 05 min": o tempo somado, sem os segundos de quando passa de um minuto. */
const duracao = (ms: number) => {
  if (ms < 60_000) return formatElapsed(ms);
  const minutos = Math.round(ms / 60_000);
  return minutos < 60 ? `${minutos} min` : `${Math.floor(minutos / 60)} h ${String(minutos % 60).padStart(2, "0")} min`;
};

function Stat({ label, value, detail, title }: { label: string; value: string; detail: ReactNode; title?: string }) {
  return (
    <div className="min-w-0 bg-popover px-3.5 py-3" title={title}>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="truncate text-numeral tabular-nums">{value}</dd>
      <dd className="text-xs text-pretty text-muted-foreground">{detail}</dd>
    </div>
  );
}

/* ------------------------------------------------------------------ *
 * O gráfico
 * ------------------------------------------------------------------ */

/** Em px do painel a 100%: o gráfico multiplica pela escala da raiz (`rootScale`) e encolhe junto com o texto. */
const ALTURA = 176;
const MARGEM = { top: 22, right: 14, bottom: 22, left: 56 };
/** Barra mais larga que isso fica pesada com poucos dias. */
const BARRA_MAX = 28;
/** A distância mínima entre dois rótulos do eixo de baixo. */
const ROTULO_MIN = 44;

const diaCurto = (at: number) => new Date(at).toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" });

const quando = (bucket: UsageBucket, semana: boolean) => {
  if (semana) return `Semana de ${new Date(bucket.at).toLocaleDateString("pt-BR", { day: "numeric", month: "long" })}`;
  const texto = new Date(bucket.at).toLocaleDateString("pt-BR", { weekday: "short", day: "numeric", month: "long" });
  return `${texto.charAt(0).toLocaleUpperCase("pt-BR")}${texto.slice(1)}`;
};

/** A barra: cantos de 4 px em cima, reta na base. */
function barra(x: number, y: number, w: number, h: number) {
  const r = Math.min(4, w / 2, h);
  return `M${x},${y + h} V${y + r} Q${x},${y} ${x + r},${y} H${x + w - r} Q${x + w},${y} ${x + w},${y + r} V${y + h} Z`;
}

function UsageChart({
  resumo,
  exchange,
  dinheiro,
}: {
  resumo: UsageSummary;
  exchange: ClaudeExchange | null;
  dinheiro: (usd: number) => string;
}) {
  const [boxRef, largura] = useWidth<HTMLDivElement>();
  const [ativo, setAtivo] = useState<number | null>(null);
  const semana = resumo.bucket === "week";
  const { buckets } = resumo;
  const taxa = exchange?.brlPerUsd ?? 1;
  const valor = (usd: number) => usd * taxa;

  // As medidas em px, na escala do painel (a 90%, tudo encolhe 10%).
  const s = rootScale();
  const altura = ALTURA * s;
  const margem = { top: MARGEM.top * s, right: MARGEM.right * s, bottom: MARGEM.bottom * s, left: MARGEM.left * s };
  const rotuloMin = ROTULO_MIN * s;
  const n = buckets.length;
  const plotW = Math.max(0, largura - margem.left - margem.right);
  const plotH = altura - margem.top - margem.bottom;
  const maiorIndice = buckets.reduce((melhor, bucket, i) => (bucket.usd > buckets[melhor].usd ? i : melhor), 0);
  const marcas = moneyTicks(valor(buckets[maiorIndice]?.usd ?? 0));
  const teto = marcas.at(-1) ?? 1;
  const inteiros = marcas.every((marca) => Number.isInteger(marca));
  const rotuloDoEixo = (marca: number) =>
    marca.toLocaleString("pt-BR", {
      style: "currency",
      currency: exchange ? "BRL" : "USD",
      minimumFractionDigits: inteiros ? 0 : 2,
      maximumFractionDigits: inteiros ? 0 : 2,
    });

  const passo = n > 0 ? plotW / n : 0;
  const larguraDaBarra = Math.max(1, Math.min(BARRA_MAX * s, passo - 2));
  const centro = (i: number) => margem.left + passo * (i + 0.5);
  const y = (v: number) => margem.top + plotH - (v / teto) * plotH;

  // Os rótulos de baixo: o último (hoje), o primeiro, o de maior gasto e os
  // que couberem a intervalos iguais — cada um só entra longe dos que já estão.
  const intervalo = Math.max(1, Math.ceil(rotuloMin / Math.max(passo, 1)));
  const rotulos = [n - 1, 0, maiorIndice, ...buckets.map((_, i) => i).filter((i) => (n - 1 - i) % intervalo === 0)].reduce<number[]>(
    (escolhidos, i) =>
      i >= 0 && escolhidos.every((outro) => Math.abs(outro - i) * passo >= rotuloMin) ? [...escolhidos, i] : escolhidos,
    [],
  );

  const apontar = (event: PointerEvent<SVGRectElement>) => {
    const caixa = event.currentTarget.getBoundingClientRect();
    const i = Math.floor((event.clientX - caixa.left) / Math.max(passo, 1));
    setAtivo(Math.min(Math.max(i, 0), n - 1));
  };
  const teclado = (event: KeyboardEvent<HTMLDivElement>) => {
    const atual = ativo ?? n - 1;
    const proximo =
      event.key === "ArrowLeft" ? atual - 1 : event.key === "ArrowRight" ? atual + 1 : event.key === "Home" ? 0 : event.key === "End" ? n - 1 : null;
    if (proximo === null) return;
    event.preventDefault();
    setAtivo(Math.min(Math.max(proximo, 0), n - 1));
  };

  const dica = ativo !== null ? buckets[ativo] : null;
  // Só uma barra apontada faz as outras recuarem: num dia vazio, nada some.
  const destaque = dica && dica.usd > 0 ? ativo : null;
  const dicaX = ativo !== null ? centro(ativo) : 0;
  // A dica abre para o lado com mais espaço e quebra a linha no que couber ali.
  const dicaAEsquerda = dicaX > largura / 2;
  const dicaLargura = Math.max(140 * s, (dicaAEsquerda ? dicaX : largura - dicaX) - 14 * s);
  const dicaTransform = dicaAEsquerda ? `translateX(calc(${dicaX - 14 * s}px - 100%))` : `translateX(${dicaX + 14 * s}px)`;
  const maior = buckets[maiorIndice];
  const titulo = semana ? "Gasto por semana" : "Gasto por dia";

  return (
    <div
      ref={boxRef}
      className="relative rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
      role="group"
      tabIndex={0}
      aria-label={`Gráfico de barras do gasto estimado do Claude ${semana ? "por semana" : "por dia"}, de ${diaCurto(buckets[0].at)} até ${diaCurto(buckets[n - 1].at)}: ${dinheiro(resumo.usd)} no total${maior && maior.usd > 0 ? `, o maior em ${diaCurto(maior.at)}, com ${dinheiro(maior.usd)}` : ""}. As setas leem ${semana ? "semana a semana" : "dia a dia"}.`}
      onKeyDown={teclado}
      onFocus={() => setAtivo((i) => i ?? n - 1)}
      onBlur={() => setAtivo(null)}
    >
      <p className="mb-1 text-xs text-muted-foreground">{titulo}</p>
      {largura > 0 && (
        <svg width={largura} height={altura} className="block overflow-visible" aria-hidden>
          {/* A grade: uma linha fina por marca, no tom da borda; o zero é a base. */}
          {marcas.map((marca) => (
            <g key={marca}>
              <line
                x1={margem.left}
                x2={margem.left + plotW}
                y1={y(marca)}
                y2={y(marca)}
                className="stroke-border"
                strokeWidth={1}
                shapeRendering="crispEdges"
              />
              <text x={margem.left - 8 * s} y={y(marca)} dy="0.32em" textAnchor="end" className="fill-muted-foreground text-2xs tabular-nums">
                {rotuloDoEixo(marca)}
              </text>
            </g>
          ))}

          {/* As barras. Com uma apontada, as outras recuam: a apontada é a que a dica descreve. */}
          {buckets.map((bucket, i) => {
            if (bucket.usd <= 0) return null;
            const topo = y(valor(bucket.usd));
            const h = Math.max(1, margem.top + plotH - topo);
            return (
              <path
                key={bucket.at}
                d={barra(centro(i) - larguraDaBarra / 2, margem.top + plotH - h, larguraDaBarra, h)}
                className={cn(
                  "fill-chart-consumo transition-opacity duration-150 motion-reduce:transition-none",
                  destaque !== null && destaque !== i && "opacity-40",
                )}
              />
            );
          })}

          {/* O valor escrito só na barra mais alta. */}
          {maior && maior.usd > 0 && (
            <text
              x={centro(maiorIndice)}
              y={y(valor(maior.usd)) - 6 * s}
              textAnchor={maiorIndice === 0 && passo < 60 * s ? "start" : maiorIndice === n - 1 && passo < 60 * s ? "end" : "middle"}
              className="fill-foreground text-2xs font-medium tabular-nums"
            >
              {dinheiro(maior.usd)}
            </text>
          )}

          {rotulos.map((i) => (
            <text
              key={buckets[i].at}
              x={centro(i)}
              y={altura - 6 * s}
              textAnchor="middle"
              className={cn("text-2xs tabular-nums", i === maiorIndice && maior.usd > 0 ? "fill-foreground font-medium" : "fill-muted-foreground")}
            >
              {diaCurto(buckets[i].at)}
            </text>
          ))}

          {/* A área que responde ao ponteiro: a coluna inteira de cada dia, maior que a barra. */}
          <rect
            x={margem.left}
            y={0}
            width={plotW}
            height={altura}
            fill="transparent"
            onPointerMove={apontar}
            onPointerDown={apontar}
            onPointerLeave={() => setAtivo(null)}
          />
        </svg>
      )}

      <div aria-live="polite" className="sr-only">
        {dica && `${quando(dica, semana)}: ${dinheiro(dica.usd)}, ${pluralize(dica.runs, "execução", "execuções")}.`}
      </div>
      {dica && (
        <div
          aria-hidden
          className="pointer-events-none absolute top-6 left-0 z-10 w-max animate-appear rounded-lg border bg-popover px-3 py-2 text-xs shadow-md transition-transform duration-150 ease-arrive motion-reduce:transition-none"
          style={{ transform: dicaTransform, maxWidth: Math.min(dicaLargura, 320 * s) }}
        >
          <p className="mb-1 text-muted-foreground">{quando(dica, semana)}</p>
          <p className="flex items-baseline gap-2">
            <span className="text-sm font-semibold tabular-nums">{dinheiro(dica.usd)}</span>
            {exchange && dica.usd > 0 && <span className="text-muted-foreground tabular-nums">{formatUsd(dica.usd)}</span>}
          </p>
          <p className="mt-0.5 text-muted-foreground">
            {dica.runs ? `${pluralize(dica.runs, "execução", "execuções")}: ${dica.types.join(", ")}` : "Nenhuma execução"}
          </p>
        </div>
      )}

      <table className="sr-only">
        <caption>{titulo}, estimativa do Claude Code</caption>
        <thead>
          <tr>
            <th scope="col">{semana ? "Semana de" : "Dia"}</th>
            <th scope="col">Gasto</th>
            <th scope="col">Execuções</th>
          </tr>
        </thead>
        <tbody>
          {buckets
            .filter((bucket) => bucket.runs > 0)
            .map((bucket) => (
              <tr key={bucket.at}>
                <th scope="row">{diaCurto(bucket.at)}</th>
                <td>{dinheiro(bucket.usd)}</td>
                <td>{bucket.types.length ? `${bucket.runs}: ${bucket.types.join(", ")}` : bucket.runs}</td>
              </tr>
            ))}
        </tbody>
      </table>
    </div>
  );
}

/* ------------------------------------------------------------------ *
 * Os dias de maior gasto e o gasto por tipo de pedido
 * ------------------------------------------------------------------ */

function TopDays({ resumo, dinheiro }: { resumo: UsageSummary; dinheiro: (usd: number) => string }) {
  if (resumo.topDays.length === 0) return null;
  return (
    <div className="min-w-0">
      <h4 className="mb-2 text-xs text-muted-foreground">Dias de maior gasto</h4>
      <ol className="space-y-2">
        {resumo.topDays.map((dia) => (
          <li key={dia.at} className="flex items-baseline gap-3 text-sm">
            <span className="w-14 shrink-0 tabular-nums">{diaCurto(dia.at)}</span>
            <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground" title={dia.types.join(", ")}>
              {pluralize(dia.runs, "execução", "execuções")} · {dia.types.join(", ")}
            </span>
            <span className="shrink-0 font-medium tabular-nums">{dinheiro(dia.usd)}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}

function ByType({ resumo, dinheiro }: { resumo: UsageSummary; dinheiro: (usd: number) => string }) {
  const maior = Math.max(0, ...resumo.byType.map((tipo) => tipo.usd));
  return (
    <div className="min-w-0">
      <h4 className="mb-2 text-xs text-muted-foreground">Por tipo de pedido</h4>
      <ul className="space-y-2">
        {resumo.byType.map((tipo) => (
          <li key={tipo.type} className="text-sm">
            <div className="flex items-baseline gap-3">
              <span className="min-w-0 flex-1 truncate">
                {tipo.label} <span className="text-xs text-muted-foreground">· {tipo.runs}</span>
              </span>
              <span className="shrink-0 font-medium tabular-nums">{dinheiro(tipo.usd)}</span>
            </div>
            {/* A parte de cada tipo, contra o que mais custou: uma régua fina, sem número a mais. */}
            <div aria-hidden className="mt-1 h-1 overflow-hidden rounded-full bg-muted">
              <div className="h-full rounded-full bg-chart-consumo" style={{ width: `${maior > 0 ? (tipo.usd / maior) * 100 : 0}%` }} />
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
