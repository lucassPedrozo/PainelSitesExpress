import { useRef, useState } from "react";
import { File, FileImage, FileText, FileType, Film, Folder, FolderUp, Loader2, Music, Upload, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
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
import { formatBytes, pluralize } from "@/lib/format";
import { cn } from "@/lib/utils";
import { itemsFromInput } from "@/features/project-files/upload";
import { ADJUST_ATTACHMENT_EXTENSIONS as EXTENSIONS, MAX_PROJECT_FILES } from "@shared/claude-options.js";
import { SectionDisclosure } from "./claude-shared";
import {
  groupProjectFiles,
  itemsFromDrop,
  PROJECT_FILES_ACCEPT,
  type ProjectFileRow,
  type useProjectFiles,
} from "./use-project-files";

type Props = {
  files: ReturnType<typeof useProjectFiles>;
  /** Sem a permissão de gerar: a lista aparece, mas não dá para enviar nem tirar. */
  disabled: boolean;
};

/** O ícone de uma linha, pelo tipo com que o arquivo ficou no painel. */
function RowIcon({ row }: { row: ProjectFileRow }) {
  let Icon = File;
  if (row.converted || EXTENSIONS.documento.includes(row.type)) Icon = FileText;
  else if (EXTENSIONS.imagem.includes(row.type)) Icon = FileImage;
  else if (EXTENSIONS.fonte.includes(row.type)) Icon = FileType;
  else if (row.type === "mp3") Icon = Music;
  else if (EXTENSIONS.midia.includes(row.type)) Icon = Film;
  return <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden />;
}

/**
 * Os arquivos do projeto, junto do pedido de ajuste: o que o cliente mandou
 * depois — uma pasta de fotos novas, um texto, a logo nova — e que vale para
 * todos os ajustes seguintes. Entra pelos botões ou arrastando arquivos e
 * pastas para cá.
 */
export function ProjectFilesForAdjustments({ files, disabled }: Props) {
  const filesInput = useRef<HTMLInputElement>(null);
  const folderInput = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const [confirmFolder, setConfirmFolder] = useState<{ folder: string; count: number } | null>(null);
  const { query, upload, remove, progress, removing } = files;

  const list = query.data?.files ?? [];
  const groups = groupProjectFiles(list);
  const sent = groups.reduce((sum, group) => sum + group.rows.length, 0);
  const newCount = groups.reduce((sum, group) => sum + group.newCount, 0);
  const busy = disabled || progress !== null;
  const full = list.length >= MAX_PROJECT_FILES;

  const meta = query.isPending
    ? "Carregando…"
    : sent
      ? `${pluralize(sent, "arquivo")} · ${formatBytes(query.data?.totalBytes)}${newCount ? ` · ${pluralize(newCount, "novo", "novos")} para o próximo ajuste` : ""}`
      : "Nenhum ainda. Encaminhe aqui o material que o cliente mandar depois.";

  const fromInput = (input: HTMLInputElement) => {
    const items = itemsFromInput(input.files ?? []);
    input.value = "";
    void upload(items);
  };

  return (
    <SectionDisclosure title="Arquivos do projeto" meta={meta}>
      <div className="space-y-3">
        <p className="text-xs text-muted-foreground">
          Fotos, logos, textos, PDFs ou uma pasta inteira do cliente. Ficam no painel e todo ajuste seguinte recebe a lista,
          com os que chegaram desde o último ajuste em destaque: o Claude abre os que o pedido citar e põe no site só os que
          ele pedir. Word, Excel e PowerPoint viram texto e imagens.
        </p>

        <div
          className={cn(
            "flex flex-wrap items-center gap-2 rounded-lg border border-dashed px-3 py-3 transition-colors",
            dragging && "border-primary bg-primary/5",
          )}
          onDragOver={(event) => {
            if (busy || !event.dataTransfer.types.includes("Files")) return;
            event.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(event) => {
            setDragging(false);
            if (busy) return;
            event.preventDefault();
            void itemsFromDrop(event.dataTransfer).then(upload);
          }}
        >
          <Button variant="outline" size="sm" disabled={busy || full} onClick={() => folderInput.current?.click()}>
            <FolderUp />
            Enviar pasta
          </Button>
          <Button variant="outline" size="sm" disabled={busy || full} onClick={() => filesInput.current?.click()}>
            <Upload />
            Enviar arquivos
          </Button>
          <span className="min-w-0 flex-1 basis-40 text-xs text-muted-foreground">
            {progress ? (
              <span className="inline-flex items-center gap-1.5">
                <Loader2 className="size-3.5 animate-spin" aria-hidden />
                Enviando {progress.done} de {progress.total}…
              </span>
            ) : full ? (
              `O projeto chegou a ${MAX_PROJECT_FILES} arquivos. Tire os que não servem mais para enviar outros.`
            ) : (
              "ou arraste arquivos e pastas para cá"
            )}
          </span>
          <input ref={filesInput} type="file" accept={PROJECT_FILES_ACCEPT} multiple hidden onChange={(event) => fromInput(event.target)} />
          <input
            ref={folderInput}
            type="file"
            multiple
            hidden
            // Atributo fora do padrão, mas é o que todo navegador usa para escolher pasta.
            {...({ webkitdirectory: "" } as Record<string, string>)}
            onChange={(event) => fromInput(event.target)}
          />
        </div>

        {query.isError && <p className="text-xs text-destructive">Não foi possível ler os arquivos do projeto.</p>}

        {groups.length > 0 && (
          <ul className="max-h-96 space-y-3 overflow-y-auto pr-1">
            {groups.map((group) => (
              <li key={group.folder || "."} className="space-y-1">
                {group.folder && (
                  <div className="flex items-center gap-2 text-xs">
                    <Folder className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                    <span className="min-w-0 truncate font-medium" title={group.folder}>
                      {group.folder}
                    </span>
                    <span className="hidden shrink-0 text-muted-foreground sm:inline">
                      {pluralize(group.rows.length, "arquivo")} · {formatBytes(group.size)}
                    </span>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="ml-auto h-6 px-2 text-xs text-muted-foreground"
                      disabled={busy || removing !== null}
                      onClick={() => setConfirmFolder({ folder: group.folder, count: group.rows.length })}
                    >
                      Tirar a pasta
                    </Button>
                  </div>
                )}
                <ul className={cn("space-y-0.5", group.folder && "border-l pl-3")}>
                  {group.rows.map((row) => (
                    <li key={row.original} className="flex items-center gap-2 rounded-md px-1.5 py-1 text-sm hover:bg-muted/40">
                      <RowIcon row={row} />
                      <span className="min-w-0 flex-1 truncate" title={row.original}>
                        {row.name}
                      </span>
                      {row.converted && (
                        <span className="shrink-0 text-xs text-muted-foreground">
                          {row.parts > 1 ? `texto e ${pluralize(row.parts - 1, "imagem", "imagens")}` : "como texto"}
                        </span>
                      )}
                      {row.isNew && <Badge variant="info">novo</Badge>}
                      <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{formatBytes(row.size)}</span>
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        disabled={busy || removing !== null}
                        aria-label={`Tirar ${row.name} do projeto`}
                        onClick={() => void remove(row.original)}
                      >
                        {removing === row.original ? <Loader2 className="animate-spin" /> : <X />}
                      </Button>
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>
        )}
      </div>

      <AlertDialog open={confirmFolder !== null} onOpenChange={(open) => !open && setConfirmFolder(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Tirar a pasta “{confirmFolder?.folder}” do projeto?</AlertDialogTitle>
            <AlertDialogDescription>
              {confirmFolder && pluralize(confirmFolder.count, "arquivo sai", "arquivos saem")} do painel e os próximos ajustes
              deixam de recebê-{confirmFolder?.count === 1 ? "lo" : "los"}. O que um ajuste já pôs no site continua lá.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (confirmFolder) void remove(confirmFolder.folder);
                setConfirmFolder(null);
              }}
            >
              Tirar a pasta
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </SectionDisclosure>
  );
}
