import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CircleCheck, CopyPlus, FileArchive, FolderUp, Loader2, RotateCcw, TriangleAlert, Upload } from "lucide-react";
import { toast } from "sonner";
import {
  cancelSiteCopy,
  deleteProjectFile,
  fetchSiteCopy,
  startSiteCopy,
  type Project,
  type SiteCopy,
  type SiteCopyScreen,
} from "@/lib/api";
import { formatBytes, pluralize, projectIdentity } from "@/lib/format";
import { noPermission, usePermissions } from "@/lib/permissions";
import { queryKeys } from "@/lib/query";
import { itemsFromInput, uploadItems } from "@/features/project-files/upload";
import { Reason } from "@/components/disabled-hint";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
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
import {
  copyNotices,
  copyPhaseLabel,
  formatFidelity,
  hasComparison,
  parseSiteUrl,
  type CopyNotice,
  type SiteCopyDraft,
} from "./site-copy";

/** A pasta do projeto que recebe o site enviado, a mesma do envio ao GitHub. */
const SITE_FOLDER = "site";

const messageOf = (err: unknown, fallback: string) => (err instanceof Error ? err.message : fallback);

/**
 * A cópia fiel de um site: pede, acompanha e mostra o resultado com as telas do
 * original e da cópia lado a lado. Daí em diante o site é um projeto como os
 * outros, e o próximo passo é o "Enviar ao GitHub" de sempre.
 */
export function SiteCopyDialog({
  project,
  draft,
  onOpenChange,
  onFinished,
  onPushSite,
}: {
  project: Project | null;
  /** O que veio preenchido do "Novo projeto": com endereço, a cópia já começa. */
  draft: SiteCopyDraft | null;
  onOpenChange: (open: boolean) => void;
  /** A cópia começou ou terminou: a lista de projetos muda de passo. */
  onFinished: () => Promise<unknown> | void;
  onPushSite: (project: Project) => void;
}) {
  return (
    <Dialog open={Boolean(project)} onOpenChange={onOpenChange}>
      <DialogContent layout="sectioned" className="sm:max-w-3xl">
        {project && (
          <SiteCopyPanel
            key={project.id}
            project={project}
            draft={draft}
            onClose={() => onOpenChange(false)}
            onFinished={onFinished}
            onPushSite={onPushSite}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function SiteCopyPanel({
  project,
  draft,
  onClose,
  onFinished,
  onPushSite,
}: {
  project: Project;
  draft: SiteCopyDraft | null;
  onClose: () => void;
  onFinished: () => Promise<unknown> | void;
  onPushSite: (project: Project) => void;
}) {
  const { can } = usePermissions();
  const queryClient = useQueryClient();
  const meta = projectIdentity(project);
  const [startError, setStartError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  /** A pessoa pediu para copiar de novo: mostra o formulário mesmo com um resultado na tela. */
  const [redoing, setRedoing] = useState(false);

  const query = useQuery({
    queryKey: queryKeys.siteCopy(project.id),
    queryFn: () => fetchSiteCopy(project.id),
    staleTime: 0,
    refetchInterval: (current) => (current.state.data?.copy?.state === "running" ? 2000 : false),
  });
  const copy = query.data?.copy ?? null;
  const running = copy?.state === "running";

  // Rodando → parada: a lista precisa saber que agora há um site para enviar.
  const wasRunning = useRef(false);
  useEffect(() => {
    if (wasRunning.current && !running) {
      void onFinished();
      void queryClient.invalidateQueries({ queryKey: ["folder-files"] });
      void queryClient.invalidateQueries({ queryKey: queryKeys.siteSources(project.id) });
    }
    wasRunning.current = running;
  }, [running, onFinished, project.id, queryClient]);

  const start = async (input: Parameters<typeof startSiteCopy>[1]) => {
    setStarting(true);
    setStartError(null);
    try {
      const result = await startSiteCopy(project.id, input);
      queryClient.setQueryData(queryKeys.siteCopy(project.id), result);
      setRedoing(false);
      // A linha do projeto muda de passo já no começo; e a cópia por arquivos sem
      // comparação termina na própria resposta.
      void onFinished();
    } catch (err) {
      setStartError(messageOf(err, "Não foi possível começar a cópia."));
    } finally {
      setStarting(false);
    }
  };

  // O "Novo projeto" já disse o endereço: não pergunta de novo. O ref segura o
  // segundo disparo do StrictMode, que criaria uma segunda cópia.
  const autoStarted = useRef(false);
  useEffect(() => {
    if (autoStarted.current || !draft || draft.mode !== "url" || !query.isSuccess || copy) return;
    autoStarted.current = true;
    void start({ origin: "url", url: draft.url, signature: draft.signature });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- dispara uma vez, quando o estado chega
  }, [draft, query.isSuccess, copy]);

  const cancel = async () => {
    try {
      await cancelSiteCopy(project.id);
      toast.info("Cancelando a cópia…", { description: "O projeto continua como estava antes dela." });
      void query.refetch();
    } catch (err) {
      toast.error("Não foi possível cancelar", { description: messageOf(err, "Tente de novo.") });
    }
  };

  const showForm = !running && (redoing || !copy || copy.state !== "done");

  return (
    <>
      <DialogHeader>
        <DialogTitle className="flex items-center gap-2">
          <CopyPlus className="size-4" />
          Cópia fiel — {meta.label}
        </DialogTitle>
        <DialogDescription>
          O site igual ao original, sem passar por nenhuma IA. Depois é só publicar a prévia e o domínio, como qualquer
          site do painel.
        </DialogDescription>
      </DialogHeader>

      <DialogBody className="space-y-5">
        {query.isPending ? (
          <Skeleton className="h-32 rounded-lg" />
        ) : query.error ? (
          <p className="text-sm text-destructive">{(query.error as Error).message}</p>
        ) : running ? (
          <CopyProgress copy={copy} />
        ) : showForm ? (
          <CopyForm
            project={project}
            copy={copy}
            draft={draft}
            starting={starting || Boolean(draft?.mode === "url" && !autoStarted.current && !copy)}
            startError={startError}
            canStart={can("organizar")}
            onStart={start}
            onStartError={setStartError}
          />
        ) : (
          copy && <CopyResult copy={copy} />
        )}
      </DialogBody>

      <DialogFooter>
        {running ? (
          <>
            <span className="text-xs text-muted-foreground sm:mr-auto">
              Pode fechar esta janela: a cópia continua, e o resultado fica aqui no projeto.
            </span>
            <Button type="button" variant="outline" onClick={() => void cancel()}>
              Cancelar a cópia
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
            <Button type="button" variant="outline" className="sm:mr-auto" onClick={() => setRedoing(true)} disabled={!can("organizar")}>
              <RotateCcw />
              Copiar de novo
            </Button>
            <Button type="button" variant="outline" onClick={onClose}>
              Fechar
            </Button>
            <Button type="button" onClick={() => onPushSite(project)}>
              <Upload />
              Enviar ao GitHub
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

function CopyForm({
  project,
  copy,
  draft,
  starting,
  startError,
  canStart,
  onStart,
  onStartError,
}: {
  project: Project;
  copy: SiteCopy | null;
  draft: SiteCopyDraft | null;
  starting: boolean;
  startError: string | null;
  canStart: boolean;
  onStart: (input: Parameters<typeof startSiteCopy>[1]) => Promise<void>;
  onStartError: (message: string | null) => void;
}) {
  const [mode, setMode] = useState<"url" | "files">(draft?.mode ?? copy?.origin ?? "url");
  const [url, setUrl] = useState(draft?.url ?? copy?.url ?? "");
  const [signature, setSignature] = useState(draft?.signature ?? copy?.signature ?? false);
  const [upload, setUpload] = useState<{ done: number; total: number } | null>(null);
  const folderInput = useRef<HTMLInputElement>(null);
  const zipInput = useRef<HTMLInputElement>(null);

  const trimmed = url.trim();
  const parsed = parseSiteUrl(trimmed);
  const urlInvalid = trimmed !== "" && !parsed;
  const busy = starting || Boolean(upload);

  const receive = async (files: FileList | null, kind: "folder" | "zip") => {
    if (!files?.length) return;
    onStartError(null);
    try {
      let sourcePath: string = SITE_FOLDER;
      if (kind === "zip") {
        const zip = files[0];
        sourcePath = zip.name;
        await uploadItems(project.id, "", [{ path: zip.name, file: zip }], (done, total) => setUpload({ done, total }));
      } else {
        const items = itemsFromInput(files, { dropTopFolder: true });
        if (!items.length) throw new Error("A pasta escolhida não tem arquivos para enviar.");
        // A versão nova substitui a anterior: um arquivo apagado não pode continuar indo.
        await deleteProjectFile(project.id, SITE_FOLDER);
        await uploadItems(project.id, SITE_FOLDER, items, (done, total) => setUpload({ done, total }));
      }
      setUpload(null);
      await onStart({ origin: "files", sourcePath, url: parsed ? parsed.href : undefined, signature });
    } catch (err) {
      onStartError(messageOf(err, "Não foi possível enviar os arquivos."));
    } finally {
      setUpload(null);
    }
  };

  return (
    <form
      className="space-y-5"
      onSubmit={(event) => {
        event.preventDefault();
        if (mode === "url" && parsed && !busy && canStart) void onStart({ origin: "url", url: trimmed, signature });
      }}
    >
      {copy?.state === "failed" && copy.error && (
        <Alert variant="destructive">
          <TriangleAlert />
          <AlertTitle>A cópia não foi concluída</AlertTitle>
          <AlertDescription>{copy.error}</AlertDescription>
        </Alert>
      )}
      {copy?.state === "interrupted" && (
        <Alert variant="warning">
          <TriangleAlert />
          <AlertTitle>A cópia foi interrompida</AlertTitle>
          <AlertDescription>O painel reiniciou no meio dela. Nada do projeto mudou: é só copiar de novo.</AlertDescription>
        </Alert>
      )}
      {copy?.state === "canceled" && (
        <p className="text-sm text-muted-foreground">A última cópia foi cancelada. Nada do projeto mudou.</p>
      )}

      <fieldset>
        <legend className="mb-2 text-sm font-medium">De onde vem o site</legend>
        <SourceChoice mode={mode} onChange={setMode} disabled={busy} />
      </fieldset>

      <div className="space-y-1.5">
        <Label htmlFor="copia-endereco">{mode === "url" ? "Endereço do site" : "Endereço do original (opcional)"}</Label>
        <Input
          id="copia-endereco"
          value={url}
          onChange={(event) => setUrl(event.target.value)}
          placeholder="https://cliente.com.br"
          inputMode="url"
          autoComplete="off"
          spellCheck={false}
          aria-invalid={urlInvalid}
          disabled={busy}
        />
        <p className="text-xs text-muted-foreground">
          {urlInvalid
            ? "Esse endereço não é válido. Exemplo: https://cliente.com.br"
            : mode === "url"
              ? "O painel abre o site no Chrome, percorre as páginas e compara o resultado com o original. Só lê: nenhum formulário é enviado."
              : "Com o endereço, o painel compara o que você enviar com o site no ar e mostra as diferenças."}
        </p>
      </div>

      {mode === "files" && (
        <div className="space-y-2">
          <p className="text-sm font-medium">Arquivos do site</p>
          <p className="text-xs text-muted-foreground">
            A pasta ou o .zip com o <code>index.html</code> ou o <code>package.json</code> na raiz. A pasta substitui a
            pasta “site” deste projeto.
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" variant="outline" size="sm" disabled={busy || !canStart} onClick={() => folderInput.current?.click()}>
              <FolderUp />
              Enviar a pasta do site
            </Button>
            <Button type="button" variant="outline" size="sm" disabled={busy || !canStart} onClick={() => zipInput.current?.click()}>
              <FileArchive />
              Enviar um .zip
            </Button>
            {upload && (
              <span className="flex items-center gap-1.5 text-xs text-muted-foreground" role="status">
                <Loader2 className="size-3 animate-spin" />
                Guardando {upload.done} de {pluralize(upload.total, "arquivo")}…
              </span>
            )}
          </div>
          <input
            ref={folderInput}
            type="file"
            multiple
            hidden
            // Atributo fora do padrão, mas é o que todo navegador usa para escolher pasta.
            {...({ webkitdirectory: "" } as Record<string, string>)}
            onChange={(event) => {
              const { files } = event.target;
              void receive(files, "folder").finally(() => {
                event.target.value = "";
              });
            }}
          />
          <input
            ref={zipInput}
            type="file"
            accept=".zip,application/zip"
            hidden
            onChange={(event) => {
              const { files } = event.target;
              void receive(files, "zip").finally(() => {
                event.target.value = "";
              });
            }}
          />
        </div>
      )}

      <SignatureOption checked={signature} onChange={setSignature} id="copia-assinatura" disabled={busy} />

      {startError && <p className="text-sm text-destructive">{startError}</p>}
      {!canStart && <Reason>{noPermission.organizar}</Reason>}

      {mode === "url" && (
        <Button type="submit" disabled={!parsed || busy || !canStart}>
          {starting ? <Loader2 className="animate-spin" /> : <CopyPlus />}
          Copiar o site
        </Button>
      )}
    </form>
  );
}

/** Pelo endereço ou pelos arquivos. Também usada no "Novo projeto". */
export function SourceChoice({
  mode,
  onChange,
  disabled,
}: {
  mode: "url" | "files";
  onChange: (mode: "url" | "files") => void;
  disabled?: boolean;
}) {
  const options = [
    { value: "url" as const, title: "Pelo endereço", hint: "Basta a URL. Copia o que o visitante vê." },
    { value: "files" as const, title: "Pelos arquivos", hint: "Uma pasta ou .zip com o site completo." },
  ];
  return (
    <div className="grid gap-2 sm:grid-cols-2">
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={mode === option.value}
          disabled={disabled}
          onClick={() => onChange(option.value)}
          className={cn(
            "rounded-lg border p-3 text-left transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/60",
            mode === option.value ? "border-primary/40 bg-primary/5 ring-1 ring-primary/30" : "hover:bg-accent",
          )}
        >
          <span className="block text-sm font-medium">{option.title}</span>
          <span className="mt-0.5 block text-xs leading-snug text-muted-foreground">{option.hint}</span>
        </button>
      ))}
    </div>
  );
}

/** Também usada no "Novo projeto". */
export function SignatureOption({
  id,
  checked,
  onChange,
  disabled,
}: {
  id: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <div className="flex items-start gap-2">
      <Checkbox
        id={id}
        className="mt-0.5"
        checked={checked}
        disabled={disabled}
        onCheckedChange={(value) => onChange(value === true)}
      />
      <Label htmlFor={id} className="flex-col items-start gap-0.5">
        <span className="text-sm font-normal">Acrescentar a assinatura Joinvix</span>
        <span className="text-xs leading-snug font-normal text-muted-foreground">
          Desligada, o site sai igual ao original. Ligada, o build põe a faixa com a logo no fim das páginas que não a têm.
        </span>
      </Label>
    </div>
  );
}

/* ------------------------------------------------------------------ *
 * O andamento
 * ------------------------------------------------------------------ */

function CopyProgress({ copy }: { copy: SiteCopy | null }) {
  const progress = copy?.progress;
  return (
    <div className="space-y-3 rounded-lg border p-4" role="status">
      <p className="flex items-center gap-2 text-sm font-medium">
        <Loader2 className="size-4 animate-spin text-muted-foreground" />
        {copyPhaseLabel(progress?.fase)}
      </p>
      {progress && progress.arquivos > 0 && (
        <p className="text-sm tabular-nums text-muted-foreground">
          {pluralize(progress.paginas, "página")} · {pluralize(progress.arquivos, "arquivo")} · {formatBytes(progress.bytes)}
        </p>
      )}
      {progress?.atual && <p className="truncate font-mono text-xs text-muted-foreground">{progress.atual}</p>}
      <p className="text-xs text-muted-foreground">
        Um site de uma página leva de 2 a 4 minutos; um site grande, bem mais. O painel copia um site de cada vez.
      </p>
    </div>
  );
}

/* ------------------------------------------------------------------ *
 * O resultado
 * ------------------------------------------------------------------ */

function CopyResult({ copy }: { copy: SiteCopy }) {
  const report = copy.report;
  const capture = report?.capture;
  const comparison = report?.comparison;
  const notices = copyNotices(copy);
  const measured = hasComparison(comparison) ? comparison : null;
  const [selected, setSelected] = useState(0);
  const [showDifference, setShowDifference] = useState(false);

  if (!report || !capture) return null;
  const screen: SiteCopyScreen | null = measured?.telas[selected] ?? measured?.telas[0] ?? null;

  return (
    <div className="space-y-5">
      {measured ? (
        measured.identica ? (
          <Alert variant="success">
            <CircleCheck />
            <AlertTitle>Na tela, a cópia saiu igual ao original: {formatFidelity(measured.fidelidade)}</AlertTitle>
            <AlertDescription>
              Comparada pixel a pixel no computador e no celular, sem nenhum pedido ao site antigo.
            </AlertDescription>
          </Alert>
        ) : (
          <Alert variant="warning">
            <TriangleAlert />
            <AlertTitle>A cópia tem diferenças: {formatFidelity(measured.fidelidade)} na pior tela</AlertTitle>
            <AlertDescription>Confira as telas abaixo e os avisos antes de mandar ao cliente.</AlertDescription>
          </Alert>
        )
      ) : (
        <Alert variant="info">
          <CircleCheck />
          <AlertTitle>O site está no projeto</AlertTitle>
          <AlertDescription>
            {comparison && "erro" in comparison
              ? comparison.erro
              : report.comparacaoIndisponivel === "build"
                ? "Sem comparação: este site tem build, e só existe de fato depois de construído no GitHub. Confira na prévia."
                : "Sem comparação: nenhum endereço do original foi informado. Confira na prévia."}
          </AlertDescription>
        </Alert>
      )}

      <p className="text-sm text-muted-foreground">
        {capture.paginasCopiadas !== undefined && `${pluralize(capture.paginasCopiadas, "página")} · `}
        {pluralize(capture.arquivos, "arquivo")} · {formatBytes(capture.bytes)}
        {copy.url && (
          <>
            {" · original: "}
            <a href={copy.url} target="_blank" rel="noreferrer" className="underline underline-offset-2">
              {copy.url}
            </a>
          </>
        )}
        {copy.signature && " · com a assinatura Joinvix"}
      </p>

      {notices.length > 0 && (
        <section className="space-y-2" aria-label="Pontos de atenção">
          {notices.map((notice, index) => (
            <NoticeRow key={notice.title} notice={notice} strong={index === 0 && Boolean(capture.formularios?.length)} />
          ))}
        </section>
      )}

      {measured && screen && (
        <section className="space-y-3" aria-label="Telas comparadas">
          <div className="flex flex-wrap gap-1.5">
            {measured.telas.map((item, index) => (
              <button
                key={item.nome}
                type="button"
                aria-pressed={index === selected}
                onClick={() => setSelected(index)}
                className={cn(
                  "rounded-md border px-2 py-1 text-xs tabular-nums transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/60",
                  index === selected ? "border-primary/40 bg-primary/5 ring-1 ring-primary/30" : "hover:bg-accent",
                )}
              >
                {item.pagina} · {item.dispositivo} · <b className="font-medium">{formatFidelity(item.igual)}</b>
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2">
            <Checkbox
              id="copia-ver-diferenca"
              checked={showDifference}
              onCheckedChange={(value) => setShowDifference(value === true)}
            />
            <Label htmlFor="copia-ver-diferenca" className="text-sm font-normal">
              Marcar as diferenças em vermelho
            </Label>
          </div>

          {/* As duas rolam juntas: a mesma altura de caixa e o mesmo comprimento de imagem. */}
          <div className="max-h-[28rem] overflow-y-auto rounded-lg border">
            <div className="grid grid-cols-2 gap-px bg-border">
              <figure className="bg-card">
                <figcaption className="sticky top-0 bg-card px-2 py-1 text-xs font-medium">Original</figcaption>
                <img src={screen.imagens.original} alt={`Original: ${screen.pagina}, ${screen.dispositivo}`} className="block w-full" />
              </figure>
              <figure className="bg-card">
                <figcaption className="sticky top-0 bg-card px-2 py-1 text-xs font-medium">
                  {showDifference ? "Diferenças" : "Cópia"}
                </figcaption>
                <img
                  src={showDifference ? screen.imagens.diferenca : screen.imagens.copia}
                  alt={`${showDifference ? "Diferenças" : "Cópia"}: ${screen.pagina}, ${screen.dispositivo}`}
                  className="block w-full"
                />
              </figure>
            </div>
          </div>
          {screen.alturaOriginal !== screen.alturaCopia && (
            <p className="text-xs text-warning">
              A página tem {screen.alturaOriginal} px de altura no original e {screen.alturaCopia} px na cópia.
            </p>
          )}
          {screen.variavel > 0.001 && (
            <p className="text-xs text-muted-foreground">
              {formatFidelity(screen.variavel)} desta tela muda sozinha no próprio original (carrossel, vídeo) e ficou fora
              da conta.
            </p>
          )}
        </section>
      )}
    </div>
  );
}

function NoticeRow({ notice, strong }: { notice: CopyNotice; strong: boolean }) {
  const items = notice.items ?? [];
  return (
    <div className={cn("rounded-lg border p-3 text-sm", strong && "border-warning/30 bg-warning-soft")}>
      <p className="flex items-start gap-2 font-medium">
        <TriangleAlert className={cn("mt-0.5 size-4 shrink-0", strong ? "text-warning" : "text-muted-foreground")} />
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
