import { useId, useState, type KeyboardEvent, type PointerEvent } from "react";
import { smoothPath } from "@/lib/chart-path";
import { rootScale } from "@/lib/root-scale";
import { useWidth } from "@/lib/use-width";
import { cn } from "@/lib/utils";

/**
 * O desenho dos gráficos do mês da tela de Projetos (os projetos e o gasto):
 * uma linha só, com todos os dias do mês no eixo de baixo e a linha parando
 * hoje. Os dois cartões usam este mesmo desenho, para que os eixos, a mira e a
 * dica sejam os mesmos; o que muda é o número (contagem ou dinheiro) e a cor.
 *
 * SVG feito aqui, sem biblioteca: traço de 2px em curva suave (que não passa
 * do valor real), um véu da cor da linha embaixo dela, grade de 1px no tom da
 * borda, a mira que acompanha o ponteiro (e as setas do teclado) até o dia
 * mais perto, e a tabela para o leitor de tela.
 *
 * O movimento: ao abrir (e a cada troca de `animationKey`), a linha se escreve
 * do dia 1 até hoje, o véu vem depois e o ponto de hoje assenta no fim. A mira,
 * o ponto e a dica deslizam de um dia para o outro. Com "reduzir movimento", o
 * gráfico já nasce desenhado e nada viaja.
 */

export type MonthPoint = {
  /** O dia do mês, de 1 a 31. */
  day: number;
  /** Meia-noite do dia, no fuso de quem olha. */
  at: number;
  /** `null` nos dias que ainda não chegaram: a linha para no dia de hoje. */
  value: number | null;
};

export type MonthSeries = {
  /** O nome da linha, na dica e na tabela ("Projetos novos", "Gasto estimado"). */
  label: string;
  /** A variável CSS da cor, para o véu. */
  color: string;
  stroke: string;
  fill: string;
  bg: string;
};

/**
 * A área do desenho: o espaço dos números à esquerda e dos dias embaixo. Em
 * px do painel a 100% — o componente multiplica tudo pela escala da raiz
 * (`rootScale`), para o gráfico encolher junto com o texto dele. Baixo, porque
 * a tela de Projetos cabe na altura da janela e cada pixel daqui sai da lista;
 * os dias e as marcas do eixo continuam todos.
 */
const ALTURA = 150;
const MARGEM = { top: 8, right: 12, bottom: 24 };
/** A largura de um algarismo do eixo (text-2xs, tabular), para caber o rótulo mais longo. */
const LARGURA_DO_CARACTERE = 6.2;

const diaPorExtenso = (at: number) => {
  const texto = new Date(at).toLocaleDateString("pt-BR", { weekday: "short", day: "numeric", month: "long" });
  return `${texto.charAt(0).toLocaleUpperCase("pt-BR")}${texto.slice(1)}`;
};

export function MonthLinePlot({
  days,
  today,
  monthLabel,
  series,
  ticks,
  axisFormat = String,
  valueFormat = String,
  detail,
  summary,
  animationKey,
}: {
  days: MonthPoint[];
  /** O dia de hoje no mês (1–31). */
  today: number;
  /** "Outubro de 2026". */
  monthLabel: string;
  series: MonthSeries;
  /** As marcas do eixo dos valores, do zero a um teto que cabe o maior dia. */
  ticks: (max: number) => number[];
  /** O número no eixo, curto. */
  axisFormat?: (value: number) => string;
  /** O número na dica e na tabela. */
  valueFormat?: (value: number) => string;
  /** Uma segunda linha na dica do dia, quando há o que dizer. */
  detail?: (day: number) => string | null;
  /** O que o gráfico diz, em uma frase, para o leitor de tela. */
  summary: string;
  /** Trocar a chave faz a linha se escrever de novo. */
  animationKey: string;
}) {
  const [boxRef, largura] = useWidth<HTMLDivElement>();
  const id = useId();
  const [ativo, setAtivo] = useState<number | null>(null);
  // As medidas em px, na escala do painel (a 90%, tudo encolhe 10%).
  const s = rootScale();
  const altura = ALTURA * s;
  const margem = { top: MARGEM.top * s, right: MARGEM.right * s, bottom: MARGEM.bottom * s };

  const total = days.length;
  const passados = days.filter((d) => d.value !== null);
  const maior = Math.max(0, ...passados.map((d) => d.value ?? 0));
  const marcas = ticks(maior);
  const teto = marcas.at(-1) || 1;
  const rotulos = marcas.map(axisFormat);
  const esquerda = Math.max(28 * s, Math.ceil(Math.max(...rotulos.map((r) => r.length)) * LARGURA_DO_CARACTERE * s) + 10 * s);
  const plotW = Math.max(0, largura - esquerda - margem.right);
  const plotH = altura - margem.top - margem.bottom;

  const x = (day: number) => esquerda + ((day - 1) / (total - 1)) * plotW;
  const y = (valor: number) => margem.top + plotH - (valor / teto) * plotH;

  // Os dias no eixo: todos, quando cabem; senão hoje, o 1, o último e os
  // múltiplos de 5, nessa ordem — cada um só entra a 18px dos que já estão.
  const porDia = plotW / (total - 1);
  const rotulosDosDias =
    porDia >= 24 * s
      ? days.map((d) => d.day)
      : [today, 1, total, ...days.map((d) => d.day).filter((day) => day % 5 === 0)].reduce<number[]>(
          (escolhidos, day) =>
            escolhidos.every((outro) => Math.abs(outro - day) * porDia >= 18 * s) ? [...escolhidos, day] : escolhidos,
          [],
        );

  const caminho = smoothPath(passados.map((d) => ({ x: x(d.day), y: y(d.value ?? 0) })));
  // O véu: a mesma curva, fechada na base, do dia 1 até hoje.
  const base = y(0);
  const veu = `${caminho} L${x(today).toFixed(1)},${base.toFixed(1)} L${x(1).toFixed(1)},${base.toFixed(1)} Z`;

  const diaAtivo: MonthPoint | null = ativo !== null ? days[ativo - 1] : null;
  const pontoDia = diaAtivo ?? days[today - 1];

  const apontar = (event: PointerEvent<SVGRectElement>) => {
    const caixa = event.currentTarget.getBoundingClientRect();
    const px = event.clientX - caixa.left;
    const dia = Math.round(px / porDia) + 1;
    setAtivo(Math.min(Math.max(dia, 1), today));
  };

  const teclado = (event: KeyboardEvent<HTMLDivElement>) => {
    const atual = ativo ?? today;
    const proximo =
      event.key === "ArrowLeft" ? atual - 1 : event.key === "ArrowRight" ? atual + 1 : event.key === "Home" ? 1 : event.key === "End" ? today : null;
    if (proximo === null) return;
    event.preventDefault();
    setAtivo(Math.min(Math.max(proximo, 1), today));
  };

  // A dica fica à direita da mira; perto da borda, passa para a esquerda.
  // Ela anda por transform, para deslizar de um dia para o outro.
  const dicaX = diaAtivo ? x(diaAtivo.day) : 0;
  const dicaAEsquerda = dicaX > largura - 200 * s;
  const dicaTransform = dicaAEsquerda ? `translateX(calc(${dicaX - 12 * s}px - 100%))` : `translateX(${dicaX + 12 * s}px)`;
  const mesPorExtenso = monthLabel.toLocaleLowerCase("pt-BR");
  const nome = series.label.toLocaleLowerCase("pt-BR");
  const extra = diaAtivo && detail ? detail(diaAtivo.day) : null;

  return (
    <div
      ref={boxRef}
      className="relative rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
      role="group"
      tabIndex={0}
      aria-label={`Gráfico de linha de ${nome} em ${mesPorExtenso}, por dia: ${summary}. As setas leem dia a dia.`}
      onKeyDown={teclado}
      onFocus={() => setAtivo((dia) => dia ?? today)}
      onBlur={() => setAtivo(null)}
    >
      {largura > 0 && (
        <svg width={largura} height={altura} className="block overflow-visible" aria-hidden>
          {/* O véu da linha: a cor dela a 14% junto da curva, sumindo até a base. */}
          <defs>
            <linearGradient id={`${id}-${animationKey}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" style={{ stopColor: `var(${series.color})`, stopOpacity: 0.14 }} />
              <stop offset="100%" style={{ stopColor: `var(${series.color})`, stopOpacity: 0 }} />
            </linearGradient>
          </defs>
          {/* A grade: uma linha fina por marca, no tom da borda; o zero é a base. */}
          {marcas.map((valor, indice) => (
            <g key={valor}>
              <line x1={esquerda} x2={esquerda + plotW} y1={y(valor)} y2={y(valor)} className="stroke-border" strokeWidth={1} shapeRendering="crispEdges" />
              <text x={esquerda - 8 * s} y={y(valor)} dy="0.32em" textAnchor="end" className="fill-muted-foreground text-2xs tabular-nums">
                {rotulos[indice]}
              </text>
            </g>
          ))}

          {/* Os dias do mês, todos no eixo; hoje em destaque. */}
          {rotulosDosDias.map((day) => (
            <text
              key={day}
              x={x(day)}
              y={altura - 6 * s}
              textAnchor="middle"
              className={cn("text-2xs tabular-nums", day === today ? "fill-foreground font-semibold" : "fill-muted-foreground")}
            >
              {day}
            </text>
          ))}

          {/* A mira: o dia apontado. Desliza entre os dias (transform), e aparece esmaecendo. */}
          {diaAtivo && (
            <line
              x1={0}
              x2={0}
              y1={margem.top}
              y2={margem.top + plotH}
              style={{ transform: `translateX(${x(diaAtivo.day)}px)` }}
              className="animate-appear stroke-foreground/25 transition-transform duration-150 ease-arrive motion-reduce:transition-none"
              strokeWidth={1}
            />
          )}

          {/* A chave é a leitura: na troca, o véu e a linha nascem de novo e se escrevem outra vez. */}
          <path key={`veu-${animationKey}`} d={veu} fill={`url(#${id}-${animationKey})`} className="animate-wash" />

          {/* A linha se escreve do dia 1 até hoje (pathLength 1: o traço inteiro vale 1). */}
          <path
            key={animationKey}
            d={caminho}
            fill="none"
            pathLength={1}
            strokeDasharray={1}
            className={cn(series.stroke, "motion-safe:animate-draw")}
            strokeWidth={2}
            strokeLinejoin="round"
            strokeLinecap="round"
          />

          {/* O ponto: no dia apontado, ou no fim da linha (hoje). O anel na cor do cartão o separa da linha. */}
          <circle
            key={`ponto-${animationKey}`}
            cx={x(pontoDia.day)}
            cy={y(pontoDia.value ?? 0)}
            r={4 * s}
            className={cn(
              series.fill,
              "stroke-card [transform-box:fill-box] origin-center transition-[cx,cy] duration-150 ease-arrive motion-safe:animate-settle motion-reduce:transition-none",
            )}
            strokeWidth={2}
          />

          {/* A área que responde ao ponteiro: o desenho todo, maior que a linha. */}
          <rect
            x={esquerda}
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

      {/* A dica do dia: o número primeiro, o nome da linha depois. */}
      <div aria-live="polite" className="sr-only">
        {diaAtivo && `${diaPorExtenso(diaAtivo.at)}: ${valueFormat(diaAtivo.value ?? 0)} ${nome}${extra ? ` (${extra})` : ""}.`}
      </div>
      {diaAtivo && (
        <div
          aria-hidden
          className="pointer-events-none absolute top-2 left-0 z-10 min-w-40 animate-appear rounded-lg border bg-popover px-3 py-2 text-xs shadow-md transition-transform duration-150 ease-arrive motion-reduce:transition-none"
          style={{ transform: dicaTransform }}
        >
          <p className="mb-1.5 text-muted-foreground">{diaPorExtenso(diaAtivo.at)}</p>
          <p className="flex items-center gap-2">
            <span className={cn("h-0.5 w-3 shrink-0 rounded-full", series.bg)} />
            <span className="min-w-5 text-sm font-semibold tabular-nums">{valueFormat(diaAtivo.value ?? 0)}</span>
            <span className="text-muted-foreground">{series.label}</span>
          </p>
          {extra && <p className="mt-1 pl-5 text-muted-foreground tabular-nums">{extra}</p>}
        </div>
      )}

      <table className="sr-only">
        <caption>
          {series.label} por dia em {mesPorExtenso}, até hoje
        </caption>
        <thead>
          <tr>
            <th scope="col">Dia</th>
            <th scope="col">{series.label}</th>
          </tr>
        </thead>
        <tbody>
          {passados.map((d) => (
            <tr key={d.day}>
              <th scope="row">{d.day}</th>
              <td>{valueFormat(d.value ?? 0)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
