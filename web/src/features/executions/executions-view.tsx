import { useMemo, useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Clock3,
  ExternalLink,
  History,
  Loader2,
  PauseCircle,
  RefreshCw,
  SearchCheck,
} from "lucide-react";
import { getExecutions, type ActiveExecution, type FinishedExecution, type Project } from "@/lib/api";
import { formatElapsed, formatTime, pluralize, timeOf } from "@/lib/format";
import { queryKeys } from "@/lib/query";
import { useNow } from "@/lib/use-now";
import { ListFooter } from "@/components/page-layout";
import { EmptyNotice, ErrorNotice, PageHeader } from "@/components/page-header";
import { SectionCard } from "@/components/section-card";
import { Segmented } from "@/components/segmented";
import { When } from "@/components/when";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import {
  activeFraction,
  activeStep,
  executionName,
  executionTitle,
  isSlowGitHub,
  matchesFilter,
  projectIndex,
  projectOf,
  resultLabels,
  sortActive,
  type HistoryFilter,
  type ProjectIndex,
  type ResultTone,
} from "./executions";

/** Com algo em curso, a tela relê a cada 5 s; parada, a cada 30 s. */
const LIVE_POLL_MS = 5_000;
const IDLE_POLL_MS = 30_000;
/** Quantas terminadas a tela pede de início, e até quantas "Mostrar mais" leva. */
const FIRST_PAGE = 60;
const FULL_PAGE = 200;

const GITHUB_STATUS_URL = "https://www.githubstatus.com/";

const toneVariants: Record<ResultTone, "success" | "destructive" | "warning" | "info" | "outline"> = {
  success: "success",
  failure: "destructive",
  warning: "warning",
  info: "info",
  neutral: "outline",
};

/**
 * A tela Execuções: tudo o que roda agora no painel — publicações no GitHub
 * (domínio e área de aprovação), pedidos ao Claude, gerações no Lovable — e o
 * que terminou por último. Antes, cada execução só aparecia no cartão do
 * próprio projeto, e uma publicação parada em "Esperando o GitHub iniciar…"
 * não tinha onde ser vista ao lado das outras.
 */
export function ExecutionsView({
  projects,
  onOpenProject,
}: {
  /** A lista de projetos que o painel já tem: dá o nome de cada execução. */
  projects: Project[];
  /** Leva à tela Projetos, já com o projeto na lista. */
  onOpenProject: (project: Project) => void;
}) {
  const [limit, setLimit] = useState(FIRST_PAGE);
  const [filter, setFilter] = useState<HistoryFilter>("all");
  const executions = useQuery({
    queryKey: queryKeys.executions(limit),
    queryFn: () => getExecutions(limit),
    // "Mostrar mais" não apaga a lista enquanto a maior chega.
    placeholderData: keepPreviousData,
    staleTime: 0,
    refetchInterval: (query) => (query.state.data?.active.length ? LIVE_POLL_MS : IDLE_POLL_MS),
  });
  const index = useMemo(() => projectIndex(projects), [projects]);
  const data = executions.data;
  const active = useMemo(() => sortActive(data?.active ?? []), [data]);
  const history = data?.history ?? [];
  const filtered = history.filter((item) => matchesFilter(item, filter));
  const counts = {
    all: history.length,
    github: history.filter((item) => matchesFilter(item, "github")).length,
    claude: history.filter((item) => matchesFilter(item, "claude")).length,
    problems: history.filter((item) => matchesFilter(item, "problems")).length,
  };
  const carregando = executions.isPending;
  const atualizando = executions.isFetching && !carregando;

  return (
    <>
      <PageHeader
        title="Execuções"
        description="O que está rodando agora e o que terminou por último, de todos os projetos: as publicações no GitHub (no domínio e na área de aprovação), os pedidos ao Claude e as gerações no Lovable."
        actions={
          <Button variant="outline" onClick={() => void executions.refetch()} disabled={executions.isFetching}>
            <RefreshCw className={cn(executions.isFetching && "animate-spin")} />
            Atualizar
          </Button>
        }
      />

      {executions.error && !data ? (
        <SectionCard title="Execuções" bodyClassName="p-0">
          <ErrorNotice
            title="Não foi possível ler as execuções"
            error={executions.error}
            onRetry={() => void executions.refetch()}
          />
        </SectionCard>
      ) : (
        <>
          <ActiveCard
            items={active}
            loading={carregando}
            claudePaused={data?.claudePaused ?? false}
            index={index}
            onOpenProject={onOpenProject}
            stale={Boolean(executions.error)}
          />

          <SectionCard
            title="Histórico"
            icon={<History />}
            description="As execuções que terminaram, da mais recente para trás. As do GitHub entram quando o painel confere o resultado delas."
            actions={
              // No celular as contagens saem e, numa tela ainda mais estreita,
              // o seletor rola dentro dele: a página nunca rola de lado.
              <div className="max-w-full overflow-x-auto">
                <Segmented
                  label="Recorte do histórico"
                  value={filter}
                  onChange={setFilter}
                  options={(
                    [
                      ["all", "Todas"],
                      ["github", "GitHub"],
                      ["claude", "Claude"],
                      ["problems", "Com problema"],
                    ] as const
                  ).map(([value, label]) => ({
                    value,
                    title: `${label}: ${counts[value]}`,
                    label: (
                      <>
                        {label}
                        <span
                          className={cn(
                            "hidden rounded-sm px-1 text-2xs tabular-nums sm:inline",
                            filter === value ? "bg-background/70 text-foreground" : "bg-muted text-muted-foreground",
                          )}
                        >
                          {counts[value]}
                        </span>
                      </>
                    ),
                  }))}
                />
              </div>
            }
            bodyClassName="p-0"
          >
            {carregando ? (
              <RowsSkeleton />
            ) : filtered.length === 0 ? (
              <EmptyNotice
                icon={<History />}
                title={history.length === 0 ? "Nenhuma execução terminada ainda" : "Nada neste recorte"}
                description={
                  history.length === 0
                    ? "As publicações aparecem aqui depois que o painel confere o resultado no GitHub."
                    : "Escolha outro recorte para ver as demais."
                }
              />
            ) : (
              <ul className="divide-y border-t" aria-live="off">
                {filtered.map((item) => (
                  <HistoryRow key={item.id} item={item} index={index} onOpenProject={onOpenProject} />
                ))}
              </ul>
            )}
            {!carregando && history.length >= limit && limit < FULL_PAGE && (
              <div className="flex justify-center border-t px-4 py-2.5">
                <Button variant="ghost" size="sm" onClick={() => setLimit(FULL_PAGE)} disabled={atualizando}>
                  Mostrar mais
                </Button>
              </div>
            )}
            {data && (
              <ListFooter updatedAt={formatTime(data.checkedAt)}>
                {filter === "all"
                  ? pluralize(history.length, "execução terminada", "execuções terminadas")
                  : `${filtered.length} de ${pluralize(history.length, "execução terminada", "execuções terminadas")}`}
              </ListFooter>
            )}
          </SectionCard>
        </>
      )}
    </>
  );
}

function ActiveCard({
  items,
  loading,
  claudePaused,
  index,
  onOpenProject,
  stale,
}: {
  items: ActiveExecution[];
  loading: boolean;
  claudePaused: boolean;
  index: ProjectIndex;
  onOpenProject: (project: Project) => void;
  /** A releitura falhou: a lista na tela pode estar velha. */
  stale: boolean;
}) {
  const now = useNow();
  const lentas = items.filter((item) => isSlowGitHub(item, now)).length;
  return (
    <SectionCard
      title={items.length ? `Em andamento · ${items.length}` : "Em andamento"}
      icon={<Activity />}
      description="Atualiza sozinho a cada poucos segundos enquanto algo roda."
      actions={
        items.length > 0 && (
          <Badge variant="info">
            <Loader2 className="animate-spin" />
            ao vivo
          </Badge>
        )
      }
      bodyClassName="p-0"
    >
      {(lentas > 0 || claudePaused || stale) && (
        <div className="space-y-2 px-5 pb-3">
          {stale && (
            <Alert variant="destructive">
              <AlertTriangle />
              <AlertTitle>Não foi possível atualizar</AlertTitle>
              <AlertDescription>O que está abaixo é da última leitura que deu certo. O painel tenta de novo sozinho.</AlertDescription>
            </Alert>
          )}
          {lentas > 0 && (
            <Alert variant="warning">
              <Clock3 />
              <AlertTitle>
                O GitHub está demorando para iniciar {lentas === 1 ? "uma execução" : `${lentas} execuções`}
              </AlertTitle>
              <AlertDescription>
                <span>
                  O pedido foi aceito e a execução ainda não apareceu. Costuma ser instabilidade do próprio GitHub; o
                  painel continua conferindo sozinho. Veja a situação em{" "}
                  <a href={GITHUB_STATUS_URL} target="_blank" rel="noreferrer noopener" className="underline underline-offset-2">
                    githubstatus.com
                  </a>
                  .
                </span>
              </AlertDescription>
            </Alert>
          )}
          {claudePaused && (
            <Alert variant="warning">
              <PauseCircle />
              <AlertTitle>A fila do Claude está pausada</AlertTitle>
              <AlertDescription>
                Ela voltou pausada de um reinício do painel: nada dela roda até alguém retomar, na Fila do Claude da tela
                Projetos.
              </AlertDescription>
            </Alert>
          )}
        </div>
      )}
      {loading ? (
        <RowsSkeleton />
      ) : items.length === 0 ? (
        <EmptyNotice
          icon={<CheckCircle2 />}
          title="Nada rodando agora"
          description="Publicações, pedidos ao Claude e gerações aparecem aqui enquanto estiverem em curso."
          className="border-t"
        />
      ) : (
        <ul className="divide-y border-t">
          {items.map((item) => (
            <ActiveRow key={item.id} item={item} now={now} index={index} onOpenProject={onOpenProject} />
          ))}
        </ul>
      )}
    </SectionCard>
  );
}

function ActiveIcon({ item }: { item: ActiveExecution }) {
  const base = "size-4 shrink-0";
  if (item.state === "running") return <Loader2 className={cn(base, "animate-spin text-info")} aria-hidden />;
  if (item.state === "confirming") return <SearchCheck className={cn(base, "text-info")} aria-hidden />;
  if (item.state === "interrupted" || item.state === "awaiting") {
    return <PauseCircle className={cn(base, "text-warning")} aria-hidden />;
  }
  return <Clock3 className={cn(base, "text-muted-foreground")} aria-hidden />;
}

function ActiveRow({
  item,
  now,
  index,
  onOpenProject,
}: {
  item: ActiveExecution;
  now: number;
  index: ProjectIndex;
  onOpenProject: (project: Project) => void;
}) {
  const project = projectOf(index, item);
  const passo = activeStep(item);
  const fracao = activeFraction(item);
  const inicio = timeOf(item.startedAt);
  const lenta = isSlowGitHub(item, now);
  const githubRodando = (item.kind === "publicacao" || item.kind === "area") && item.state === "running";
  return (
    <li className="grid gap-x-4 gap-y-1.5 px-5 py-3 tabela:grid-cols-[minmax(0,1fr)_10rem_7rem_6.5rem] tabela:items-center">
      <div className="min-w-0 space-y-0.5">
        <p className="flex min-w-0 items-center gap-2">
          <ActiveIcon item={item} />
          <ProjectName project={project} item={item} onOpenProject={onOpenProject} />
          <span className="shrink-0 text-xs text-muted-foreground">{executionTitle(item)}</span>
        </p>
        <p className={cn("truncate pl-6 text-xs", lenta ? "text-warning" : "text-muted-foreground")} title={passo}>
          {passo}
          {item.by && <span className="text-muted-foreground"> · por {item.by}</span>}
          {item.claude?.chained && <span className="text-muted-foreground"> · seguiu sozinho</span>}
        </p>
      </div>
      {/* A coluna da barra existe em toda linha da tabela, para as outras
          baterem; no celular, só onde há barra. */}
      <div className={cn("pl-6 tabela:pl-0", !githubRodando && "hidden tabela:block")} aria-hidden>
        {githubRodando && (
          <div className="h-1 overflow-hidden rounded-full bg-muted-foreground/20">
            <div
              className={cn(
                "h-full rounded-full bg-info transition-[width] duration-700",
                fracao === null && "w-1/4 animate-pulse",
              )}
              style={fracao === null ? undefined : { width: `${Math.max(5, fracao * 100)}%` }}
            />
          </div>
        )}
      </div>
      {/* No celular, o tempo e o GitHub dividem uma linha; na tabela, cada um na sua coluna. */}
      <div className="flex min-h-8 items-center justify-between gap-3 pl-6 tabela:contents">
        <p
          className="text-sm tabular-nums tabela:text-right"
          title={item.startedAt ? `Desde ${formatTime(item.startedAt)}` : undefined}
        >
          <span className="text-xs text-muted-foreground tabela:sr-only">
            {item.state === "queued" ? "Na fila há " : item.state === "interrupted" ? "Começou há " : "Em curso há "}
          </span>
          {inicio !== null ? formatElapsed(now - inicio) : "—"}
        </p>
        <div className="tabela:justify-self-end">
          <GitHubLink url={item.runUrl} />
        </div>
      </div>
    </li>
  );
}

const eventLabel = (event: string | null) =>
  event === "workflow_dispatch" ? "pedida no painel" : event === "push" ? "por push" : null;

function HistoryRow({
  item,
  index,
  onOpenProject,
}: {
  item: FinishedExecution;
  index: ProjectIndex;
  onOpenProject: (project: Project) => void;
}) {
  const project = projectOf(index, item);
  const { label, tone } = resultLabels[item.result];
  const detalhes = [
    eventLabel(item.event),
    item.by ? `por ${item.by}` : null,
    item.sha ? `commit ${item.sha.slice(0, 7)}` : null,
  ].filter(Boolean);
  return (
    <li className="grid gap-x-4 gap-y-1.5 px-5 py-3 tabela:grid-cols-[8.5rem_minmax(0,1fr)_7.5rem_6.5rem_6.5rem] tabela:items-center">
      {/* No celular, o resultado e quando terminou abrem a linha; na tabela, a data tem coluna. */}
      <div className="flex items-center justify-between gap-3">
        <Badge variant={toneVariants[tone]}>{label}</Badge>
        <When at={item.finishedAt ?? item.startedAt} className="text-xs text-muted-foreground tabela:hidden" />
      </div>
      <div className="min-w-0 space-y-0.5">
        <p className="flex min-w-0 items-center gap-2">
          <ProjectName project={project} item={item} onOpenProject={onOpenProject} />
          <span className="shrink-0 text-xs text-muted-foreground">{executionTitle(item)}</span>
        </p>
        {item.detail ? (
          <p
            className={cn("line-clamp-2 text-xs", tone === "failure" ? "text-destructive" : "text-muted-foreground")}
            title={item.detail}
          >
            {item.detail}
          </p>
        ) : (
          detalhes.length > 0 && <p className="truncate text-xs text-muted-foreground">{detalhes.join(" · ")}</p>
        )}
      </div>
      <When at={item.finishedAt ?? item.startedAt} className="hidden text-sm text-muted-foreground tabela:block" />
      <div className="flex min-h-8 items-center justify-between gap-3 tabela:contents">
        <p className="text-sm tabular-nums tabela:text-right" title="Duração">
          <span className="text-xs text-muted-foreground tabela:sr-only">Duração: </span>
          {formatElapsed(item.durationMs)}
        </p>
        <div className="tabela:justify-self-end">
          <GitHubLink url={item.runUrl} />
        </div>
      </div>
    </li>
  );
}

/** O nome do projeto; quando a tela o conhece, leva até ele. */
function ProjectName({
  project,
  item,
  onOpenProject,
}: {
  project: Project | null;
  item: Pick<ActiveExecution, "target" | "repoFullName" | "kind">;
  onOpenProject: (project: Project) => void;
}) {
  const nome = executionName(project, item);
  if (!project) {
    return (
      <span className="truncate text-sm font-medium" title={item.repoFullName ?? undefined}>
        {nome}
      </span>
    );
  }
  return (
    <button
      type="button"
      onClick={() => onOpenProject(project)}
      className="min-w-0 truncate rounded-sm text-left text-sm font-medium underline-offset-2 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring/60"
      title={`Mostrar ${nome} na tela Projetos`}
    >
      {nome}
    </button>
  );
}

function GitHubLink({ url }: { url: string | null }) {
  if (!url) return null;
  return (
    <Button asChild variant="ghost" size="sm" className="text-muted-foreground">
      <a href={url} target="_blank" rel="noreferrer noopener" title="Abrir a execução no GitHub">
        GitHub
        <ExternalLink />
      </a>
    </Button>
  );
}

function RowsSkeleton() {
  return (
    <div className="space-y-3 border-t px-5 py-4" aria-busy="true" aria-label="Carregando">
      <Skeleton className="h-9 w-full" />
      <Skeleton className="h-9 w-full" />
      <Skeleton className="h-9 w-3/4" />
    </div>
  );
}
