import { useState } from "react";
import {
  Camera,
  CheckCheck,
  ExternalLink,
  ImageOff,
  Loader2,
  PauseCircle,
  PencilLine,
  Play,
  Route,
  ShieldCheck,
  Square,
  TriangleAlert,
  Upload,
  X,
} from "lucide-react";
import { toast } from "sonner";
import type { ClaudeProjectDetail, ClaudeRoute, ClaudeSite, Generation, Project } from "@/lib/api";
import {
  abortClaudeStage,
  acceptClaudeSite,
  adjustClaudeSite,
  requestClaudeMoreRounds,
  setClaudeSiteType,
  approveClaudeDirection,
  captureClaudeSite,
  chooseClaudeRoute,
  claudeImageUrl,
  continueClaudeSite,
  refuseClaudeStockPhoto,
  validateClaudeSite,
} from "@/lib/api";
import { formatDateTime, pluralize, timeOf } from "@/lib/format";
import { usePermissions } from "@/lib/permissions";
import { DisabledHint, Reason } from "@/components/disabled-hint";
import { When } from "@/components/when";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { claudeRoundLabel, claudeStageLabel, isClaudeSite } from "@/features/projects/project-status";
import { requestNotificationPermission } from "@/lib/notifications";
import { cn } from "@/lib/utils";
import { AdjustAttachments } from "./claude-adjust-attachments";
import { ClaudeGallery } from "./claude-gallery";
import { attachmentsPayload, useAdjustAttachments } from "./use-adjust-attachments";
import { ProjectFilesForAdjustments } from "./project-files-for-adjustments";
import { projectFilesSentence, useProjectFiles } from "./use-project-files";
import { choicesSentence } from "./claude-options";
import { critiqueScores, minScoreOf, scoreRounds, scoreTrend } from "./claude-pipeline";
import { ClaudeCritiqueCard, ClaudePipelineLine } from "./claude-pipeline-view";
import { TechnicalDetails } from "@/components/technical-details";
import { ConfirmClaudeDialog } from "./claude-shared";
import { claudeBlock, continueTexts, errorMessage, pausedNotice } from "./claude-text";
import { useClaudeOptions, useClaudeRefresh } from "./use-claude";

type Props = {
  project: Project;
  detail: ClaudeProjectDetail;
  /** Há um pedido deste projeto na fila: nada mais mexe no site no meio dele. */
  busy: boolean;
};

/** Por que o botão que gasta está fora de alcance, se está. */
function useSpendBlock(detail: ClaudeProjectDetail, busy: boolean) {
  const { can } = usePermissions();
  if (!can("gerar")) return claudeBlock.semPermissao;
  if (busy) return claudeBlock.naFila;
  if (!detail.generation.enabled) return claudeBlock.desligada;
  return null;
}

/* ------------------------------------------------------------------ *
 * A direção criativa esperando aprovação
 * ------------------------------------------------------------------ */

/**
 * A direção criativa que o Claude propôs. O site só é escrito depois de
 * alguém aprovar — e, antes disso, dá para recusar as fotos de banco que ele
 * escolheu, ou pedir a direção de novo por outra das rotas que ela considerou.
 */
export function ClaudeApprovalCard({ project, detail, busy }: Props) {
  const refresh = useClaudeRefresh();
  const site = detail.site!;
  const bloqueio = useSpendBlock(detail, busy);
  const { can } = usePermissions();
  /** O que espera confirmação: aprovar a direção, ou refazê-la com outra rota. */
  const [confirming, setConfirming] = useState<"approve" | "route" | null>(null);
  /** A rota pedida no lugar da escolhida; fica guardada enquanto a confirmação fecha. */
  const [outraRota, setOutraRota] = useState<ClaudeRoute | null>(null);
  const [working, setWorking] = useState<string | null>(null);

  const escolhida = site.rotas.find((rota) => rota.escolhida) ?? null;

  const aprovar = async () => {
    requestNotificationPermission();
    setWorking("approve");
    try {
      await approveClaudeDirection(project.id);
      await refresh();
      toast.success("Direção aprovada", { description: "A geração do site entrou na fila do Claude." });
    } catch (err) {
      toast.error("A direção não foi aprovada", { description: errorMessage(err) });
    } finally {
      setWorking(null);
    }
  };

  const usarRota = async (rota: ClaudeRoute) => {
    requestNotificationPermission();
    setWorking(`rota-${rota.n}`);
    try {
      await chooseClaudeRoute(project.id, rota.n);
      toast.success("Direção criativa na fila do Claude", {
        description: `Ela vai ser refeita com a rota “${rota.nome}” e volta para a sua aprovação.`,
      });
    } catch (err) {
      toast.error("O pedido da nova rota não entrou na fila", { description: errorMessage(err) });
    } finally {
      // A rota pode ter mudado no motor mesmo com o pedido recusado: a tela relê.
      await refresh();
      setWorking(null);
    }
  };

  const recusar = async (ref: string) => {
    setWorking(ref);
    try {
      await refuseClaudeStockPhoto(project.id, ref);
      await refresh();
    } catch (err) {
      toast.error("Não foi possível recusar a foto", { description: errorMessage(err) });
    } finally {
      setWorking(null);
    }
  };

  return (
    <section aria-labelledby="claude-direcao" className="space-y-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <h3 id="claude-direcao" className="text-sm font-medium">
          Direção criativa
        </h3>
        <Badge variant="warning">Esperando a sua aprovação</Badge>
      </div>

      <pre className="max-h-80 overflow-y-auto rounded-lg border bg-muted/30 p-3 font-sans text-sm leading-relaxed whitespace-pre-wrap">
        {site.brief ?? "O motor não devolveu o resumo da direção criativa."}
      </pre>

      {site.fotosPropostas.length > 0 && (
        <div className="space-y-2">
          <h4 className="text-xs font-medium text-muted-foreground">
            Fotos de banco propostas · {site.fotosPropostas.length}
          </h4>
          <ul className="grid grid-files gap-2">
            {site.fotosPropostas.map((foto) => (
              <li key={foto.ref} className="flex flex-col overflow-hidden rounded-lg border bg-card">
                <div className="grid aspect-4/3 place-items-center bg-muted/40">
                  {foto.miniatura ? (
                    <img
                      src={claudeImageUrl(project.id, "miniatura", foto.miniatura)}
                      alt={foto.alt}
                      loading="lazy"
                      className="size-full object-cover"
                    />
                  ) : (
                    <ImageOff className="size-5 text-muted-foreground" aria-hidden />
                  )}
                </div>
                <div className="flex flex-1 flex-col gap-1 p-2 text-xs">
                  <p className="font-medium">{foto.uso}</p>
                  <p className="line-clamp-2 text-muted-foreground" title={foto.alt}>
                    {foto.alt}
                  </p>
                  <div className="mt-auto flex items-center justify-between gap-2 pt-1">
                    {foto.pagina ? (
                      <a
                        href={foto.pagina}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex min-w-0 items-center gap-1 text-muted-foreground hover:text-foreground"
                      >
                        <ExternalLink className="size-3 shrink-0" />
                        <span className="truncate">{foto.autor || "ver no banco"}</span>
                      </a>
                    ) : (
                      <span />
                    )}
                    <Button
                      variant="outline"
                      size="xs"
                      disabled={!can("gerar") || busy || working !== null}
                      onClick={() => void recusar(foto.ref)}
                      title="Tira esta foto da direção criativa. O site sai sem ela."
                    >
                      {working === foto.ref ? <Loader2 className="animate-spin" /> : <X />}
                      Recusar
                    </Button>
                  </div>
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* As rotas que a direção considerou. A decisão fica aqui, depois do
          resumo e das fotos: aprovar a escolhida, ou pedir a direção de novo
          por outra. */}
      {site.rotas.length > 0 && (
        <div className="space-y-2">
          <h4 className="text-xs font-medium text-muted-foreground">
            Rotas que a direção considerou · {site.rotas.length}
          </h4>
          <ul className="grid gap-2 md:grid-cols-3">
            {site.rotas.map((rota) => (
              <li
                key={rota.n}
                className={cn(
                  "flex flex-col gap-1.5 rounded-lg border bg-card p-3",
                  rota.escolhida && "border-success/40 bg-success/5",
                )}
              >
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span className="text-xs tabular-nums text-muted-foreground">Rota {rota.n}</span>
                  {rota.escolhida && <Badge variant="success">Escolhida pelo Claude</Badge>}
                </div>
                <p className="text-sm font-medium">{rota.nome}</p>
                <p className="text-xs leading-relaxed text-muted-foreground">{rota.ideia}</p>
                <div className="mt-auto flex pt-1.5">
                  <DisabledHint reason={bloqueio}>
                    {rota.escolhida ? (
                      <Button
                        size="sm"
                        disabled={Boolean(bloqueio) || working !== null}
                        onClick={() => setConfirming("approve")}
                      >
                        {working === "approve" ? <Loader2 className="animate-spin" /> : <CheckCheck />}
                        Aprovar e gerar o site
                      </Button>
                    ) : (
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={Boolean(bloqueio) || working !== null}
                        onClick={() => {
                          setOutraRota(rota);
                          setConfirming("route");
                        }}
                        title="Refaz a direção criativa seguindo esta rota. Usa o Claude."
                      >
                        {working === `rota-${rota.n}` ? <Loader2 className="animate-spin" /> : <Route />}
                        Usar esta rota
                      </Button>
                    )}
                  </DisabledHint>
                </div>
              </li>
            ))}
          </ul>
          <p className="text-xs text-muted-foreground">
            O resumo e as fotos acima são da rota escolhida. Usar outra rota refaz a direção criativa com ela, e
            isso usa o Claude.
          </p>
        </div>
      )}

      {(bloqueio || !escolhida) && (
        <div className="flex flex-wrap items-center justify-end gap-2">
          {bloqueio && <Reason className="mr-auto">{bloqueio}</Reason>}
          {/* Sem rota marcada como escolhida (um site de antes das rotas), o
              botão de aprovar fica aqui, como sempre ficou. */}
          {!escolhida && (
            <DisabledHint reason={bloqueio}>
              <Button size="sm" disabled={Boolean(bloqueio) || working !== null} onClick={() => setConfirming("approve")}>
                {working === "approve" ? <Loader2 className="animate-spin" /> : <CheckCheck />}
                Aprovar e gerar o site
              </Button>
            </DisabledHint>
          )}
        </div>
      )}

      <ConfirmClaudeDialog
        open={confirming === "approve"}
        onOpenChange={(open) => !open && setConfirming(null)}
        title="Aprovar a direção e gerar o site?"
        confirmLabel="Aprovar e usar a assinatura"
        onConfirm={() => void aprovar()}
      >
        A direção criativa fica aprovada e o Claude escreve o site a partir dela. Depois o site segue sozinho pela
        revisão e pelas rodadas de crítica e refino, cada passo numa execução que o painel põe na fila: esta
        confirmação vale para a sequência inteira.
      </ConfirmClaudeDialog>

      <ConfirmClaudeDialog
        open={confirming === "route"}
        onOpenChange={(open) => !open && setConfirming(null)}
        title={`Refazer a direção criativa com a rota “${outraRota?.nome ?? ""}”?`}
        confirmLabel="Refazer a direção e usar a assinatura"
        onConfirm={() => outraRota && void usarRota(outraRota)}
      >
        A direção criativa de agora
        {escolhida && `, feita com a rota “${escolhida.nome}”,`} é descartada, e o Claude a refaz seguindo esta
        rota. A nova direção volta para a sua aprovação antes de o site ser escrito.
      </ConfirmClaudeDialog>
    </section>
  );
}

/* ------------------------------------------------------------------ *
 * O site que parou no meio: etapa aberta, ou sequência que não seguiu
 * ------------------------------------------------------------------ */

/**
 * O site ainda não foi entregue e nada dele está na fila. Ou o Claude saiu sem
 * fechar a etapa — não é sucesso, mesmo com código de saída zero —, ou a etapa
 * fechou e o passo seguinte não entrou na fila sozinho. "Continuar" põe na
 * fila o que o motor indica (`proximo`): a continuação, a crítica ou o refino.
 * O botão e a confirmação dizem qual.
 */
export function ClaudeContinueCard({ project, detail, busy }: Props) {
  const refresh = useClaudeRefresh();
  const { can } = usePermissions();
  const site = detail.site!;
  const bloqueio = useSpendBlock(detail, busy);
  const [confirming, setConfirming] = useState<"continue" | "abort" | null>(null);
  const [working, setWorking] = useState<"continue" | "abort" | null>(null);
  const aberta = claudeStageLabel(site.etapaAberta);
  /** "a etapa de revisão"; sem o nome da etapa, só "a etapa aberta" — nunca "etapa de etapa". */
  const aEtapa = aberta ? `a etapa de ${aberta}` : "a etapa aberta";
  const { fase, rodada, rodadas } = site.pipeline;
  const daRodada = fase === "critica" || fase === "refino" ? claudeRoundLabel(rodada, rodadas) : null;
  // Uma etapa de ajuste aberta não tem passo seguinte: só dá para encerrá-la.
  const textos = site.proximo ? continueTexts(site.proximo, { aberta, rodada: daRodada }) : null;
  const parou = site.proximo && !aberta ? pausedNotice(site.proximo, daRodada) : null;
  const encerrarBloqueado = !can("gerar") ? claudeBlock.semPermissao : busy ? claudeBlock.naFila : null;
  // O motivo escrito é o do botão que está na tela: sem passo seguinte, só o de encerrar.
  const motivo = textos ? bloqueio : aberta ? encerrarBloqueado : null;

  const continuar = async () => {
    requestNotificationPermission();
    setWorking("continue");
    try {
      await continueClaudeSite(project.id);
      await refresh();
      toast.success(textos?.queued ?? "Pedido na fila do Claude");
    } catch (err) {
      toast.error("Não foi possível continuar", { description: errorMessage(err) });
    } finally {
      setWorking(null);
    }
  };

  const encerrar = async () => {
    setWorking("abort");
    try {
      await abortClaudeStage(project.id, "encerrada pelo painel");
      await refresh();
      toast.success("Etapa encerrada");
    } catch (err) {
      toast.error("Não foi possível encerrar a etapa", { description: errorMessage(err) });
    } finally {
      setWorking(null);
    }
  };

  return (
    <section aria-label={aberta ? "Etapa aberta" : "Criação parada"} className="space-y-3">
      {parou ? (
        <Alert variant="warning">
          <PauseCircle />
          <AlertTitle>{parou.title}</AlertTitle>
          <AlertDescription>{parou.description}</AlertDescription>
        </Alert>
      ) : (
        <Alert variant="destructive">
          <TriangleAlert />
          <AlertTitle>A execução terminou com {aEtapa} aberta</AlertTitle>
          <AlertDescription>
            {site.proximo === "criticar"
              ? "O Claude parou antes de entregar o parecer. Rode a crítica de novo, ou encerre a etapa."
              : site.proximo === "refinar"
                ? "O Claude parou antes de terminar o refino, então o site não foi validado. Rode o refino para ele seguir de onde parou, ou encerre a etapa."
                : site.proximo === "continuar"
                  ? "O Claude parou antes de fechar a etapa, então o site não foi validado. Continue de onde parou, ou encerre a etapa para poder pedir de novo."
                  : "O Claude parou antes de fechar a etapa, e ela não pode ser continuada. Encerre a etapa para poder pedir de novo."}
          </AlertDescription>
        </Alert>
      )}
      <div className="flex flex-wrap items-center justify-end gap-2">
        {motivo && <Reason className="mr-auto">{motivo}</Reason>}
        {aberta && (
          <DisabledHint reason={encerrarBloqueado}>
            <Button
              variant="outline"
              size="sm"
              disabled={Boolean(encerrarBloqueado) || working !== null}
              onClick={() => setConfirming("abort")}
            >
              {working === "abort" ? <Loader2 className="animate-spin" /> : <Square />}
              Encerrar etapa
            </Button>
          </DisabledHint>
        )}
        {textos && (
          <DisabledHint reason={bloqueio}>
            <Button size="sm" disabled={Boolean(bloqueio) || working !== null} onClick={() => setConfirming("continue")}>
              {working === "continue" ? <Loader2 className="animate-spin" /> : <Play />}
              {textos.button}
            </Button>
          </DisabledHint>
        )}
      </div>

      {textos && (
        <ConfirmClaudeDialog
          open={confirming === "continue"}
          onOpenChange={(open) => !open && setConfirming(null)}
          title={textos.confirmTitle}
          confirmLabel={textos.confirmLabel}
          onConfirm={() => void continuar()}
        >
          {textos.confirmBody}
        </ConfirmClaudeDialog>
      )}

      <AlertDialog open={confirming === "abort"} onOpenChange={(open) => !open && setConfirming(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Encerrar {aEtapa}?</AlertDialogTitle>
            <AlertDialogDescription>
              A etapa é fechada como falha e não dá mais para continuá-la. O que já foi escrito fica no site.
              Isto não usa o Claude.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={() => void encerrar()}>
              Encerrar etapa
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}

/* ------------------------------------------------------------------ *
 * O site: rodadas, etapas, ajuste, validação e telas
 * ------------------------------------------------------------------ */

const stageVariant = { aberta: "warning", concluida: "success", falhou: "destructive" } as const;
const stageStatus = { aberta: "Aberta", concluida: "Concluída", falhou: "Falhou" } as const;

/** O site no GitHub: o registro dele no painel e se há versão validada esperando o envio. */
type GitHubState = { site: Generation; validado: number | null; enviado: number | null; pendente: boolean };

function githubState(project: Project): GitHubState | null {
  const site = [...project.generations].reverse().find((item) => isClaudeSite(item));
  // Sem o registro do site, ele ainda não foi gerado e validado: não há o que enviar.
  if (!site) return null;
  // Datas comparadas pelo instante, e não como texto: dois formatos de ISO
  // davam "depois" errado.
  const validado = timeOf(site.claudeValidatedAt);
  const enviado = timeOf(site.claudePushedAt);
  const pendente = !site.repoFullName || (validado !== null && (enviado === null || validado > enviado));
  return { site, validado, enviado, pendente };
}

/** As duas vistas do site na aba: como ele está, e o que se pede a ele depois de pronto. */
export type SiteView = "site" | "ajustes";

/** O site no motor: o que já foi feito nele e o que dá para pedir agora. */
export function ClaudeSiteCard({
  project,
  detail,
  busy,
  onPush,
  primary = true,
  view,
}: Props & {
  onPush: () => void;
  /**
   * A vista que a aba está mostrando. As duas ficam montadas, para o rascunho
   * de um ajuste não se perder ao trocar; sem ela, o cartão mostra tudo.
   */
  view?: SiteView;
  /**
   * O próximo passo está neste cartão. Falso quando outro cartão logo acima
   * pede a decisão (continuar, aprovar): aqui tudo fica secundário.
   */
  primary?: boolean;
}) {
  const refresh = useClaudeRefresh();
  const { can } = usePermissions();
  const site = detail.site!;
  const bloqueio = useSpendBlock(detail, busy);
  const [pedido, setPedido] = useState("");
  /** Ajuste livre: o pedido passa por cima das regras de desenho do motor. Vale só para este pedido. */
  const [livre, setLivre] = useState(false);
  const anexos = useAdjustAttachments(project.id);
  const arquivosDoProjeto = useProjectFiles(project.id);
  const [confirming, setConfirming] = useState(false);
  const [working, setWorking] = useState<"adjust" | "validate" | "telas" | "type" | null>(null);
  const [validacao, setValidacao] = useState<{ ok: boolean; texto: string } | null>(null);
  // O ajuste não escolhe modelo nem esforço: roda com os do projeto.
  const opcoes = useClaudeOptions(project.id);
  /** Muda a cada captura: o navegador busca a imagem nova, com o mesmo nome. */
  const [versao, setVersao] = useState(0);
  const github = githubState(project);

  const semPermissao = !can("gerar");
  // O que trava tudo o que mexe no site — escrito uma vez, no topo do cartão,
  // e não um por botão.
  const localBloqueado = busy ? claudeBlock.naFila : semPermissao ? claudeBlock.semPermissao : null;
  // O ajuste só vale num site já entregue: com etapa aberta, esperando
  // aprovação ou ainda nas rodadas de crítica e refino, o motor o recusa — e a
  // tela nem oferece.
  const ajustavel = site.entregue && !site.etapaAberta && !site.aguardandoAprovacao;
  // Uma ação principal só: o envio ao GitHub quando há versão esperando; senão, o ajuste.
  const githubPrincipal = primary && Boolean(github?.pendente);
  const ajustePrincipal = primary && !github?.pendente && !bloqueio;

  /** Página única ou várias páginas: não gasta, e vale para o próximo ajuste. */
  const mudarTipo = async (variasPaginas: boolean) => {
    setWorking("type");
    try {
      await setClaudeSiteType(project.id, variasPaginas);
      await refresh();
      toast.success(variasPaginas ? "O site passou a aceitar várias páginas" : "O site voltou a ser de página única", {
        description: variasPaginas ? "Peça as páginas novas em um ajuste." : undefined,
      });
    } catch (err) {
      toast.error("Não foi possível mudar o tipo do site", { description: errorMessage(err) });
    } finally {
      setWorking(null);
    }
  };

  const ajustar = async () => {
    requestNotificationPermission();
    setWorking("adjust");
    try {
      await adjustClaudeSite(project.id, pedido.trim(), { anexos: attachmentsPayload(anexos.draft, anexos.items), livre });
      setPedido("");
      setLivre(false);
      anexos.reset();
      await refresh();
      toast.success("Ajuste na fila do Claude", { description: "A aba Claude mostra o andamento." });
    } catch (err) {
      toast.error("O ajuste não entrou na fila", { description: errorMessage(err) });
    } finally {
      setWorking(null);
    }
  };

  const validar = async () => {
    setWorking("validate");
    try {
      const resultado = await validateClaudeSite(project.id);
      setValidacao(resultado);
      await refresh();
    } catch (err) {
      toast.error("Não foi possível validar o site", { description: errorMessage(err) });
    } finally {
      setWorking(null);
    }
  };

  const fotografar = async () => {
    setWorking("telas");
    try {
      await captureClaudeSite(project.id);
      setVersao(Date.now());
      await refresh();
      toast.success("Telas fotografadas");
    } catch (err) {
      toast.error("Não foi possível fotografar o site", { description: errorMessage(err) });
    } finally {
      setWorking(null);
    }
  };

  const mostra = (qual: SiteView) => !view || view === qual;
  const minima = minScoreOf(site);
  const conferir = (
    <>
      <span className="hidden text-xs text-muted-foreground @2xl:inline">Conferir sem usar o Claude:</span>
      <DisabledHint reason={localBloqueado}>
        <Button
          variant="outline"
          size="sm"
          disabled={Boolean(localBloqueado) || working !== null}
          onClick={() => void validar()}
          title="Roda o build e a validação do motor — os mesmos que fecham uma etapa. Não usa o Claude."
        >
          {working === "validate" ? <Loader2 className="animate-spin" /> : <ShieldCheck />}
          Validar
        </Button>
      </DisabledHint>
      <DisabledHint reason={localBloqueado}>
        <Button
          variant="outline"
          size="sm"
          disabled={Boolean(localBloqueado) || working !== null}
          onClick={() => void fotografar()}
          title="Fotografa o site no desktop e no celular, como o Claude o vê na revisão. Não usa o Claude."
        >
          {working === "telas" ? <Loader2 className="animate-spin" /> : <Camera />}
          Fotografar telas
        </Button>
      </DisabledHint>
    </>
  );

  return (
    <section aria-labelledby="claude-site" className="@container space-y-5">
      <header className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <h3 id="claude-site" className="text-section">
          Site
        </h3>
        <Badge variant={site.entregue ? "success" : site.abaixoDaNota ? "warning" : "outline"}>{site.situacao}</Badge>
        <span className="font-mono text-xs text-muted-foreground">{site.slug}</span>
      </header>

      {localBloqueado && <Reason>{localBloqueado}</Reason>}

      {/* Onde o site está, do briefing à entrega. */}
      <ClaudePipelineLine site={site} running={detail.project?.queue?.estado === "rodando"} />

      {/* O site como ele está: o envio, o que a última crítica disse e as telas. */}
      <div className="space-y-6" hidden={!mostra("site")}>
        {github && (
          <GitHubRow state={github} push={detail.project?.push ?? null} busy={busy} principal={githubPrincipal} onPush={onPush} />
        )}

        {site.critica && <ClaudeCritiqueCard critica={site.critica} minima={minima} evolucao={site.evolucao} />}

        {validacao && (
          <Alert variant={validacao.ok ? "success" : "destructive"}>
            {validacao.ok ? <ShieldCheck /> : <TriangleAlert />}
            <AlertTitle>{validacao.ok ? "Build e validação passaram" : "A validação apontou problemas"}</AlertTitle>
            <AlertDescription>
              <pre className="max-h-48 overflow-y-auto font-mono text-xs whitespace-pre-wrap">{validacao.texto}</pre>
            </AlertDescription>
          </Alert>
        )}

        <ClaudeGallery project={project} arquivos={site.telas} versoes={site.telasVersoes} versao={versao} actions={conferir} />
      </div>

      {/* O que se pede ao site depois de pronto, e o que já foi pedido. */}
      <div className="space-y-6" hidden={!mostra("ajustes")}>
        {ajustavel ? (
          <div className="space-y-2">
            <Label htmlFor="claude-ajuste" className="text-sm font-semibold">
              Pedir um ajuste
            </Label>
            <Textarea
              id="claude-ajuste"
              rows={4}
              value={pedido}
              disabled={semPermissao || busy}
              onChange={(event) => setPedido(event.target.value)}
              onPaste={(event) => {
                // Uma captura de tela (ou arquivo) colada vira anexo; texto colado segue normal.
                const arquivos = [...event.clipboardData.files];
                if (!arquivos.length) return;
                event.preventDefault();
                void anexos.add(arquivos);
              }}
              placeholder="O que deve mudar no site: “troque a foto do topo pela fachada” ou “deixe o texto dos serviços mais curto”."
              className="max-h-60 resize-y text-sm leading-relaxed"
            />
            <AdjustAttachments attachments={anexos} disabled={semPermissao || busy || working !== null} />
            <ProjectFilesForAdjustments files={arquivosDoProjeto} disabled={semPermissao || busy} />
            {/* Um motor de antes desta opção não diz o tipo do site: a tela não oferece o que ele não sabe mudar. */}
            {site.multiplasPaginas !== undefined && (
              <div className="flex items-start gap-3 rounded-lg bg-muted/40 px-3 py-2.5">
                <DisabledHint reason={localBloqueado}>
                  <Switch
                    id="claude-varias-paginas"
                    className="mt-0.5"
                    checked={site.multiplasPaginas}
                    disabled={Boolean(localBloqueado) || working !== null}
                    onCheckedChange={(valor) => void mudarTipo(valor)}
                  />
                </DisabledHint>
                <div className="min-w-0 flex-1">
                  <Label htmlFor="claude-varias-paginas" className="text-sm">
                    Várias páginas
                  </Label>
                  <p className="text-xs text-muted-foreground">
                    {site.multiplasPaginas
                      ? site.paginas?.length
                        ? `O site tem a página inicial e mais ${pluralize(site.paginas.length, "página")} (${site.paginas.join(", ")}). Um ajuste pode criar, tirar ou dividir páginas.`
                        : "O site ainda tem só a página inicial. Peça as páginas novas em um ajuste: ele já pode criá-las."
                      : "Site de página única: um ajuste que peça páginas novas é recusado. Ligue para o próximo ajuste poder criá-las; ligar não gasta nem muda o site."}
                  </p>
                </div>
              </div>
            )}
            <div className={cn("flex items-start gap-3 rounded-lg px-3 py-2.5", livre ? "bg-warning-soft" : "bg-muted/40")}>
              <Switch
                id="claude-ajuste-livre"
                className="mt-0.5"
                checked={livre}
                disabled={semPermissao || busy || working !== null}
                onCheckedChange={setLivre}
              />
              <div className="min-w-0 flex-1">
                <Label htmlFor="claude-ajuste-livre" className="text-sm">
                  Ajuste livre
                </Label>
                <p className="text-xs text-muted-foreground">
                  {livre
                    ? "O pedido passa por cima das regras de desenho do motor: troca cores e fontes, usa letreiro, contador e o estilo que você pedir. Continuam valendo só as travas técnicas: build, celular, logotipo, contato e assinatura Joinvix."
                    : "Ligue quando o motor recusar parte do pedido por regra de estilo (cor, fonte, movimento, texto). Vale só para este pedido."}
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
              <div className="mr-auto min-w-0 flex-1 basis-64 space-y-0.5 text-xs text-muted-foreground">
                {/* O que já está escrito no topo do cartão não se repete aqui. */}
                {bloqueio && bloqueio !== localBloqueado && <Reason>{bloqueio}</Reason>}
                {opcoes.data && (
                  <p>
                    O ajuste roda com {choicesSentence(opcoes.data.options, opcoes.data.defaults)}. Para trocar, grave
                    outros em “Opções do site”, na vista Briefing.
                  </p>
                )}
              </div>
              <DisabledHint reason={bloqueio}>
                <Button
                  variant={ajustePrincipal ? "default" : "outline"}
                  size="sm"
                  disabled={Boolean(bloqueio) || !pedido.trim() || working !== null || anexos.uploading || arquivosDoProjeto.progress !== null}
                  onClick={() => setConfirming(true)}
                >
                  {working === "adjust" ? <Loader2 className="animate-spin" /> : <PencilLine />}
                  Pedir ajuste
                </Button>
              </DisabledHint>
            </div>
          </div>
        ) : (
          view === "ajustes" && (
            <p className="rounded-lg border px-3 py-2.5 text-sm text-muted-foreground">
              {site.abaixoDaNota
                ? `O ajuste vem depois da entrega. Este site parou abaixo da nota ${minima}: decida acima se ele recebe mais rodadas ou se é entregue como está.`
                : site.aguardandoAprovacao
                  ? "O ajuste vem depois da entrega. Antes, a direção criativa espera a sua aprovação."
                  : "O ajuste vem depois da entrega: o site ainda está sendo criado. Enquanto isso, as rodadas de crítica e refino corrigem o que encontram."}
            </p>
          )
        )}

        <AdjustmentsDone etapas={site.etapas} />
      </div>

      {!view && site.etapas.length > 0 && <ClaudeStagesHistory etapas={site.etapas} />}

      <ConfirmClaudeDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={livre ? "Pedir o ajuste livre ao Claude?" : "Pedir o ajuste ao Claude?"}
        confirmLabel="Ajustar e usar a assinatura"
        onConfirm={() => void ajustar()}
      >
        {livre && "Ajuste livre: o pedido vale acima das regras de desenho do motor. "}
        O Claude retoma a sessão do site e aplica o que foi pedido
        {anexos.items.length > 0 && `, olhando ${pluralize(anexos.items.length, "arquivo anexado", "arquivos anexados")}`}.
        {projectFilesSentence(arquivosDoProjeto.query.data?.files)} O resultado só vale depois de validado.
      </ConfirmClaudeDialog>
    </section>
  );
}

/**
 * Os ajustes que este site já recebeu, do mais recente ao mais antigo: o que
 * foi pedido, quando e como terminou. É a memória de quem vai pedir o próximo.
 */
function AdjustmentsDone({ etapas }: { etapas: ClaudeSite["etapas"] }) {
  const ajustes = etapas.filter((etapa) => etapa.etapa === "ajuste").reverse();
  if (ajustes.length === 0) return null;
  return (
    <div className="space-y-2">
      <h4 className="text-sm font-semibold">
        Ajustes feitos
        <span className="ml-1.5 text-xs font-normal text-muted-foreground">{ajustes.length}</span>
      </h4>
      <ul className="divide-y rounded-lg border text-sm">
        {ajustes.map((ajuste) => (
          <li key={ajuste.n} className="flex flex-wrap items-start gap-x-3 gap-y-1 px-3 py-2">
            <p className="min-w-0 flex-1 basis-64 leading-relaxed whitespace-pre-wrap">{ajuste.pedido ?? "Ajuste sem o texto do pedido."}</p>
            <span className="flex shrink-0 items-center gap-2 text-xs text-muted-foreground">
              {ajuste.livre && <Badge variant="warning">Livre</Badge>}
              <Badge variant={stageVariant[ajuste.status]}>{stageStatus[ajuste.status]}</Badge>
              <span className="tabular-nums">{formatDateTime(ajuste.inicio)}</span>
            </span>
            {ajuste.motivoFalha && <p className="basis-full text-xs text-muted-foreground">{ajuste.motivoFalha}</p>}
          </li>
        ))}
      </ul>
    </div>
  );
}

/* ------------------------------------------------------------------ *
 * O site que parou abaixo da nota, no limite de rodadas
 * ------------------------------------------------------------------ */

/**
 * As rodadas chegaram ao limite e a última crítica não deu a nota mínima em
 * todos os critérios. O site não é entregue sozinho: quem decide é uma pessoa,
 * com as notas à vista. Mais rodadas consome a assinatura; entregar como está,
 * não, e fica registrado com que notas o site saiu.
 */
export function ClaudeBelowScoreCard({ project, detail, busy }: Props) {
  const refresh = useClaudeRefresh();
  const { can } = usePermissions();
  const site = detail.site!;
  const bloqueio = useSpendBlock(detail, busy);
  const [rodadas, setRodadas] = useState(1);
  const [confirming, setConfirming] = useState<"mais" | "aceitar" | null>(null);
  const [working, setWorking] = useState<"mais" | "aceitar" | null>(null);
  const minima = minScoreOf(site);
  const notas = site.critica ? critiqueScores(site.critica.notas, minima) : [];
  const abaixo = notas.filter((nota) => !nota.passing);
  const tendencia = scoreTrend(scoreRounds(site.evolucao, minima));
  const aceitarBloqueado = !can("gerar") ? claudeBlock.semPermissao : busy ? claudeBlock.naFila : null;

  const maisRodadas = async () => {
    requestNotificationPermission();
    setWorking("mais");
    try {
      await requestClaudeMoreRounds(project.id, rodadas);
      await refresh();
      toast.success("Refino na fila do Claude", { description: "Depois dele, outra crítica dá as notas de novo." });
    } catch (err) {
      toast.error("Não foi possível pedir mais rodadas", { description: errorMessage(err) });
    } finally {
      setWorking(null);
    }
  };

  const aceitar = async () => {
    setWorking("aceitar");
    try {
      await acceptClaudeSite(project.id);
      await refresh();
      toast.success("Site entregue como está", { description: "Ele já pode receber ajustes e ir ao GitHub." });
    } catch (err) {
      toast.error("Não foi possível entregar o site", { description: errorMessage(err) });
    } finally {
      setWorking(null);
    }
  };

  return (
    <section aria-label="Site abaixo da nota" className="space-y-3">
      <Alert variant="warning">
        <PauseCircle />
        <AlertTitle>
          O site parou abaixo da nota {minima}, depois de {pluralize(site.pipeline.rodadas, "rodada")}
        </AlertTitle>
        <AlertDescription>
          {abaixo.length > 0 ? (
            <>
              {abaixo.length > 1 ? "Faltam" : "Falta"}:{" "}
              {abaixo.map((nota, indice) => (
                <span key={nota.key}>
                  {indice > 0 && (indice === abaixo.length - 1 ? " e " : ", ")}
                  {nota.label.toLowerCase()} <span className="font-medium tabular-nums">({nota.score})</span>
                </span>
              ))}
              .{" "}
            </>
          ) : null}
          {tendencia ? `${tendencia} ` : null}
          Ele não foi entregue: escolha se o Claude trabalha mais nele ou se ele sai como está.
        </AlertDescription>
      </Alert>
      <div className="flex flex-wrap items-center justify-end gap-2">
        {bloqueio && <Reason className="mr-auto">{bloqueio}</Reason>}
        <DisabledHint reason={aceitarBloqueado}>
          <Button
            variant="outline"
            size="sm"
            disabled={Boolean(aceitarBloqueado) || working !== null}
            onClick={() => setConfirming("aceitar")}
          >
            {working === "aceitar" ? <Loader2 className="animate-spin" /> : <CheckCheck />}
            Entregar como está
          </Button>
        </DisabledHint>
        <div className="flex items-center gap-1.5">
          <Label htmlFor="claude-mais-rodadas" className="text-xs text-muted-foreground">
            Rodadas a mais
          </Label>
          <select
            id="claude-mais-rodadas"
            value={rodadas}
            disabled={Boolean(bloqueio) || working !== null}
            onChange={(event) => setRodadas(Number(event.target.value))}
            className="h-8 rounded-md border bg-card px-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/60 pointer-coarse:h-11"
          >
            {[1, 2, 3].map((numero) => (
              <option key={numero} value={numero}>
                {numero}
              </option>
            ))}
          </select>
        </div>
        <DisabledHint reason={bloqueio}>
          <Button size="sm" disabled={Boolean(bloqueio) || working !== null} onClick={() => setConfirming("mais")}>
            {working === "mais" ? <Loader2 className="animate-spin" /> : <Play />}
            Rodar mais {pluralize(rodadas, "rodada")}
          </Button>
        </DisabledHint>
      </div>

      <ConfirmClaudeDialog
        open={confirming === "mais"}
        onOpenChange={(open) => !open && setConfirming(null)}
        title={`Rodar mais ${pluralize(rodadas, "rodada")} de crítica e refino?`}
        confirmLabel="Rodar e usar a assinatura"
        onConfirm={() => void maisRodadas()}
      >
        O Claude retoma a conversa que escreveu o site e corrige o que a última crítica apontou; depois, uma conversa
        nova dá as notas de novo. O site é entregue assim que todas chegarem a {minima}. Se o novo limite chegar antes,
        ele para aqui outra vez.
      </ConfirmClaudeDialog>

      <AlertDialog open={confirming === "aceitar"} onOpenChange={(open) => !open && setConfirming(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Entregar o site como está?</AlertDialogTitle>
            <AlertDialogDescription>
              O site passa a valer como entregue, {abaixo.length > 0 ? `com ${pluralize(abaixo.length, "critério")} abaixo de ${minima}` : `sem a nota ${minima} confirmada`}:
              entra na lista de sites do projeto, pode receber ajustes e segue para o GitHub. Fica registrado que a
              entrega foi uma decisão sua, e com que notas. Isto não usa o Claude.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <AlertDialogAction onClick={() => void aceitar()}>Entregar como está</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}

/**
 * As etapas do motor, com chamadas e builds: é consulta técnica, então fica
 * recolhida. Abre sozinha quando a etapa mais recente falhou — o motivo da
 * falha vem escrito inteiro, e não só no `title`.
 */
export function ClaudeStagesHistory({ etapas }: { etapas: ClaudeSite["etapas"] }) {
  const falhas = etapas.filter((etapa) => etapa.status === "falhou").length;
  const ultimaFalhou = etapas.at(-1)?.status === "falhou";
  return (
    <TechnicalDetails
      open={ultimaFalhou}
      label={
        <>
          Histórico técnico · {pluralize(etapas.length, "etapa")}
          {falhas > 0 && ` · ${pluralize(falhas, "falhou", "falharam")}`}
        </>
      }
    >
      <div className="overflow-x-auto rounded-lg border text-foreground">
        <table className="w-full min-w-lg text-xs">
          <thead className="bg-muted/40 text-left text-muted-foreground">
            <tr>
              <th className="px-3 py-1.5 font-medium">Etapa</th>
              <th className="px-3 py-1.5 font-medium">Situação</th>
              <th className="px-3 py-1.5 font-medium">Chamadas</th>
              <th className="px-3 py-1.5 font-medium">Builds</th>
              <th className="px-3 py-1.5 font-medium">Início</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {etapas.map((etapa) => (
              <tr key={etapa.n} className="align-top">
                <td className="px-3 py-1.5 first-letter:uppercase">
                  {claudeStageLabel(etapa.etapa)}
                  {etapa.rodada ? ` · rodada ${etapa.rodada}` : null}
                  {etapa.pedido && (
                    <span className="block max-w-xs truncate text-muted-foreground normal-case" title={etapa.pedido}>
                      {etapa.pedido}
                    </span>
                  )}
                </td>
                <td className="px-3 py-1.5">
                  <Badge variant={stageVariant[etapa.status]}>{stageStatus[etapa.status]}</Badge>
                  {etapa.motivoFalha && (
                    <span className="mt-0.5 block max-w-xs break-words text-muted-foreground">{etapa.motivoFalha}</span>
                  )}
                </td>
                <td className="px-3 py-1.5 tabular-nums">
                  {etapa.chamadas} de {etapa.limite}
                </td>
                <td className="px-3 py-1.5 tabular-nums">
                  {etapa.builds}
                  {etapa.errosBuild > 0 && ` · ${pluralize(etapa.errosBuild, "erro")}`}
                </td>
                <td className="px-3 py-1.5 tabular-nums text-muted-foreground">{formatDateTime(etapa.inicio)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </TechnicalDetails>
  );
}

/**
 * O site no GitHub: se a versão validada já foi, quando, e o botão para
 * mandar a que falta. O envio automático só acontece quando quem pediu a
 * geração também pode publicar; senão o site espera aqui.
 */
function GitHubRow({
  state,
  push,
  busy,
  principal,
  onPush,
}: {
  state: GitHubState;
  push: NonNullable<ClaudeProjectDetail["project"]>["push"] | null;
  /** O motivo, quando há pedido na fila, já está escrito no topo do cartão. */
  busy: boolean;
  /** É o próximo passo do site: o botão vem preenchido. */
  principal: boolean;
  onPush: () => void;
}) {
  const { can } = usePermissions();
  const { site, validado, enviado, pendente } = state;
  const semPublicar = !can("publicar");
  const motivo = semPublicar ? claudeBlock.semPublicar : busy ? claudeBlock.naFila : null;
  const quem = push?.automatic ? ", pelo painel" : push?.by ? `, por ${push.by}` : "";

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border px-3 py-2">
        <div className="min-w-0 flex-1 text-sm">
          <p className="font-medium">
            GitHub
            {site.repoFullName && (
              <span className="ml-2 font-mono text-xs font-normal text-muted-foreground">{site.repoFullName}</span>
            )}
          </p>
          <p className="text-xs text-muted-foreground">
            {!site.repoFullName ? (
              validado !== null ? (
                "O site foi gerado e validado, e ainda não está no GitHub."
              ) : (
                "O site ainda não está no GitHub. Ele é validado no envio."
              )
            ) : pendente ? (
              enviado === null ? (
                "Há uma versão validada que ainda não foi ao GitHub: o link do cliente segue com a anterior."
              ) : (
                "Há uma versão validada depois do último envio: o link do cliente segue com a anterior."
              )
            ) : enviado !== null ? (
              <>
                {validado !== null ? "Versão validada enviada" : "Enviado"} <When at={site.claudePushedAt} />
                {quem}.
              </>
            ) : (
              "O site está no repositório."
            )}
          </p>
        </div>
        <DisabledHint reason={motivo}>
          <Button size="sm" variant={principal ? "default" : "outline"} disabled={Boolean(motivo)} onClick={onPush}>
            <Upload />
            {site.repoFullName ? (pendente ? "Enviar ao GitHub" : "Enviar de novo") : "Enviar ao GitHub"}
          </Button>
        </DisabledHint>
        {semPublicar && <Reason className="basis-full">{claudeBlock.semPublicar}</Reason>}
      </div>
      {push?.state === "failed" && push.message && (
        <Alert variant="destructive">
          <TriangleAlert />
          <AlertTitle>{push.automatic ? "O envio automático ao GitHub falhou" : "O último envio ao GitHub falhou"}</AlertTitle>
          <AlertDescription>
            <pre className="max-h-40 overflow-y-auto font-sans text-sm whitespace-pre-wrap">{push.message}</pre>
          </AlertDescription>
        </Alert>
      )}
      {push?.state === "sent" && push.message && (
        <Alert variant="warning">
          <TriangleAlert />
          <AlertTitle>O site foi ao GitHub, mas a prévia não foi publicada</AlertTitle>
          <AlertDescription>{push.message}</AlertDescription>
        </Alert>
      )}
    </div>
  );
}
