import { Fragment, memo, type ReactNode } from "react";
import { Copy, EyeOff, FolderTree, StickyNote, UserRound } from "lucide-react";
import type { Project } from "@/lib/api";
import type { TagsController } from "@/features/tags/use-tags";
import { describeMaterial, formatDate, pluralize, projectIdentity } from "@/lib/format";
import { Reason } from "@/components/disabled-hint";
import { When } from "@/components/when";
import { Checkbox } from "@/components/ui/checkbox";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { groupByDate } from "./date-groups";
import { lastActivityOf } from "./last-activity";
import { ProjectActions, useStepBlock, type ProjectActionHandlers } from "./project-actions";
import { ProjectLinks, ProjectOrigin } from "./project-links";
import { ProjectTags } from "./project-tags";
import { SiteEngineBadges } from "./site-engine-badge";
import { StageBadge } from "./stage-badge";
import { stageOf, toneClass, type StageView } from "./stage";

/**
 * A lista de projetos: uma tabela a partir de 810px e, abaixo disso, cartões
 * compactos com a mesma informação na mesma ordem — projeto, etapa, última
 * atividade, próximo passo e a ação.
 *
 * A coluna do projeto é a que cresce: as outras têm largura fixa, a medida
 * do que cabe nelas (o selo mais longo, a frase do passo em três linhas, o
 * botão com os dois endereços ao lado e o "⋯", numa linha só). Cada célula
 * tem no máximo duas linhas de texto, para a linha ficar baixa: no projeto, o
 * domínio com os selos (a ferramenta do site e as tags) logo depois dele, e
 * embaixo a origem com o material e as anotações da equipe. Abaixo de 1152px
 * a última atividade desce para baixo do selo de etapa, numa linha só, para o
 * nome não ser espremido. O botão da ação tem sempre a mesma largura. Um fio
 * vertical curto separa as colunas em cada linha (`cell-divider`), preso à
 * linha de cima.
 *
 * As faixas de data (Hoje, Ontem, 7 dias…) são um rótulo de seção no fundo do
 * cartão, no desenho do cabeçalho da tabela: texto pequeno, a contagem em
 * cinza, respiro em cima e o fio de 1px embaixo — sem barra preenchida nem
 * linha grossa, que pesavam mais que os próprios projetos. A faixa se separa
 * deles pela altura e pela tipografia.
 * Ela fica presa ao topo enquanto a faixa rola: o da página abaixo de 1440px,
 * e o da própria lista a partir dali (`lateral:`), onde a página tem a altura
 * da janela e a lista rola dentro do cartão, com o cabeçalho da tabela preso
 * em cima e a faixa logo abaixo dele.
 *
 * As linhas alternam o fundo (o branco do cartão e `card-alt`) ao longo da
 * lista inteira, e não por faixa.
 *
 * Substitui a grade de cartões e a tabela antigas. A grade gastava seis
 * linhas fixas por projeto para dizer menos que uma linha daqui, e a
 * alternância entre as duas era mais um controle sem resposta nova.
 */

export type ProjectTableProps = {
  projects: Project[];
  tags: TagsController;
  /** Em quantos projetos cada tag está — o número ao lado dela no seletor. */
  tagUsage: Map<string, number>;
  onOpen: (project: Project) => void;
  onTagsChange: (project: Project, tagIds: string[]) => void;
  selectedIds: ReadonlySet<string>;
  onToggleSelect: (projectId: string) => void;
  /**
   * As ações de cada projeto — um objeto estável (as linhas são memorizadas).
   * Sem a área de aprovação configurada, `onPublishToApprovalArea` vem vazio.
   */
  actions: ProjectActionHandlers;
  /**
   * A data que separa a lista em faixas (Hoje, Ontem, Últimos 7 dias…), quando
   * a ordem é por data. `null`: a lista corre sem faixas — nenhuma faixa
   * descreveria a ordem por prioridade ou por nome.
   */
  groupDate?: ((project: Project) => Date) | null;
  /** O "agora" das faixas: o instante da leitura, o mesmo do rodapé. */
  reference: number;
};

export function ProjectTable({
  projects,
  tags,
  tagUsage,
  onOpen,
  onTagsChange,
  selectedIds,
  onToggleSelect,
  actions,
  groupDate = null,
  reference,
}: ProjectTableProps) {
  const selecting = selectedIds.size > 0;
  const faixas = groupDate
    ? groupByDate(projects, groupDate, reference)
    : [{ key: "todos", label: "", items: projects }];
  // A cascata de chegada: a posição na lista, até a 8ª (160ms no total).
  const ordem = new Map(projects.map((project, index) => [project.id, index]));
  // O fundo alternado segue a ordem em que as linhas aparecem, faixa após faixa.
  const naTela = new Map(faixas.flatMap((faixa) => faixa.items).map((project, index) => [project.id, index]));
  const row = (project: Project) => ({
    key: project.id,
    delay: Math.min(ordem.get(project.id) ?? 0, 8) * 20,
    alt: (naTela.get(project.id) ?? 0) % 2 === 1,
    project,
    tags,
    tagUsage,
    onOpen,
    onTagsChange,
    selected: selectedIds.has(project.id),
    selecting,
    onToggleSelect,
    actions,
  });

  return (
    <>
      <table className="hidden w-full table-fixed text-sm tabela:table">
        <caption className="sr-only">Projetos, com a etapa, a última atividade e o próximo passo de cada um</caption>
        {/* O projeto fica com o que sobra; a situação tem três linhas de frase, e
            a ação, os dois ícones, o botão do passo e o "⋯". */}
        <colgroup>
          <col className="w-11" />
          <col />
          <col className="w-44" />
          <col className="hidden w-48 xl:table-column" />
          <col className="w-84" />
          <col className="w-action" />
        </colgroup>
        {/* Preso ao topo da lista quando ela rola dentro do cartão (`lateral:`).
            A linha de baixo vira sombra ali: a borda de uma célula presa fica
            para trás na rolagem. */}
        <thead className="text-xs text-muted-foreground lateral:sticky lateral:top-0 lateral:z-20 lateral:bg-card lateral:shadow-[inset_0_-1px_0_var(--color-border)]">
          <tr className="border-b lateral:border-b-0">
            <th scope="col" className="py-2 pl-4 text-left">
              <span className="sr-only">Seleção</span>
            </th>
            <Th>Projeto</Th>
            <Th className="text-center">Etapa</Th>
            <Th className="hidden xl:table-cell">Última atividade</Th>
            <Th>Situação</Th>
            <Th className="pr-4 text-right">Ação</Th>
          </tr>
        </thead>
        <tbody>
          {faixas.map((faixa) => (
            <Fragment key={faixa.key}>
              {groupDate && (
                <tr>
                  {/* Presa ao topo enquanto a faixa rola (na lista, logo abaixo do
                      cabeçalho): diz de quando é o que está na tela. Ocupa as colunas
                      visíveis — cinco, e seis quando a da última atividade aparece:
                      passar disso criaria uma coluna fantasma, que espreme as outras. */}
                  {[
                    { span: 5, className: "xl:hidden" },
                    { span: 6, className: "hidden xl:table-cell" },
                  ].map((celula) => (
                    <th
                      key={celula.span}
                      colSpan={celula.span}
                      scope="colgroup"
                      className={cn("sticky top-14 z-10 text-left lateral:top-8", faixaClass, celula.className)}
                    >
                      <FaixaLabel faixa={faixa} />
                    </th>
                  ))}
                </tr>
              )}
              {faixa.items.map((project) => {
                const props = row(project);
                return <ProjectRow {...props} key={props.key} />;
              })}
            </Fragment>
          ))}
        </tbody>
      </table>

      <div className="tabela:hidden">
        {faixas.map((faixa) => (
          <section key={faixa.key} aria-label={faixa.label || "Projetos"}>
            {groupDate && (
              <h3 className={cn("sticky top-26 z-10 md:top-14", faixaClass)}>
                <FaixaLabel faixa={faixa} />
              </h3>
            )}
            <ul className="divide-y border-b last:border-b-0" aria-label={faixa.label || "Projetos"}>
              {faixa.items.map((project) => {
                const props = row(project);
                return <ProjectCardItem {...props} key={props.key} />;
              })}
            </ul>
          </section>
        ))}
      </div>
    </>
  );
}

/*
 * A faixa no fundo do cartão, com o respiro em cima: o rótulo fica junto dos
 * projetos dele, longe dos de antes. O fio de baixo é o do cabeçalho da
 * tabela, em sombra, porque a borda de uma célula presa fica para trás.
 */
const faixaClass = "bg-card px-4 pt-4 pb-1.5 text-xs font-semibold shadow-[inset_0_-1px_0_var(--color-border)]";

function FaixaLabel({ faixa }: { faixa: { label: string; items: unknown[] } }) {
  return (
    <span className="flex items-baseline gap-1.5">
      {faixa.label}
      <span className="font-normal text-muted-foreground tabular-nums">{faixa.items.length}</span>
    </span>
  );
}

function Th({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <th scope="col" className={cn("px-3 py-2 text-left font-medium", className)}>
      {children}
    </th>
  );
}

type RowProps = {
  project: Project;
  tags: TagsController;
  /** Em quantos projetos cada tag está — o número ao lado dela no seletor. */
  tagUsage: Map<string, number>;
  onOpen: (project: Project) => void;
  onTagsChange: (project: Project, tagIds: string[]) => void;
  selected: boolean;
  selecting: boolean;
  onToggleSelect: (projectId: string) => void;
  actions: ProjectActionHandlers;
  /** Linha de posição ímpar na lista: o fundo alternado. */
  alt?: boolean;
  /**
   * O atraso da chegada, em ms. Uma linha sobe esmaecendo só quando entra na
   * tela (outra aba, outro filtro, a primeira leitura); a releitura da lista
   * não a anima de novo.
   */
  delay?: number;
};

/**
 * O que vai na linha do projeto: quem ele é (o domínio; o nome só quando é
 * outro), o material e a última atividade. Calculado uma vez por render.
 */
function useRowData(project: Project) {
  const identity = projectIdentity(project);
  const stage = stageOf(project);
  const activity = lastActivityOf(project);
  const title = identity.domain ?? identity.label;
  const subtitle = identity.label !== title ? identity.label : "";
  const material = materialOf(project);
  return { identity, stage, activity, title, subtitle, material };
}

/** O responsável e a observação interna, quando a equipe os definiu. */
function ProjectNotes({ project, className }: { project: Project; className?: string }) {
  const responsavel = project.details?.responsible ?? null;
  const nota = project.details?.note ?? null;
  const oculto = project.details?.hidden ?? null;
  if (!responsavel && !nota && !oculto) return null;
  return (
    <div className={cn("flex min-w-0 items-center gap-x-3 overflow-hidden text-xs text-muted-foreground", className)}>
      {oculto && (
        <span className="inline-flex shrink-0 items-center gap-1">
          <EyeOff className="size-3" aria-hidden />
          Oculto{oculto.by ? ` por ${oculto.by}` : ""} em {formatDate(oculto.at)}
        </span>
      )}
      {responsavel && (
        <span className="inline-flex shrink-0 items-center gap-1 text-foreground/80">
          <UserRound className="size-3" aria-hidden />
          <span className="sr-only">Responsável:</span>
          {responsavel}
        </span>
      )}
      {nota && (
        <span className="inline-flex max-w-full min-w-0 items-center gap-1" title={nota}>
          <StickyNote className="size-3 shrink-0" aria-hidden />
          <span className="sr-only">Observação:</span>
          <span className="truncate">{nota}</span>
        </span>
      )}
    </div>
  );
}

/** O material numa frase curta: a contagem real e se há briefing. */
function materialOf(project: Project): { main: string; sub: string | null; full: string } {
  const full = describeMaterial(project);
  if (project.fileCount === 0 && project.folderCount === 0) {
    return { main: project.source === "panel" ? "Sem arquivos" : "Pasta vazia", sub: null, full };
  }
  const briefing =
    project.claude?.briefing?.state === "ok"
      ? "briefing do Claude"
      : project.brief
        ? "com briefing"
        : project.source === "panel"
          ? null
          : "sem briefing";
  return { main: pluralize(project.fileCount, "arquivo"), sub: briefing, full };
}

function NextStepText({
  project,
  stage,
  approvalAreaReady,
  className,
}: {
  project: Project;
  stage: StageView;
  approvalAreaReady: boolean;
  className?: string;
}) {
  const { reason } = useStepBlock(project, approvalAreaReady);
  return (
    <div className={cn("min-w-0 space-y-0.5", className)}>
      {/* Só o porquê: o selo diz onde o projeto está e o botão, o que fazer —
          o passo por extenso aqui repetia os dois. Com um motivo de bloqueio,
          ele toma o lugar da segunda linha: a altura da linha é fixa. */}
      <p
        className={cn("text-sm", stage.problem ? toneClass[stage.tone].text : "text-foreground/85", reason ? "line-clamp-1" : "line-clamp-2")}
        title={stage.detail}
      >
        {stage.detail}
      </p>
      {reason && (
        <Reason className="[&>span]:line-clamp-1" >
          {reason}
        </Reason>
      )}
    </div>
  );
}

function ActivityText({
  activity,
  className,
  compact = false,
}: {
  activity: ReturnType<typeof lastActivityOf>;
  className?: string;
  /** Sob o selo de etapa: menor, e nada quando não há atividade. */
  compact?: boolean;
}) {
  if (!activity) return compact ? null : <span className="text-muted-foreground">—</span>;
  const titulo = [activity.title, activity.detail].filter(Boolean).join(" · ");
  // Sob o selo, numa linha só: quando e o quê, como no cartão do celular.
  if (compact) {
    return (
      <p className={cn("truncate text-xs text-muted-foreground", className)} title={titulo}>
        <When at={activity.at} className="text-foreground" /> · {activity.title}
      </p>
    );
  }
  return (
    <div className={cn("min-w-0 space-y-0.5", className)}>
      <When at={activity.at} className="font-medium" />
      <p className="truncate text-xs text-muted-foreground" title={titulo}>
        {activity.title}
        {activity.by ? ` · ${activity.by}` : ""}
      </p>
    </div>
  );
}

/**
 * Outra coleta do mesmo domínio chegou antes desta: o cliente mandou o
 * material de novo. Fica na linha dos selos, no desenho das tags, mas não é
 * uma — o painel calcula, ninguém aplica nem tira.
 */
function DuplicateBadge({ project }: { project: Project }) {
  if (!project.duplicate) return null;
  return (
    <span
      className="inline-flex h-5 shrink-0 items-center gap-1.5 rounded-sm border bg-card px-1.5 text-2xs font-medium text-foreground/80"
      title={`Outra coleta de ${project.domain ?? "este domínio"} chegou antes desta.`}
    >
      <Copy className="size-3" aria-hidden />
      Duplicado
    </span>
  );
}

function ProjectName({
  title,
  subtitle,
  fullName,
  isNew,
  onClick,
}: {
  title: string;
  /** O nome do projeto, quando é outro que o domínio: vai ao lado dele, mais leve. */
  subtitle: string;
  fullName: string;
  /** Ninguém abriu ainda: a bolinha amarela à esquerda do nome. */
  isNew: boolean;
  onClick: () => void;
}) {
  return (
    <div className="flex min-w-0 items-baseline gap-2">
      {isNew && (
        <span className="size-2 shrink-0 self-center rounded-full bg-yellow-400" title="Novo — ninguém abriu ainda">
          <span className="sr-only">Novo, ainda não aberto:</span>
        </span>
      )}
      {/* A linha inteira responde ao clique, mas é este botão que entra na
          ordem do teclado. */}
      <button
        type="button"
        className="block max-w-full min-w-0 shrink-0 truncate rounded-sm text-left font-semibold outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:ring-offset-2 focus-visible:ring-offset-card"
        title={fullName}
        onClick={(event) => {
          event.stopPropagation();
          onClick();
        }}
      >
        {title}
      </button>
      {subtitle && (
        <span className="min-w-0 truncate text-xs text-muted-foreground" title={subtitle}>
          {subtitle}
        </span>
      )}
    </div>
  );
}

const ProjectRow = memo(function ProjectRow({
  project,
  tags,
  tagUsage,
  onOpen,
  onTagsChange,
  selected,
  selecting,
  onToggleSelect,
  actions,
  alt = false,
  delay = 0,
}: RowProps) {
  const { identity, stage, activity, title, subtitle, material } = useRowData(project);
  const abrir = () => (selecting ? onToggleSelect(project.id) : onOpen(project));
  const fullName = identity.renamed ? `${identity.label} · pasta: ${project.name}` : project.name || title;

  return (
    <tr
      onClick={abrir}
      style={{ animationDelay: `${delay}ms` }}
      className={cn(
        "group/row h-row-narrow animate-rise xl:h-row cursor-pointer border-b align-top transition-colors last:border-b-0 hover:bg-muted/50",
        selected ? "bg-primary/5 hover:bg-primary/8" : alt && "bg-card-alt",
      )}
    >
      <td className="py-3 pr-3 pl-4">
        <Checkbox
          checked={selected}
          onClick={(event) => event.stopPropagation()}
          onCheckedChange={() => onToggleSelect(project.id)}
          aria-label={`Selecionar ${title}`}
          className="mt-0.5"
        />
      </td>
      <td className="cell-divider px-3 py-3">
        {/* Duas linhas: o domínio com os selos logo depois dele (o nome nunca
            cede lugar aos selos: o que não cabe deles vira "+N" ou some no
            corte); embaixo, a origem com o material e, no fim, as anotações
            da equipe. Os selos esmaecem no último rem: quando a coluna aperta,
            o corte some em vez de partir um selo ao meio. */}
        <div className="flex h-5 min-w-0 items-center gap-2">
          <ProjectName title={title} subtitle={subtitle} fullName={fullName} isNew={project.isNew} onClick={abrir} />
          <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-hidden [mask-image:linear-gradient(to_right,black_calc(100%-1rem),transparent)]">
            <DuplicateBadge project={project} />
            <SiteEngineBadges project={project} />
            <ProjectTags
              project={project}
              tags={tags}
              usage={tagUsage}
              onChange={onTagsChange}
              singleLine
              maxVisible={1}
              quietAdd
              className="min-w-0 shrink"
            />
          </div>
        </div>
        <div className="mt-1 flex min-w-0 items-center gap-3">
          <ProjectOrigin project={project} material={material} compact />
          <ProjectNotes project={project} className="max-w-1/2 shrink-0" />
        </div>
      </td>
      {/* O selo na largura da coluna, o mesmo para todas as etapas, e no meio
          da altura da linha — abaixo de 1152px, com a atividade embaixo, no topo. */}
      <td className="cell-divider px-3 py-3 xl:align-middle">
        <StageBadge view={stage} className="flex w-full justify-center" />
        {/* Sem a coluna própria (abaixo de 1152px), a última atividade fica sob a etapa. */}
        <ActivityText activity={activity} className="mt-1.5 xl:hidden" compact />
      </td>
      <td className="cell-divider hidden px-3 py-3 xl:table-cell">
        <ActivityText activity={activity} />
      </td>
      <td className="cell-divider px-3 py-3">
        <NextStepText project={project} stage={stage} approvalAreaReady={Boolean(actions.onPublishToApprovalArea)} />
      </td>
      <td className="cell-divider py-3 pr-4 pl-3">
        {/* Os endereços, o botão do passo e o "⋯", nessa ordem, numa linha só. */}
        <ProjectActions project={project} {...actions} uniform beside={<ProjectLinks project={project} layout="inline" />} />
      </td>
    </tr>
  );
});

const ProjectCardItem = memo(function ProjectCardItem({
  project,
  tags,
  tagUsage,
  onOpen,
  onTagsChange,
  selected,
  selecting,
  onToggleSelect,
  actions,
  alt = false,
  delay = 0,
}: RowProps) {
  const { identity, stage, activity, title, subtitle, material } = useRowData(project);
  const abrir = () => (selecting ? onToggleSelect(project.id) : onOpen(project));
  const fullName = identity.renamed ? `${identity.label} · pasta: ${project.name}` : project.name || title;

  return (
    <li
      onClick={abrir}
      style={{ animationDelay: `${delay}ms` }}
      className={cn(
        "h-card animate-rise cursor-pointer space-y-2.5 overflow-hidden px-4 py-3.5 transition-colors pointer-coarse:h-card-touch",
        selected ? "bg-primary/5" : alt && "bg-card-alt",
      )}
    >
      <div className="flex items-start gap-3">
        <Checkbox
          checked={selected}
          onClick={(event) => event.stopPropagation()}
          onCheckedChange={() => onToggleSelect(project.id)}
          aria-label={`Selecionar ${title}`}
          className="mt-0.5"
        />
        <div className="min-w-0 flex-1">
          <ProjectName title={title} subtitle={subtitle} fullName={fullName} isNew={project.isNew} onClick={abrir} />
        </div>
        <StageBadge view={stage} className="max-w-1/2" />
      </div>
      <ProjectOrigin project={project} material={material} className="pl-7" />
      <p className="truncate pl-7 text-xs text-muted-foreground">
        {activity ? (
          <>
            <When at={activity.at} className="text-foreground" /> · {activity.title}
          </>
        ) : (
          "—"
        )}
      </p>
      <NextStepText
        project={project}
        stage={stage}
        approvalAreaReady={Boolean(actions.onPublishToApprovalArea)}
        className="pl-7"
      />
      {/* Os selos numa linha deles, como na tabela, com as anotações no fim. */}
      <div className="flex h-5 min-w-0 items-center gap-1.5 overflow-hidden pl-7">
        <DuplicateBadge project={project} />
        <SiteEngineBadges project={project} />
        <ProjectTags project={project} tags={tags} usage={tagUsage} onChange={onTagsChange} singleLine className="min-w-0 shrink" />
        <ProjectNotes project={project} className="ml-1.5 shrink" />
      </div>
      <ProjectActions project={project} {...actions} uniform className="pl-7" />
      <ProjectLinks project={project} layout="row" className="pl-7" />
    </li>
  );
});

/** A lista enquanto carrega: o desenho das linhas, sem números inventados. */
export function ProjectTableSkeleton() {
  return (
    <div className="divide-y" aria-busy="true" aria-label="Carregando os projetos">
      {Array.from({ length: 6 }).map((_, index) => (
        <div key={index} className="flex items-center gap-4 px-4 py-4">
          <Skeleton className="size-4 rounded-sm" />
          <div className="flex-1 space-y-2">
            <Skeleton className="h-4 w-48 max-w-full" />
            <Skeleton className="h-3 w-32 max-w-full" />
          </div>
          <Skeleton className="hidden h-6 w-24 rounded-full tabela:block" />
          <Skeleton className="hidden h-8 w-48 tabela:block" />
          <Skeleton className="h-7 w-28" />
        </div>
      ))}
    </div>
  );
}

/** Nada para mostrar: diz o que está filtrando e como desfazer. */
export function ProjectTableEmpty({ title, description, action }: { title: string; description: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-3 px-6 py-14 text-center">
      <div className="grid size-11 place-items-center rounded-full bg-muted text-muted-foreground">
        <FolderTree className="size-5" />
      </div>
      <div className="max-w-md space-y-1">
        <p className="font-medium">{title}</p>
        <div className="text-sm text-muted-foreground">{description}</div>
      </div>
      {action}
    </div>
  );
}
