import { createElement, useState, type ReactNode } from "react";
import {
  Activity,
  CheckCheck,
  ClipboardCopy,
  CopyPlus,
  ExternalLink,
  Eye,
  EyeOff,
  FilePen,
  FolderOpen,
  Globe,
  History,
  Layers,
  Link2,
  Loader2,
  MessageSquareReply,
  MoreHorizontal,
  Pencil,
  PencilLine,
  Play,
  RefreshCw,
  Replace,
  Rocket,
  RotateCcw,
  ScanText,
  Send,
  Sparkles,
  Trash2,
  TriangleAlert,
} from "lucide-react";
import { isPanelProject, type Project } from "@/lib/api";
import type { AccessPermission } from "@shared/access-permissions.js";
import { isExternalSite } from "@shared/external-site.js";
import { clientUrlOf, devAreaOf, isClaudeSite, projectStatus } from "@/features/projects/project-status";
import { noPermission, usePermissions } from "@/lib/permissions";
import { copyBrief } from "@/features/projects/copy-brief";
import {
  lovableEditorUrl,
  nextStep,
  stepPermission,
  stepUnavailableReason,
  type NextStep,
} from "@/features/projects/next-step";
import { latestLovableSite, lovableUrlOf, repoOf, repoUrlOf } from "@/features/projects/site-engine";
import { ClaudeIcon, GitHubIcon, GoogleDriveIcon, LovableIcon, type IconComponent } from "@/components/brand-icons";
import { DisabledHint } from "@/components/disabled-hint";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";

export type ProjectActionHandlers = {
  /**
   * A tela de geração: prompt, anexos do Drive e imagens de banco para
   * conferir antes de gastar crédito.
   */
  onGenerate: (project: Project) => void;
  onReply: (project: Project) => void;
  onPublish: (project: Project) => void;
  /** Abre a edição do projeto: domínio, nome, etapa, data, responsável e observação. */
  onEdit: (project: Project) => void;
  /** Oculta o projeto, ou mostra de novo um oculto. */
  onToggleHidden?: (project: Project) => void;
  /** Abre o projeto com o campo do Share preview em foco. */
  onCreateLink: (project: Project) => void;
  onSendToClient: (project: Project) => Promise<void>;
  onVerifyLink: (project: Project) => Promise<void>;
  /**
   * Publica na área de aprovação agora, mesmo com link de visualização já
   * criado. Ausente quando a área não está configurada no .env.
   */
  onPublishToApprovalArea?: (project: Project) => Promise<void>;
  /** Vincula um site feito fora do painel (Lovable à mão ou outro repositório). */
  onLinkSite?: (project: Project) => void;
  /** Troca o projeto do Lovable do site (refeito num projeto novo). */
  onChangeProject?: (project: Project) => void;
  /** Mostra só as coletas deste domínio. */
  onFindDomain?: (domain: string) => void;
  /** Abre outro projeto pelo id — a coleta do mesmo domínio que tem o site. */
  onOpenProjectById?: (projectId: string) => void;
  /** Abre o projeto na linha do tempo: o que aconteceu, quando e por quem. */
  onShowTimeline?: (project: Project) => void;
  /** Projeto criado no painel: manda o código do site ao GitHub. */
  onPushSite?: (project: Project) => void;
  /** Projeto criado no painel: abre a cópia fiel de um site. */
  onOpenCopy?: (project: Project) => void;
  /** Projeto criado no painel: extrai o conteúdo de outro site para servir de material. */
  onOpenExtraction?: (project: Project) => void;
  /** Projeto criado no painel: abre os arquivos dele. */
  onOpenFiles?: (project: Project) => void;
  /** Projeto criado no painel: exclui, depois de confirmar. */
  onDeleteProject?: (project: Project) => void;
  /**
   * Abre o projeto na aba do Claude: acompanhar a execução, revisar o
   * briefing, aprovar a direção, ver o erro, pedir um ajuste.
   */
  onOpenClaude?: (project: Project) => void;
  /** Abre a tela de geração já no motor Claude. */
  onGenerateWithClaude?: (project: Project) => void;
  /** Manda ao GitHub o site que o Claude gerou e validou. */
  onPushClaudeSite?: (project: Project) => void;
};

const icons: Record<string, IconComponent> = {
  Gerar: Sparkles,
  Responder: MessageSquareReply,
  "Criar link": Link2,
  "Novo link": Link2,
  "Verificar link": RefreshCw,
  "Enviar ao cliente": Send,
  Publicar: Rocket,
  "Publicar prévia": Eye,
  "Ver erro": TriangleAlert,
  "Abrir site": Globe,
  "Abrir no Drive": GoogleDriveIcon,
  "Enviar ao GitHub": GitHubIcon,
  "Abrir arquivos": FolderOpen,
  "Abrir coleta": Layers,
  "Conectar GitHub": GitHubIcon,
  Acompanhar: Activity,
};

/** Os passos que abrem a aba do Claude: o ícone do que se vai fazer lá. */
const claudeIcons: Record<string, IconComponent> = {
  Acompanhar: Activity,
  "Revisar e gerar": Sparkles,
  "Corrigir briefing": FilePen,
  "Aprovar direção": CheckCheck,
  Continuar: Play,
  "Ver erro": TriangleAlert,
  Retomar: RotateCcw,
};

const stepIcon = (step: NextStep): IconComponent => {
  if (step.kind === "claude") return claudeIcons[step.label] ?? ClaudeIcon;
  // Acompanhar o agente do Lovable leva a marca dele.
  if (step.what === "Acompanhar o Lovable") return LovableIcon;
  return icons[step.label] ?? ExternalLink;
};

/**
 * Por que o botão do passo está fora de alcance agora, ou `null`: falta de
 * permissão, ou um endereço que ainda não existe. É o mesmo texto que a
 * coluna "Próximo passo" escreve, para quem não tem hover.
 */
export function useStepBlock(project: Project, approvalAreaReady: boolean) {
  const { can } = usePermissions();
  const step = nextStep(project);
  const permission = stepPermission[step.kind];
  if (permission && !can(permission)) return { step, reason: noPermission[permission] };
  return { step, reason: stepUnavailableReason(step, approvalAreaReady) };
}

/**
 * As ações de um projeto: o próximo passo à vista, num botão só, e o resto no
 * menu "⋯", em grupos.
 *
 * O botão muda com a etapa mas fica sempre no mesmo lugar. Preenchido quando
 * o passo depende de alguém agora; contornado quando quem anda é o painel ou
 * o cliente; vermelho quando o projeto está com problema.
 */
export function ProjectActions({
  project,
  onGenerate,
  onReply,
  onPublish,
  onEdit,
  onToggleHidden,
  onCreateLink,
  onSendToClient,
  onVerifyLink,
  onPublishToApprovalArea,
  onLinkSite,
  onChangeProject,
  onShowTimeline,
  onPushSite,
  onOpenCopy,
  onOpenExtraction,
  onOpenFiles,
  onOpenProjectById,
  onDeleteProject,
  onOpenClaude,
  onGenerateWithClaude,
  onPushClaudeSite,
  stepInView = false,
  size = "sm",
  uniform = false,
  below,
  beside,
  className,
}: {
  project: Project;
  /**
   * O destino do próximo passo já está na tela (a aba do Claude aberta, com os
   * botões dela): o botão daqui não teria o que fazer, e some. O menu fica.
   */
  stepInView?: boolean;
  size?: "sm" | "default";
  /**
   * Na lista: o botão do passo tem sempre a mesma largura, com o rótulo
   * centralizado — um embaixo do outro, as bordas batem e o "⋯" fica sempre
   * no mesmo lugar.
   */
  uniform?: boolean;
  /**
   * O que vai sob o botão do passo, na largura dele (os endereços, na
   * tabela): fica no mesmo bloco do botão, e as bordas batem sem conta de
   * margem.
   */
  below?: ReactNode;
  /**
   * O que vai à esquerda do botão do passo, na mesma linha (os endereços, na
   * tabela): o botão e o "⋯" ficam sempre na ponta direita.
   */
  beside?: ReactNode;
  className?: string;
} & ProjectActionHandlers) {
  const { can } = usePermissions();
  const [busy, setBusy] = useState(false);
  const { step, reason } = useStepBlock(project, Boolean(onPublishToApprovalArea));
  // O site do Lovable mais recente, mesmo com um do Claude depois dele: o
  // projeto continua lá, e o menu é o caminho até ele.
  const lovableSite = latestLovableSite(project);
  const editor = lovableSite ? lovableUrlOf(lovableSite) : null;
  // O repositório do site atual (ou o da publicação), quando ele já foi ao GitHub.
  const repo = repoOf(project);
  const repoUrl = repoUrlOf(project);
  const hasSite = project.generations.length > 0;
  const site = project.generations.at(-1);
  /** Criado no painel: sem pasta no Drive, sem geração pelo Lovable. */
  const fromPanel = isPanelProject(project);
  const inApprovalArea = Boolean(site?.devArea?.repoFullName && site.devArea.state !== "retired");

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    try {
      await action();
    } finally {
      setBusy(false);
    }
  };

  const act = (current: NextStep) => {
    switch (current.kind) {
      case "generate":
        // Sempre a tela de conferência: é por ela que se escolhem as fotos e
        // se vê o que vai no envio. O envio em lote continua na seleção.
        return onGenerate(project);
      case "generate-claude":
        return (onGenerateWithClaude ?? onGenerate)(project);
      case "reply":
        return onReply(project);
      case "publish":
        return onPublish(project);
      case "approval":
        if (onPublishToApprovalArea) return void run(() => onPublishToApprovalArea(project));
        return;
      case "send":
        return void run(() => onSendToClient(project));
      case "verify-link":
        return void run(() => onVerifyLink(project));
      case "create-link":
        // O editor abre em outra aba; ao voltar, o painel já está com o
        // projeto aberto e o campo de colar em foco.
        if (current.href) window.open(current.href, "_blank", "noopener,noreferrer");
        return onCreateLink(project);
      case "push-site":
        return onPushSite?.(project);
      case "copy":
        return onOpenCopy?.(project);
      case "extract":
        return onOpenExtraction?.(project);
      case "files":
        return onOpenFiles?.(project);
      case "open-collection":
        return onOpenProjectById?.(current.projectId);
      case "claude":
        return onOpenClaude?.(project);
      case "push-claude":
        return onPushClaudeSite?.(project);
      case "link":
        if (current.href) window.open(current.href, "_blank", "noopener,noreferrer");
    }
  };

  const variant = step.variant === "primary" ? "default" : step.variant;

  // O que o menu precisa saber para dizer o que vale agora neste projeto.
  const { stage } = projectStatus(project);
  const editorUrl = lovableEditorUrl(project);
  const area = devAreaOf(site);
  const clientUrl = clientUrlOf(site);
  const runUrl = project.publication?.lastAttempt?.runUrl ?? area?.lastRun?.runUrl ?? null;
  const liveUrl =
    stage === "live" && project.publication?.domain
      ? `https://${project.publication.domain}`
      : stage === "manual-no-ar" && project.domain
        ? `https://${project.domain}`
        : null;
  const claudeSite = isClaudeSite(site);
  const semSite = "Ainda não há site gerado.";
  const semTela = "Não dá para fazer daqui; abra pela lista de projetos.";

  /**
   * Um item do menu. O menu mostra sempre todas as ações, na mesma ordem: a
   * que não vale para este projeto fica cinza e não responde, com o motivo no
   * tooltip (e para o leitor de tela). A falta de permissão fica escrita
   * embaixo, como antes.
   */
  const item = (
    key: string,
    icon: ReactNode,
    label: string,
    onSelect: (() => void) | undefined,
    {
      permission,
      title,
      unavailable = null,
      disabled = false,
      destructive = false,
    }: {
      permission?: AccessPermission;
      title?: string;
      /** Por que a ação não vale para este projeto agora; `null` quando vale. */
      unavailable?: string | null;
      disabled?: boolean;
      destructive?: boolean;
    } = {},
  ) => {
    const reason = unavailable ?? (onSelect ? null : semTela);
    const blocked = !reason && permission && !can(permission) ? noPermission[permission] : null;
    const off = Boolean(reason || blocked) || disabled;
    return (
      <DropdownMenuItem
        key={key}
        onSelect={onSelect}
        disabled={off}
        variant={destructive && !off ? "destructive" : "default"}
        title={reason ?? title}
        className={cn("items-start", reason && unavailableClass)}
      >
        <span className="mt-0.5 [&_svg]:size-4">{icon}</span>
        <span className="min-w-0">
          <span className="block">{label}</span>
          {blocked && <span className="block text-xs text-muted-foreground">{blocked}</span>}
          {reason && <span className="sr-only">: {reason}</span>}
        </span>
      </DropdownMenuItem>
    );
  };

  /** Um endereço externo: abre em outra aba, ou fica cinza quando ainda não existe. */
  const linkItem = (key: string, icon: ReactNode, label: string, href: string | null | undefined, unavailable: string, title?: string) =>
    href ? (
      <DropdownMenuItem key={key} asChild>
        <a href={href} target="_blank" rel="noreferrer" title={title}>
          {icon}
          {label}
        </a>
      </DropdownMenuItem>
    ) : (
      item(key, icon, label, () => {}, { unavailable })
    );

  const github = fromPanel
    ? item("push-site", <GitHubIcon />, hasSite ? "Atualizar o site no GitHub" : "Enviar site ao GitHub", onPushSite && (() => onPushSite(project)), {
        permission: "publicar",
        title: "Manda o código do site, guardado nos arquivos do projeto, para o repositório no GitHub.",
      })
    : item("push-claude", <GitHubIcon />, "Enviar site ao GitHub", onPushClaudeSite && (() => onPushClaudeSite(project)), {
        permission: "publicar",
        title: "Manda ao GitHub o site que o Claude gerou e validou.",
        unavailable: !hasSite
          ? semSite
          : !claudeSite
            ? "O site do Lovable vai ao GitHub pela integração do próprio Lovable."
            : stage === "to-github" || stage === "github-failed"
              ? null
              : "Não há site validado do Claude esperando o envio.",
      });

  const siteItems = [
    item("generate", <Sparkles />, hasSite ? "Gerar outro site" : "Gerar site", () => onGenerate(project), {
      permission: "gerar",
      title: "Abre a tela de geração: o prompt, os anexos e o motor.",
      unavailable: fromPanel ? "Projeto criado no painel gera com o Claude (item abaixo)." : null,
    }),
    item("claude-generate", <ClaudeIcon />, "Gerar site com o Claude", onGenerateWithClaude && (() => onGenerateWithClaude(project)), {
      permission: "gerar",
      title: "O Claude lê os arquivos do projeto, escreve o briefing e, depois de revisado, gera o site.",
    }),
    item("reply", <MessageSquareReply />, "Responder ao agente", () => onReply(project), {
      permission: "gerar",
      unavailable: stage === "awaiting-input" ? null : "Só quando o agente do Lovable para e pede uma resposta.",
    }),
    item("claude", claudeSite ? <PencilLine /> : <ClaudeIcon />, claudeSite ? "Ajustar com o Claude" : "Abrir no Claude", onOpenClaude && (() => onOpenClaude(project)), {
      title: claudeSite ? "Pedir ajuste, validar, ver as telas e o histórico do site." : "Acompanhar a execução, revisar o briefing, aprovar a direção.",
      unavailable: project.claude || fromPanel || claudeSite ? null : "O projeto ainda não passou pelo Claude.",
    }),
    github,
    ...(fromPanel && project.purpose !== "files"
      ? [
          item("copy-site", <CopyPlus />, project.copy ? "Ver a cópia fiel do site" : "Copiar um site existente", onOpenCopy && (() => onOpenCopy(project)), {
            title: "Traz para este projeto um site igual a outro que já existe, pelo endereço ou pelos arquivos, e mede o quanto saiu igual.",
          }),
        ]
      : []),
    ...(fromPanel
      ? [
          item(
            "extract-site",
            <ScanText />,
            project.extraction ? "Ver o conteúdo extraído de um site" : "Extrair o conteúdo de um site",
            onOpenExtraction && (() => onOpenExtraction(project)),
            {
              title: "Guarda neste projeto os textos, imagens, páginas e documentos de um site no ar, para o Claude criar um site novo com eles.",
            },
          ),
        ]
      : []),
    item(
      "change",
      <Replace />,
      isExternalSite(site) ? "Definir projeto do Lovable" : "Trocar projeto do Lovable",
      onChangeProject && (() => onChangeProject(project)),
      {
        permission: "gerar",
        title: "O site foi refeito num projeto novo do Lovable: aponta o site para ele, mantendo o link do cliente.",
        unavailable: site?.id ? null : semSite,
      },
    ),
    item("link-site", <Link2 />, hasSite ? "Vincular outro site existente" : "Vincular site existente", onLinkSite && (() => onLinkSite(project)), {
      permission: "gerar",
      title: "Liga um site feito fora do painel — no Lovable ou em outro repositório — a este projeto.",
    }),
  ];

  const deliveryItems = [
    item(
      "create-link",
      <Link2 />,
      site?.sharePreviewUrl ? "Criar novo link" : "Criar link",
      () => {
        // Como no botão: o editor em outra aba, e o campo de colar em foco aqui.
        if (editorUrl) window.open(editorUrl, "_blank", "noopener,noreferrer");
        onCreateLink(project);
      },
      {
        permission: "gerar",
        title: "Abre o editor do Lovable para criar o Share preview e cola o link aqui.",
        unavailable: !site ? semSite : editorUrl ? null : "Só para sites do Lovable; os outros têm o link na área de aprovação.",
      },
    ),
    item(
      "approval",
      <Eye />,
      inApprovalArea ? "Publicar de novo na área de aprovação" : "Publicar na área de aprovação",
      onPublishToApprovalArea && (() => void run(() => onPublishToApprovalArea(project))),
      {
        permission: "publicar",
        disabled: busy,
        title: "Publica o site numa pasta da área de aprovação; o link do cliente passa a ser ela.",
        unavailable: !onPublishToApprovalArea
          ? "A área de aprovação não está configurada (Configurações → Área de aprovação)."
          : site?.id
            ? null
            : semSite,
      },
    ),
    item("verify", <RefreshCw />, "Verificar link", () => void run(() => onVerifyLink(project)), {
      disabled: busy,
      title: "Confere se o link do cliente abre.",
      unavailable: !site?.id ? semSite : site.sharePreviewUrl || clientUrl ? null : "Ainda não há link do cliente.",
    }),
    item("send", <Send />, site?.deliveredAt ? "Enviar de novo ao cliente" : "Enviar ao cliente", () => void run(() => onSendToClient(project)), {
      permission: "gerar",
      disabled: busy,
      title: "Copia a mensagem com o link e registra a entrega.",
      unavailable: !site?.id ? semSite : clientUrl ? null : "Ainda não há link do cliente.",
    }),
    item("publish", <Rocket />, "Publicar no domínio", () => onPublish(project), {
      permission: "publicar",
      unavailable: hasSite ? null : semSite,
    }),
  ];

  const projectItems = [
    item("timeline", <History />, "Linha do tempo", onShowTimeline && (() => onShowTimeline(project))),
    item("edit", <Pencil />, "Editar informações", () => onEdit(project), { permission: "organizar" }),
    project.details?.hidden
      ? item("unhide", <Eye />, "Mostrar de novo", onToggleHidden && (() => onToggleHidden(project)), { permission: "organizar" })
      : item("hide", <EyeOff />, "Ocultar projeto", onToggleHidden && (() => onToggleHidden(project)), {
          permission: "organizar",
          title: "Tira o projeto da lista, dos contadores, do Dashboard e do relatório. Ele volta pela aba Ocultos.",
        }),
    item("files", <FolderOpen />, "Abrir arquivos", onOpenFiles && (() => onOpenFiles(project))),
    item("copy-brief", <ClipboardCopy />, "Copiar prompt", () => void copyBrief(project), {
      unavailable: project.brief ? null : "O projeto ainda não tem prompt.",
    }),
    item(
      "open-collection",
      <Layers />,
      "Abrir coleta do site",
      onOpenProjectById && (() => project.domainSite && onOpenProjectById(project.domainSite.projectId)),
      { unavailable: stage === "other-collection" && project.domainSite ? null : "Não há outra coleta deste domínio com o site." },
    ),
    item("delete", <Trash2 />, "Excluir projeto", onDeleteProject && (() => onDeleteProject(project)), {
      permission: "organizar",
      destructive: true,
      unavailable: fromPanel ? null : "Só projetos criados no painel podem ser excluídos.",
    }),
  ];

  const openItems = [
    linkItem("site", <Globe />, "Site no domínio", liveUrl, "O site ainda não está no ar no domínio."),
    linkItem("client-link", <ExternalLink />, "Link do cliente", clientUrl, hasSite ? "Ainda não há link do cliente." : semSite),
    linkItem("lovable", <LovableIcon />, "Lovable", editor, "Este site não tem projeto no Lovable."),
    linkItem("github", <GitHubIcon />, "Repositório no GitHub", repoUrl, "O site ainda não foi ao GitHub.", repo ?? undefined),
    linkItem("run", <Activity />, "Execução no GitHub", runUrl, "Nenhuma publicação ou prévia rodou ainda."),
    linkItem(
      "drive",
      <GoogleDriveIcon />,
      "Pasta no Drive",
      fromPanel ? null : project.webViewLink,
      fromPanel ? "Projeto criado no painel, sem pasta no Drive." : "A pasta do Drive não tem endereço.",
    ),
  ];

  const group = (label: string, items: ReactNode[], separator = false) => (
    <>
      {separator && <DropdownMenuSeparator />}
      <DropdownMenuGroup>
        <DropdownMenuLabel>{label}</DropdownMenuLabel>
        {items}
      </DropdownMenuGroup>
    </>
  );

  return (
    <div
      className={cn("flex min-w-0 justify-end", uniform ? "items-start gap-2" : "items-center gap-1", className)}
      onClick={(event) => event.stopPropagation()}
    >
      {beside}
      {!stepInView && (
        <div className={cn("min-w-0", below != null && "w-step space-y-1.5")}>
          <DisabledHint reason={reason}>
            <Button
              size={size}
              variant={variant}
              disabled={Boolean(reason) || busy}
              onClick={() => act(step)}
              // Quando o rótulo é curto demais para dizer tudo, a dica diz por extenso.
              title={step.hint}
              className={cn(uniform && "w-step justify-center")}
            >
              {busy ? <Loader2 className="animate-spin" /> : createElement(stepIcon(step))}
              {step.label}
            </Button>
          </DisabledHint>
          {below}
        </div>
      )}
      {/* Na lista, um fio separa o passo do menu: o botão faz o próximo passo,
          o "⋯" guarda o resto. Na tabela (com os endereços embaixo) ele é igual
          ao fio das colunas: sobe os 12px do recuo da célula até a linha de
          cima e tem os mesmos 44px (`cell-divider`), terminando na base do
          botão. No cartão do celular, sem linha de cima, fica na altura do
          botão, centrado nele. */}
      {uniform && !stepInView && (
        <span
          aria-hidden
          className={cn(
            "w-px shrink-0 bg-border",
            below != null || beside != null ? "-mt-3 h-11" : "mt-1 h-5 pointer-coarse:mt-3",
          )}
        />
      )}

      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size={size === "sm" ? "icon-sm" : "icon"}
            className="shrink-0 text-muted-foreground hover:text-foreground"
            aria-label={`Mais ações de ${project.alias ?? project.name}`}
            title="Mais ações"
          >
            <MoreHorizontal />
          </Button>
        </DropdownMenuTrigger>
        {/* Todas as ações, sempre no mesmo lugar: duas colunas a partir de
            640px — o site e o link de um lado, o projeto e os endereços do
            outro —, uma só no celular. */}
        <DropdownMenuContent align="end" className="w-64 sm:grid sm:w-136 sm:grid-cols-2 sm:gap-x-1">
          <div className="min-w-0">
            {group("Site", siteItems)}
            {group("Link e publicação", deliveryItems, true)}
          </div>
          <div className="min-w-0">
            <DropdownMenuSeparator className="sm:hidden" />
            {group("Projeto", projectItems)}
            {group("Abrir em", openItems, true)}
          </div>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

/**
 * A ação que não vale para o projeto: cinza, sem cor de marca, e o cursor diz
 * que não responde. O ponteiro continua chegando nela só para o tooltip do
 * motivo aparecer — o menu não a seleciona.
 */
const unavailableClass =
  "data-disabled:pointer-events-auto data-disabled:cursor-not-allowed data-disabled:text-muted-foreground data-disabled:grayscale";
