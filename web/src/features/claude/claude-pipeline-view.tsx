import { useState } from "react";
import { Check, ChevronRight, Circle, CircleDot, Loader2, PauseCircle } from "lucide-react";
import type { ClaudeCritique, ClaudeSite } from "@/lib/api";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import {
  MUITOS_PROBLEMAS,
  criterionLabel,
  critiqueGroups,
  critiqueScores,
  formatScore,
  minScoreOf,
  pipelineNote,
  pipelineSteps,
  problemsSummary,
  scoreRounds,
  scoreTrend,
  scoresAverage,
  scoresSentence,
  type PipelineStepState,
} from "./claude-pipeline";

const stepClass: Record<PipelineStepState, string> = {
  done: "border-transparent text-muted-foreground",
  current: "border-info/30 bg-info/10 font-medium text-info",
  todo: "border-transparent text-muted-foreground/70",
  blocked: "border-warning/40 bg-warning/10 font-medium text-warning",
};

/** O estado do passo por extenso, para quem não vê a cor nem o ícone. */
const stepText: Record<PipelineStepState, string> = {
  done: "concluído",
  current: "é onde o site está",
  todo: "pela frente",
  blocked: "o site parou aqui e espera uma decisão",
};

/** O site foi gerado antes de a etapa de textos existir: ela não aparece na linha dele. */
const semTextos = (site: ClaudeSite) =>
  site.pipeline.fase !== "textos" &&
  site.etapas.some((etapa) => etapa.etapa === "geracao") &&
  !site.etapas.some((etapa) => etapa.etapa === "textos");

/**
 * Onde o site está na criação: direção, textos, geração, revisão, as rodadas
 * de crítica e refino que ele já fez, e a entrega. É uma linha só, que quebra
 * em telas estreitas; embaixo, a regra da entrega numa frase.
 */
export function ClaudePipelineLine({
  site,
  running,
}: {
  site: ClaudeSite;
  /** Há uma execução deste site rodando agora: o passo atual gira. */
  running: boolean;
}) {
  const opcoes = { semTextos: semTextos(site), aceito: Boolean(site.aceito), minima: minScoreOf(site) };
  const passos = pipelineSteps(site.pipeline, site.critica, opcoes);
  const nota = pipelineNote(site.pipeline, site.critica, opcoes);

  return (
    <div className="space-y-1.5">
      <ol aria-label="Andamento da criação do site" className="flex flex-wrap items-center gap-x-0.5 gap-y-1 text-xs">
        {passos.map((passo, indice) => (
          <li key={passo.key} className="flex items-center gap-0.5">
            {indice > 0 && <ChevronRight className="size-3 shrink-0 text-muted-foreground/50" aria-hidden />}
            <span
              aria-current={passo.state === "current" || passo.state === "blocked" ? "step" : undefined}
              className={cn("inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5", stepClass[passo.state])}
            >
              {passo.state === "done" ? (
                <Check className="size-3 shrink-0 text-success" aria-hidden />
              ) : passo.state === "current" ? (
                running ? (
                  <Loader2 className="size-3 shrink-0 animate-spin" aria-hidden />
                ) : (
                  <CircleDot className="size-3 shrink-0" aria-hidden />
                )
              ) : passo.state === "blocked" ? (
                <PauseCircle className="size-3 shrink-0" aria-hidden />
              ) : (
                <Circle className="size-3 shrink-0" aria-hidden />
              )}
              {passo.label}
              <span className="sr-only">, {stepText[passo.state]}</span>
            </span>
          </li>
        ))}
      </ol>
      {nota && <p className="text-xs text-muted-foreground">{nota}</p>}
    </div>
  );
}

const severityVariant = { grave: "destructive", media: "warning", leve: "outline" } as const;

/** Parecer mais longo que isto começa encurtado, com "Ler o parecer inteiro". */
const PARECER_CURTO = 280;

/**
 * As notas de cada rodada, lado a lado: a média, a menor nota e quantos
 * critérios ainda faltam. É o que diz se vale rodar mais uma rodada.
 */
function ScoreHistory({ evolucao, minima }: { evolucao: ClaudeSite["evolucao"]; minima: number }) {
  const rodadas = scoreRounds(evolucao, minima);
  if (rodadas.length < 2) return null;
  return (
    <div className="space-y-1.5">
      <h5 className="text-xs font-medium">Notas por rodada</h5>
      <div className="max-w-md overflow-x-auto">
        <table className="w-full min-w-64 text-xs">
          <thead className="text-left text-muted-foreground">
            <tr>
              <th className="py-1 pr-3 font-medium">Rodada</th>
              <th className="py-1 pr-3 font-medium">Média</th>
              <th className="py-1 pr-3 font-medium">Menor nota</th>
              <th className="py-1 font-medium">Abaixo de {minima}</th>
            </tr>
          </thead>
          <tbody className="divide-y border-t">
            {rodadas.map((rodada) => (
              <tr key={rodada.rodada}>
                <td className="py-1 pr-3 tabular-nums">{rodada.rodada}</td>
                <td className="py-1 pr-3 font-medium tabular-nums">{formatScore(rodada.media)}</td>
                <td className={cn("py-1 pr-3 tabular-nums", rodada.menor < minima && "text-warning")}>{rodada.menor}</td>
                <td className="py-1 tabular-nums">{rodada.abaixo === 0 ? "nenhum" : rodada.abaixo}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {scoreTrend(rodadas) && <p className="text-xs text-muted-foreground">{scoreTrend(rodadas)}</p>}
    </div>
  );
}

/**
 * O parecer da última crítica: o veredito, as notas contra a nota mínima, a
 * evolução por rodada, o resumo e os problemas por gravidade. É o que diz por
 * que o site ainda está sendo trabalhado — ou por que foi dado por pronto.
 */
export function ClaudeCritiqueCard({
  critica,
  minima = 9,
  evolucao,
}: {
  critica: ClaudeCritique;
  /** A nota que cada critério precisa atingir para o site ser entregue. */
  minima?: number;
  /** As notas de cada rodada, quando o motor as informa. */
  evolucao?: ClaudeSite["evolucao"];
}) {
  const notas = critiqueScores(critica.notas, minima);
  const grupos = critiqueGroups(critica.problemas);
  const aprovado = critica.veredito === "aprovado";
  const longo = critica.resumo.length > PARECER_CURTO;
  const [inteiro, setInteiro] = useState(false);
  const media = critica.media ?? scoresAverage(critica.notas);
  const pedir = critica.pedirAoCliente ?? [];

  return (
    <section aria-labelledby="claude-critica" className="@container space-y-4 rounded-xl border bg-muted/20 p-4">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <h4 id="claude-critica" className="text-sm font-semibold">
          Última crítica · rodada {critica.rodada}
        </h4>
        <Badge variant={aprovado ? "success" : "warning"}>{aprovado ? "Aprovou o site" : "Pediu refino"}</Badge>
        {media !== null && (
          <span className="ml-auto text-xs text-muted-foreground">
            Média <span className="text-numeral text-foreground tabular-nums">{formatScore(media)}</span>
          </span>
        )}
      </div>

      {notas.length > 0 && (
        <div className="space-y-1.5">
          <dl className="grid grid-cols-2 gap-x-4 text-xs @lg:grid-cols-5">
            {notas.map((nota) => (
              <div key={nota.key} className="flex items-baseline justify-between gap-2 border-b py-1">
                <dt className="truncate text-muted-foreground first-letter:uppercase" title={nota.label}>
                  {nota.label}
                </dt>
                <dd className={cn("font-medium tabular-nums", !nota.passing && "text-warning")}>{nota.score}</dd>
              </div>
            ))}
          </dl>
          <p className="text-xs text-muted-foreground">{scoresSentence(notas, minima)}</p>
        </div>
      )}

      <ScoreHistory evolucao={evolucao} minima={minima} />

      <div>
        <p className={cn("max-w-prose text-sm leading-relaxed text-muted-foreground", longo && !inteiro && "line-clamp-5")}>
          {critica.resumo}
        </p>
        {longo && (
          <Button variant="link" size="xs" className="px-0" aria-expanded={inteiro} onClick={() => setInteiro((valor) => !valor)}>
            {inteiro ? "Mostrar menos" : "Ler o parecer inteiro"}
          </Button>
        )}
      </div>

      {critica.problemas.length > 0 && (
        <details open={critica.problemas.length <= MUITOS_PROBLEMAS} className="text-xs">
          <summary className="cursor-pointer font-medium select-none hover:text-foreground">
            {problemsSummary(critica.problemas)}
          </summary>
          <div className="mt-2 space-y-3">
            {grupos.map((grupo) => (
              <div key={grupo.gravidade} className="space-y-1.5">
                <h5 className="flex items-center gap-2">
                  <Badge variant={severityVariant[grupo.gravidade]}>{grupo.label}</Badge>
                  <span className="tabular-nums text-muted-foreground">{grupo.items.length}</span>
                </h5>
                <ul className="grid gap-1.5 @2xl:grid-cols-2">
                  {grupo.items.map((problema, indice) => (
                    <li key={indice} className="space-y-0.5 rounded-md border bg-muted/30 px-2.5 py-2 leading-relaxed">
                      <p className="font-medium">
                        {problema.onde}
                        {problema.criterio && (
                          <span className="ml-2 font-normal text-muted-foreground">{criterionLabel(problema.criterio)}</span>
                        )}
                      </p>
                      <p>{problema.problema}</p>
                      <p className="text-muted-foreground">Correção pedida: {problema.correcao}</p>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </details>
      )}

      {pedir.length > 0 && (
        <div className="space-y-1 text-xs">
          <h5 className="font-medium">Só o cliente resolve</h5>
          <ul className="list-disc space-y-0.5 pl-4 text-muted-foreground">
            {pedir.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
          <p className="text-muted-foreground">Não pesa nas notas. Entra na mensagem de “O que pedir ao cliente”, em Briefing.</p>
        </div>
      )}
    </section>
  );
}
