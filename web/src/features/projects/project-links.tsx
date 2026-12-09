import { Eye, FolderPlus, Globe } from "lucide-react";
import type { ReactNode } from "react";
import type { Project } from "@/lib/api";
import { formatDate, projectIdentity, timeOf } from "@/lib/format";
import { GoogleDriveIcon } from "@/components/brand-icons";
import { DisabledHint } from "@/components/disabled-hint";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { nextStep } from "./next-step";
import { approvalUrlOf, siteUrlOf } from "./site-engine";

/**
 * Os dois endereços do projeto, sempre no mesmo lugar da linha: o domínio
 * principal e o link de aprovação do cliente. São secundários ao botão do
 * passo, e por isso discretos — um fundo cinza leve, que os separa do fundo
 * da linha, sem borda, no tom de apoio. Sem o endereço, o
 * botão fica cinza e não responde; o motivo vem no título e para o leitor de
 * tela. Quando o próprio botão do passo já abre o endereço (um site no ar:
 * "Abrir site"), ele não se repete aqui.
 *
 * Na tabela (`inline`) os dois são só ícone — o globo, o site; o olho, a
 * área de aprovação —, na mesma linha do botão do passo, à esquerda dele. A
 * dica diz o que cada um abre e para onde, no ponteiro e no foco do teclado;
 * desligado, diz por quê. O que não aparece deixa o lugar vazio, e o botão do
 * passo fica alinhado de uma linha para a outra.
 */
export function ProjectLinks({
  project,
  layout = "stack",
  className,
}: {
  project: Project;
  /**
   * `inline`: só os ícones, lado a lado, ao lado do botão do passo (a tabela).
   * `stack`: um sob o outro, na largura do botão do passo.
   * `row`: lado a lado, dividindo a linha (o cartão do celular).
   */
  layout?: "inline" | "stack" | "row";
  className?: string;
}) {
  const passo = nextStep(project);
  const jaNoPasso = passo.kind === "link" ? passo.href : null;
  const site = siteUrlOf(project);
  const aprovacao = approvalUrlOf(project);
  const largura = layout === "stack" ? "w-step" : "w-full";
  const mostraSite = !(site && site === jaNoPasso);
  const mostraAprovacao = !(aprovacao && aprovacao === jaNoPasso);
  const vazio = <span aria-hidden className="size-8 shrink-0" />;
  if (layout === "inline") {
    return (
      <div className={cn("flex shrink-0 items-center gap-1", className)} onClick={(event) => event.stopPropagation()}>
        {mostraSite ? <IconLink href={site} icon={<Globe />} label="Abrir site" reason="Este projeto ainda não tem domínio." /> : vazio}
        {mostraAprovacao ? (
          <IconLink href={aprovacao} icon={<Eye />} label="Abrir área de aprovação" reason="Este projeto ainda não tem área de aprovação." />
        ) : (
          vazio
        )}
      </div>
    );
  }
  return (
    <div
      className={cn("grid gap-1", layout === "stack" ? "w-step" : "grid-cols-2 gap-2", className)}
      onClick={(event) => event.stopPropagation()}
    >
      {mostraSite && (
        <LinkButton href={site} icon={<Globe />} reason="Este projeto ainda não tem domínio." width={largura}>
          Abrir site
        </LinkButton>
      )}
      {mostraAprovacao && (
        <LinkButton href={aprovacao} icon={<Eye />} reason="Este projeto ainda não tem área de aprovação." width={largura}>
          Abrir área de aprovação
        </LinkButton>
      )}
    </div>
  );
}

/** O endereço sem o protocolo, para a dica: "cliente.com.br/contato". */
const semProtocolo = (href: string) => href.replace(/^https?:\/\//, "").replace(/\/$/, "");

/**
 * Um endereço só com o ícone, na tabela. A dica e o nome acessível dizem o que
 * ele abre e o endereço; sem endereço, o ícone fica cinza e quem recebe o foco
 * e mostra o motivo é o invólucro — o botão desligado não recebe nem um nem
 * outro.
 */
function IconLink({ href, icon, label, reason }: { href: string | null; icon: ReactNode; label: string; reason: string }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        {href ? (
          <Button asChild variant="ghost" size="icon" className="shrink-0 bg-muted text-muted-foreground hover:bg-accent hover:text-foreground">
            <a href={href} target="_blank" rel="noreferrer" aria-label={`${label}: ${semProtocolo(href)}`}>
              {icon}
            </a>
          </Button>
        ) : (
          <span
            tabIndex={0}
            role="img"
            aria-label={`${label}: ${reason}`}
            className="inline-flex size-8 shrink-0 cursor-not-allowed items-center justify-center rounded-md bg-muted/50 text-muted-foreground/50 outline-none focus-visible:ring-2 focus-visible:ring-ring/60 [&_svg]:size-4"
          >
            {icon}
          </span>
        )}
      </TooltipTrigger>
      <TooltipContent>
        <span className="block font-medium">{label}</span>
        <span className="block break-all opacity-80">{href ? semProtocolo(href) : reason}</span>
      </TooltipContent>
    </Tooltip>
  );
}

function LinkButton({
  href,
  icon,
  reason,
  width,
  children,
}: {
  href: string | null;
  icon: ReactNode;
  reason: string;
  width: string;
  children: ReactNode;
}) {
  if (!href) {
    return (
      <DisabledHint reason={reason}>
        <Button variant="ghost" size="xs" disabled className={cn(width, "justify-center bg-muted/50 text-muted-foreground")}>
          {icon}
          {children}
          <span className="sr-only">: {reason}</span>
        </Button>
      </DisabledHint>
    );
  }
  return (
    <Button asChild variant="ghost" size="xs" className={cn(width, "justify-center bg-muted text-muted-foreground hover:bg-accent hover:text-foreground")}>
      <a href={href} target="_blank" rel="noreferrer" title={href}>
        {icon}
        {children}
      </a>
    </Button>
  );
}

/**
 * A linha de apoio do projeto: de onde ele veio e quando, e o material.
 * "Recebida no Drive em 09/10/2026 · 4 arquivos · com briefing", com a marca do
 * Drive; ou "Criado no painel em 15/10/2026 · 4 arquivos". A data é a corrigida
 * à mão, quando há; senão a do nome da pasta; senão a da criação.
 *
 * `compact` (a linha da tabela): o ícone diz de onde veio, e o texto começa
 * na data — "09/10/2026 · 4 arquivos · com briefing"; a frase por extenso
 * fica para o leitor de tela e o título.
 */
export function ProjectOrigin({
  project,
  material,
  compact = false,
  className,
}: {
  project: Project;
  /** O material em poucas palavras ("4 arquivos", "com briefing"); a frase inteira vai no título. */
  material?: { main: string; sub: string | null; full: string };
  compact?: boolean;
  className?: string;
}) {
  const doPainel = project.source === "panel";
  const recebido = projectIdentity(project).collectedAt ?? (timeOf(project.createdTime) !== null ? new Date(project.createdTime) : null);
  const quando = recebido ? formatDate(recebido) : null;
  const prefixo = doPainel ? "Criado no painel" : "Recebida no Drive";
  const origem = `${prefixo}${quando ? ` em ${quando}` : ""}`;
  const texto = [compact ? quando : origem, material?.main, material?.sub].filter(Boolean).join(" · ");
  const titulo = [doPainel ? "Projeto criado no painel" : "Pasta do Google Drive", quando, material?.full].filter(Boolean).join(" · ");
  return (
    <p className={cn("flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground", className)} title={titulo}>
      {doPainel ? <FolderPlus className="size-3.5 shrink-0" aria-hidden /> : <GoogleDriveIcon className="size-3.5" />}
      <span className="truncate">
        {compact && <span className="sr-only">{quando ? `${prefixo} em ` : `${prefixo} · `}</span>}
        {texto}
      </span>
    </p>
  );
}
