import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CircleCheck, FileText, FolderOpen, Loader2, RotateCcw, ScanText, TriangleAlert } from "lucide-react";
import { toast } from "sonner";
import {
  cancelSiteExtraction,
  fetchSiteExtraction,
  startSiteExtraction,
  type Project,
  type SiteExtraction,
} from "@/lib/api";
import { pluralize, projectIdentity } from "@/lib/format";
import { noPermission, usePermissions } from "@/lib/permissions";
import { queryKeys } from "@/lib/query";
import { Reason } from "@/components/disabled-hint";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { parseSiteUrl } from "./site-copy";
import {
  EXTRACTION_FOLDER,
  extractionNotices,
  extractionPhaseLabel,
  extractionSummary,
  type ExtractionNotice,
} from "./site-extraction";

const messageOf = (err: unknown, fallback: string) => (err instanceof Error ? err.message : fallback);

/**
 * A extração do conteúdo de um site para o projeto: textos, imagens, páginas e
 * documentos, guardados na pasta `conteudo-do-site`, que o Claude lê como
 * qualquer material do cliente. Pede, acompanha e mostra o que veio.
 */
export function SiteExtractionDialog({
  project,
  draftUrl,
  onOpenChange,
  onFinished,
  onOpenFiles,
  onGenerate,
}: {
  project: Project | null;
  /** O endereço que veio do "Novo projeto": a extração já começa. */
  draftUrl: string | null;
  onOpenChange: (open: boolean) => void;
  /** A extração começou ou terminou: a lista de projetos muda de passo. */
  onFinished: () => Promise<unknown> | void;
  onOpenFiles: (project: Project) => void;
  onGenerate: (project: Project) => void;
}) {
  return (
    <Dialog open={Boolean(project)} onOpenChange={onOpenChange}>
      <DialogContent layout="sectioned" className="sm:max-w-2xl">
        {project && (
          <ExtractionPanel
            key={project.id}
            project={project}
            draftUrl={draftUrl}
            onClose={() => onOpenChange(false)}
            onFinished={onFinished}
            onOpenFiles={onOpenFiles}
            onGenerate={onGenerate}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function ExtractionPanel({
  project,
  draftUrl,
  onClose,
  onFinished,
  onOpenFiles,
  onGenerate,
}: {
  project: Project;
  draftUrl: string | null;
  onClose: () => void;
  onFinished: () => Promise<unknown> | void;
  onOpenFiles: (project: Project) => void;
  onGenerate: (project: Project) => void;
}) {
  const { can } = usePermissions();
  const queryClient = useQueryClient();
  const meta = projectIdentity(project);
  const [startError, setStartError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  /** A pessoa pediu para extrair de novo: mostra o formulário mesmo com um resultado na tela. */
  const [redoing, setRedoing] = useState(false);

  const query = useQuery({
    queryKey: queryKeys.siteExtraction(project.id),
    queryFn: () => fetchSiteExtraction(project.id),
    staleTime: 0,
    refetchInterval: (current) => (current.state.data?.extraction?.state === "running" ? 2000 : false),
  });
  const extraction = query.data?.extraction ?? null;
  const running = extraction?.state === "running";

  // Rodando → parada: a lista e os arquivos do projeto mudaram.
  const wasRunning = useRef(false);
  useEffect(() => {
    if (wasRunning.current && !running) {
      void onFinished();
      void queryClient.invalidateQueries({ queryKey: ["folder-files"] });
      void queryClient.invalidateQueries({ queryKey: queryKeys.claudeMaterial(project.id) });
    }
    wasRunning.current = running;
  }, [running, onFinished, project.id, queryClient]);

  const start = async (url: string) => {
    setStarting(true);
    setStartError(null);
    try {
      const result = await startSiteExtraction(project.id, { url });
      queryClient.setQueryData(queryKeys.siteExtraction(project.id), result);
      setRedoing(false);
      void onFinished();
    } catch (err) {
      setStartError(messageOf(err, "Não foi possível começar a extração."));
    } finally {
      setStarting(false);
    }
  };

  // O "Novo projeto" já disse o endereço: não pergunta de novo. O ref segura o
  // segundo disparo do StrictMode, que pediria uma segunda extração.
  const autoStarted = useRef(false);
  useEffect(() => {
    if (autoStarted.current || !draftUrl || !query.isSuccess || extraction) return;
    autoStarted.current = true;
    void start(draftUrl);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- dispara uma vez, quando o estado chega
  }, [draftUrl, query.isSuccess, extraction]);

  const cancel = async () => {
    try {
      await cancelSiteExtraction(project.id);
      toast.info("Cancelando a extração…", { description: "O projeto continua como estava antes dela." });
      void query.refetch();
    } catch (err) {
      toast.error("Não foi possível cancelar", { description: messageOf(err, "Tente de novo.") });
    }
  };

  const showForm = !running && (redoing || !extraction || extraction.state !== "done");
  const waitingAutoStart = Boolean(draftUrl && !autoStarted.current && !extraction);

  return (
    <>
      <DialogHeader>
        <DialogTitle className="flex items-center gap-2">
          <ScanText className="size-4" />
          Conteúdo de um site — {meta.label}
        </DialogTitle>
        <DialogDescription>
          Textos, imagens, páginas e documentos de um site no ar, guardados no projeto para o Claude criar um site novo
          com eles.
        </DialogDescription>
      </DialogHeader>

      <DialogBody className="space-y-5">
        {query.isPending ? (
          <Skeleton className="h-32 rounded-lg" />
        ) : query.error ? (
          <p className="text-sm text-destructive">{(query.error as Error).message}</p>
        ) : running ? (
          <ExtractionProgress extraction={extraction} />
        ) : showForm ? (
          <ExtractionForm
            extraction={extraction}
            initialUrl={draftUrl ?? extraction?.url ?? ""}
            starting={starting || waitingAutoStart}
            startError={startError}
            canStart={can("organizar")}
            onStart={start}
          />
        ) : (
          extraction && <ExtractionResult extraction={extraction} />
        )}
      </DialogBody>

      <DialogFooter>
        {running ? (
          <>
            <span className="text-xs text-muted-foreground sm:mr-auto">
              Pode fechar esta janela: a extração continua, e o resultado fica aqui no projeto.
            </span>
            <Button type="button" variant="outline" onClick={() => void cancel()}>
              Cancelar a extração
            </Button>
            <Button type="button" onClick={onClose}>
              Fechar
            </Button>
          </>
        ) : showForm ? (
          <Button type="button" variant="outline" onClick={() => (redoing ? setRedoing(false) : onClose())}>
            {redoing ? "Voltar ao resultado" : "Fechar"}
          </Button>
        ) : (
          <>
            <Button
              type="button"
              variant="outline"
              className="sm:mr-auto"
              onClick={() => setRedoing(true)}
              disabled={!can("organizar")}
            >
              <RotateCcw />
              Extrair de novo
            </Button>
            <Button type="button" variant="outline" onClick={() => onOpenFiles(project)}>
              <FolderOpen />
              Ver os arquivos
            </Button>
            <Button
              type="button"
              onClick={() => onGenerate(project)}
              disabled={!can("gerar")}
              title={can("gerar") ? undefined : noPermission.gerar}
            >
              Gerar com o Claude
            </Button>
          </>
        )}
      </DialogFooter>
    </>
  );
}

/* ------------------------------------------------------------------ *
 * O pedido
 * ------------------------------------------------------------------ */

function ExtractionForm({
  extraction,
  initialUrl,
  starting,
  startError,
  canStart,
  onStart,
}: {
  extraction: SiteExtraction | null;
  initialUrl: string;
  starting: boolean;
  startError: string | null;
  canStart: boolean;
  onStart: (url: string) => Promise<void>;
}) {
  const [url, setUrl] = useState(initialUrl);
  const trimmed = url.trim();
  const parsed = parseSiteUrl(trimmed);
  const urlInvalid = trimmed !== "" && !parsed;

  return (
    <form
      className="space-y-5"
      onSubmit={(event) => {
        event.preventDefault();
        if (parsed && !starting && canStart) void onStart(trimmed);
      }}
    >
      {extraction?.state === "failed" && extraction.error && (
        <Alert variant="destructive">
          <TriangleAlert />
          <AlertTitle>A extração não foi concluída</AlertTitle>
          <AlertDescription>{extraction.error}</AlertDescription>
        </Alert>
      )}
      {extraction?.state === "interrupted" && (
        <Alert variant="warning">
          <TriangleAlert />
          <AlertTitle>A extração foi interrompida</AlertTitle>
          <AlertDescription>O painel reiniciou no meio dela. Nada do projeto mudou: é só extrair de novo.</AlertDescription>
        </Alert>
      )}
      {extraction?.state === "canceled" && (
        <p className="text-sm text-muted-foreground">A última extração foi cancelada. Nada do projeto mudou.</p>
      )}
      {extraction?.state === "done" && (
        <p className="text-sm text-muted-foreground">
          A extração nova substitui a pasta “{EXTRACTION_FOLDER}” inteira. Os outros arquivos do projeto ficam como estão.
        </p>
      )}

      <div className="space-y-1.5">
        <Label htmlFor="extracao-endereco">Endereço do site</Label>
        <Input
          id="extracao-endereco"
          value={url}
          onChange={(event) => setUrl(event.target.value)}
          placeholder="https://cliente.com.br"
          inputMode="url"
          autoComplete="off"
          spellCheck={false}
          autoFocus
          aria-invalid={urlInvalid}
          disabled={starting}
        />
        <p className="text-xs text-muted-foreground">
          {urlInvalid
            ? "Esse endereço não é válido. Exemplo: https://cliente.com.br"
            : "O painel abre o site no Chrome, percorre as páginas pelo menu e pelo sitemap e guarda o que cada uma diz e mostra. Só lê: nenhum formulário é enviado."}
        </p>
      </div>

      <WhatComes />

      {startError && <p className="text-sm text-destructive">{startError}</p>}
      {!canStart && <Reason>{noPermission.organizar}</Reason>}

      <Button type="submit" disabled={!parsed || starting || !canStart}>
        {starting ? <Loader2 className="animate-spin" /> : <ScanText />}
        Extrair o conteúdo
      </Button>
    </form>
  );
}

/** O que vai para o projeto, em poucas linhas: é o que a pessoa precisa saber antes de pedir. */
function WhatComes() {
  const items = [
    ["Textos", "Cada página num arquivo, na ordem em que aparece, com títulos, listas, botões e formulários."],
    ["Imagens", "Na maior versão que o site oferece, com a logo identificada. Ícones de enfeite ficam de fora."],
    ["Estrutura", "O menu, o cabeçalho e o rodapé, os contatos e redes sociais, as cores e as fontes do site."],
    ["Documentos", "Os PDFs e planilhas que o site oferece para baixar."],
  ];
  return (
    <dl className="grid gap-x-4 gap-y-2 rounded-lg border bg-muted/30 p-3 text-sm sm:grid-cols-[auto_1fr]">
      {items.map(([title, text]) => (
        <div key={title} className="contents">
          <dt className="font-medium">{title}</dt>
          <dd className="text-muted-foreground">{text}</dd>
        </div>
      ))}
    </dl>
  );
}

/* ------------------------------------------------------------------ *
 * O andamento
 * ------------------------------------------------------------------ */

function ExtractionProgress({ extraction }: { extraction: SiteExtraction | null }) {
  const progress = extraction?.progress;
  return (
    <div className="space-y-3 rounded-lg border p-4" role="status">
      <p className="flex items-center gap-2 text-sm font-medium">
        <Loader2 className="size-4 animate-spin text-muted-foreground" />
        {extractionPhaseLabel(progress?.fase)}
      </p>
      {progress && (progress.paginas > 0 || progress.imagens > 0) && (
        <p className="text-sm tabular-nums text-muted-foreground">
          {pluralize(progress.paginas, "página lida", "páginas lidas")} ·{" "}
          {pluralize(progress.imagens, "imagem baixada", "imagens baixadas")}
        </p>
      )}
      {progress?.atual && <p className="truncate font-mono text-xs text-muted-foreground">{progress.atual}</p>}
      <p className="text-xs text-muted-foreground">
        Um site pequeno leva de 1 a 3 minutos; um site com muitas páginas, bem mais. O painel lê um site de cada vez.
      </p>
    </div>
  );
}

/* ------------------------------------------------------------------ *
 * O resultado
 * ------------------------------------------------------------------ */

function ExtractionResult({ extraction }: { extraction: SiteExtraction }) {
  const report = extraction.report;
  if (!report) return null;
  const notices = extractionNotices(extraction);
  const samples = extraction.samples ?? [];
  const contacts = report.contatos;
  const contactParts = [
    contacts.telefones && pluralize(contacts.telefones, "telefone"),
    contacts.whatsapp && "WhatsApp",
    contacts.emails && pluralize(contacts.emails, "e-mail"),
    contacts.redes && pluralize(contacts.redes, "rede social", "redes sociais"),
  ].filter(Boolean);

  return (
    <div className="space-y-5">
      <Alert variant="success">
        <CircleCheck />
        <AlertTitle>O conteúdo está no projeto: {extractionSummary(extraction)}</AlertTitle>
        <AlertDescription>
          Na pasta “{extraction.folder ?? EXTRACTION_FOLDER}”. O Claude lê tudo no briefing e na geração, junto com o
          resto do material do projeto.
        </AlertDescription>
      </Alert>

      <p className="text-sm text-muted-foreground">
        Origem:{" "}
        <a href={extraction.url} target="_blank" rel="noreferrer" className="underline underline-offset-2">
          {extraction.url}
        </a>
        {contactParts.length > 0 && <> · contatos achados: {contactParts.join(", ")}</>}
      </p>

      {(extraction.logo || samples.length > 0) && (
        <section aria-label="Algumas das imagens" className="space-y-2">
          <h3 className="text-sm font-medium">Algumas das imagens</h3>
          <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
            {extraction.logo && <Thumb src={extraction.logo.thumbnail} name={extraction.logo.name} logo />}
            {samples.slice(0, extraction.logo ? 11 : 12).map((sample) => (
              <Thumb key={sample.name} src={sample.thumbnail} name={sample.name} />
            ))}
          </div>
        </section>
      )}

      <section aria-label="Páginas extraídas" className="space-y-2">
        <h3 className="text-sm font-medium">{pluralize(report.paginas.length, "página")}</h3>
        <ul className="max-h-48 space-y-1 overflow-y-auto rounded-lg border p-2 text-sm">
          {report.paginas.map((page) => (
            <li key={page.arquivo} className="flex min-w-0 items-center gap-2">
              <FileText className="size-3.5 shrink-0 text-muted-foreground" />
              <span className="truncate">{page.titulo}</span>
              <span className="ml-auto shrink-0 truncate font-mono text-xs text-muted-foreground">
                {new URL(page.endereco).pathname}
              </span>
            </li>
          ))}
        </ul>
      </section>

      {notices.length > 0 && (
        <section className="space-y-2" aria-label="O que ficou de fora">
          {notices.map((notice) => (
            <NoticeRow key={notice.title} notice={notice} />
          ))}
        </section>
      )}
    </div>
  );
}

function Thumb({ src, name, logo = false }: { src: string; name: string; logo?: boolean }) {
  const [failed, setFailed] = useState(false);
  return (
    <figure className="min-w-0" title={name}>
      <div
        className={cn(
          "flex aspect-square items-center justify-center overflow-hidden rounded-md border bg-muted/40",
          logo && "bg-card p-2",
        )}
      >
        {failed ? (
          <span className="px-1 text-center text-[10px] break-all text-muted-foreground">{name}</span>
        ) : (
          <img
            src={src}
            alt=""
            loading="lazy"
            className={cn("size-full", logo ? "object-contain" : "object-cover")}
            onError={() => setFailed(true)}
          />
        )}
      </div>
      <figcaption className="mt-0.5 truncate text-[11px] text-muted-foreground">{logo ? "logo" : name}</figcaption>
    </figure>
  );
}

function NoticeRow({ notice }: { notice: ExtractionNotice }) {
  const items = notice.items ?? [];
  return (
    <div className="rounded-lg border p-3 text-sm">
      <p className="flex items-start gap-2 font-medium">
        <TriangleAlert className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
        {notice.title}
      </p>
      {notice.detail && <p className="mt-1 ml-6 text-xs text-muted-foreground">{notice.detail}</p>}
      {items.length > 0 && (
        <ul className="mt-1 ml-6 max-h-28 space-y-0.5 overflow-y-auto font-mono text-xs break-all text-muted-foreground">
          {items.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
      )}
    </div>
  );
}
