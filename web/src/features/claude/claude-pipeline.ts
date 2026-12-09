import type { ClaudeCritique, ClaudeSite } from "@/lib/api";
import { pluralize } from "@/lib/format";

/*
 * A criação de um site, do briefing à entrega, e o parecer da última crítica —
 * a parte que só faz conta: em que passo o site está, quais notas ficaram
 * abaixo da de aprovação e os problemas por gravidade.
 */

/** Feito, onde o site está, pela frente — ou parado à espera de uma pessoa. */
export type PipelineStepState = "done" | "current" | "todo" | "blocked";

export type PipelineStep = { key: string; label: string; state: PipelineStepState };

/** A nota que cada critério precisa atingir quando o motor ainda não diz qual é. */
export const NOTA_PADRAO = 9;

/** A nota mínima deste site: a que o motor informa ou, num motor de antes dela, a padrão. */
export const minScoreOf = (site: Pick<ClaudeSite, "notaMinima" | "pipeline"> | null | undefined) =>
  site?.notaMinima ?? site?.pipeline?.notaMinima ?? NOTA_PADRAO;

/**
 * A criação como uma linha: direção, textos, geração, revisão, as rodadas de
 * crítica e refino que o site já fez e a entrega. O site só é entregue quando
 * uma crítica dá a nota mínima em tudo; por isso a linha não promete um número
 * de rodadas: mostra as que aconteceram e onde ele está. No limite sem a nota,
 * a linha para em "Abaixo da nota", à espera de uma pessoa.
 *
 * @param critica o parecer da rodada mais recente, se houver
 * @param opcoes `semTextos`: o site foi gerado antes de a etapa de textos existir;
 *   `aceito`: foi entregue abaixo da nota, por decisão de uma pessoa
 */
export function pipelineSteps(
  pipeline: ClaudeSite["pipeline"],
  critica: ClaudeCritique | null,
  opcoes: { semTextos?: boolean; aceito?: boolean } = {},
): PipelineStep[] {
  const { fase } = pipeline;
  const entregue = fase === "entregue";
  const nasRodadas = fase === "critica" || fase === "refino" || fase === "abaixo_da_nota";
  const passos: Array<[key: string, label: string]> = [
    ["direcao", fase === "aprovacao" ? "Direção · esperando aprovação" : "Direção"],
    ...(opcoes.semTextos ? [] : ([["textos", "Textos"]] as Array<[string, string]>)),
    ["geracao", "Geração"],
    ["revisao", "Revisão"],
  ];
  // As rodadas que o site já começou. Entregue, a última é a da crítica que o aprovou (ou a do aceite).
  const feitas = entregue ? (critica?.rodada ?? pipeline.rodada) : nasRodadas ? Math.max(pipeline.rodada, 1) : 0;
  for (let rodada = 1; rodada <= feitas; rodada += 1) {
    passos.push([`critica-${rodada}`, `Crítica ${rodada}`]);
    // A última crítica não tem refino quando aprovou, quando o site parou nela ou enquanto ela roda.
    if (rodada < feitas || fase === "refino") passos.push([`refino-${rodada}`, `Refino ${rodada}`]);
  }
  if (!entregue && !nasRodadas) passos.push(["rodadas", "Crítica e refino"]);
  if (fase === "abaixo_da_nota") passos.push(["abaixo_da_nota", "Abaixo da nota"]);
  passos.push(["entregue", opcoes.aceito ? "Entregue como está" : "Entregue"]);

  const chave = fase === "critica" || fase === "refino" ? `${fase}-${pipeline.rodada}` : fase === "aprovacao" ? "direcao" : fase;
  const atual = passos.findIndex(([key]) => key === chave);
  return passos.map(([key, label], indice) => ({
    key,
    label,
    state: entregue || indice < atual ? "done" : indice === atual ? (key === "abaixo_da_nota" ? "blocked" : "current") : "todo",
  }));
}

/** O que a linha não diz sozinha: por que o site foi entregue, ou o que falta para ser. */
export function pipelineNote(
  pipeline: ClaudeSite["pipeline"],
  critica: ClaudeCritique | null,
  opcoes: { aceito?: boolean; minima?: number } = {},
): string | null {
  const minima = opcoes.minima ?? pipeline.notaMinima ?? NOTA_PADRAO;
  if (pipeline.fase === "entregue") {
    if (opcoes.aceito) return `Entregue como está, por decisão de uma pessoa, sem nota ${minima} em todos os critérios.`;
    return critica?.veredito === "aprovado" ? `A crítica da rodada ${critica.rodada} deu nota ${minima} ou mais em todos os critérios: o site foi entregue.` : null;
  }
  if (pipeline.fase === "abaixo_da_nota") {
    return `As ${pluralize(pipeline.rodadas, "rodada")} do limite terminaram sem nota ${minima} em todos os critérios. O site espera a sua decisão.`;
  }
  if (pipeline.fase === "critica" || pipeline.fase === "refino") {
    return `O site é entregue quando uma crítica der nota ${minima} ou mais em todos os critérios. Limite: ${pluralize(pipeline.rodadas, "rodada")}.`;
  }
  return null;
}

/* ---- a última crítica -------------------------------------------------- */

/** Os critérios do parecer, na ordem em que o motor os escreve. */
const CRITERIOS: Array<[key: string, label: string]> = [
  ["mercado", "Padrão de mercado"],
  ["abertura", "Abertura"],
  ["unicidade", "Unicidade"],
  ["composicao", "Composição"],
  ["tipografia", "Tipografia"],
  ["espacamento", "Espaçamento"],
  ["responsividade", "Responsividade"],
  ["movimento", "Movimento"],
  ["texto", "Texto"],
  ["acabamento", "Acabamento"],
];

/** O nome de um critério na tela; o que a tela não conhece sai com o nome que veio. */
export const criterionLabel = (key: string) => CRITERIOS.find(([chave]) => chave === key)?.[1] ?? key;

export type CritiqueScore = { key: string; label: string; score: number; passing: boolean };

/** As notas na ordem do motor; um critério que a tela não conhece vai ao fim, com o nome que veio. */
export function critiqueScores(notas: ClaudeCritique["notas"], minima = NOTA_PADRAO): CritiqueScore[] {
  const conhecidos = new Set(CRITERIOS.map(([key]) => key));
  const ordem = [
    ...CRITERIOS.filter(([key]) => typeof notas[key] === "number"),
    ...Object.keys(notas)
      .filter((key) => !conhecidos.has(key) && typeof notas[key] === "number")
      .map((key): [string, string] => [key, key]),
  ];
  return ordem.map(([key, label]) => ({ key, label, score: notas[key], passing: notas[key] >= minima }));
}

/** A média das notas, com uma casa: "8,6". */
export function scoresAverage(notas: ClaudeCritique["notas"]): number | null {
  const valores = Object.values(notas).filter((nota) => typeof nota === "number");
  return valores.length ? Math.round((valores.reduce((soma, nota) => soma + nota, 0) / valores.length) * 10) / 10 : null;
}

export const formatScore = (nota: number) => nota.toLocaleString("pt-BR", { maximumFractionDigits: 1 });

/** "O site é entregue com 9 em todos…": o que as notas dizem, numa frase — a cor sozinha não basta. */
export function scoresSentence(scores: CritiqueScore[], minima = NOTA_PADRAO): string {
  const abaixo = scores.filter((score) => !score.passing).map((score) => score.label.toLowerCase());
  const regra = `Notas de 0 a 10; o site é entregue quando todas chegam a ${minima}.`;
  if (abaixo.length === 0) return `${regra} Todas chegaram.`;
  const lista = abaixo.length > 1 ? `${abaixo.slice(0, -1).join(", ")} e ${abaixo.at(-1)}` : abaixo[0];
  return `${regra} ${abaixo.length > 1 ? "Faltam" : "Falta"}: ${lista}.`;
}

export type ScoreRound = { rodada: number; media: number; menor: number; abaixo: number; aprovado: boolean };

/** A nota de cada rodada, da primeira à última: é por ela que se vê se as rodadas estão rendendo. */
export function scoreRounds(evolucao: ClaudeSite["evolucao"], minima = NOTA_PADRAO): ScoreRound[] {
  return (evolucao ?? []).map((rodada) => ({
    rodada: rodada.rodada,
    media: rodada.media,
    menor: rodada.menor,
    abaixo: Object.values(rodada.notas).filter((nota) => typeof nota === "number" && nota < minima).length,
    aprovado: rodada.veredito === "aprovado",
  }));
}

/** "A média subiu de 7,8 para 8,6 em 3 rodadas", ou o aviso de que parou de subir. */
export function scoreTrend(rodadas: ScoreRound[]): string | null {
  if (rodadas.length < 2) return null;
  const primeira = rodadas[0];
  const ultima = rodadas[rodadas.length - 1];
  const penultima = rodadas[rodadas.length - 2];
  const geral = ultima.media > primeira.media ? "subiu" : ultima.media < primeira.media ? "caiu" : "ficou";
  const frase =
    geral === "ficou"
      ? `A média ficou em ${formatScore(ultima.media)} nas ${rodadas.length} rodadas.`
      : `A média ${geral} de ${formatScore(primeira.media)} para ${formatScore(ultima.media)} em ${rodadas.length} rodadas.`;
  return ultima.media <= penultima.media && !ultima.aprovado ? `${frase} A última rodada não melhorou a nota.` : frase;
}

type Problem = ClaudeCritique["problemas"][number];

const GRAVIDADES: Array<{ value: Problem["gravidade"]; label: string; singular: string; plural: string }> = [
  { value: "grave", label: "Graves", singular: "grave", plural: "graves" },
  { value: "media", label: "Médios", singular: "médio", plural: "médios" },
  { value: "leve", label: "Leves", singular: "leve", plural: "leves" },
];

export type CritiqueGroup = { gravidade: Problem["gravidade"]; label: string; items: Problem[] };

/** Os problemas por gravidade, do mais grave ao mais leve; grupo vazio fica de fora. */
export function critiqueGroups(problemas: Problem[]): CritiqueGroup[] {
  return GRAVIDADES.map(({ value, label }) => ({
    gravidade: value,
    label,
    items: problemas.filter((problema) => problema.gravidade === value),
  })).filter((grupo) => grupo.items.length > 0);
}

/** "9 problemas apontados: 2 graves, 4 médios e 3 leves". */
export function problemsSummary(problemas: Problem[]): string {
  const partes = GRAVIDADES.map(({ value, singular, plural }) => {
    const quantos = problemas.filter((problema) => problema.gravidade === value).length;
    return quantos > 0 ? pluralize(quantos, singular, plural) : null;
  }).filter((parte): parte is string => parte !== null);
  const total = pluralize(problemas.length, "problema apontado", "problemas apontados");
  if (partes.length === 0) return total;
  const lista = partes.length > 1 ? `${partes.slice(0, -1).join(", ")} e ${partes.at(-1)}` : partes[0];
  return `${total}: ${lista}`;
}

/** Acima disto, a lista de problemas começa fechada: o resumo e as notas ficam à vista. */
export const MUITOS_PROBLEMAS = 4;
