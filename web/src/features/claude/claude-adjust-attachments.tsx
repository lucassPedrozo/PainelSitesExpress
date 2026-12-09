import { useRef } from "react";
import { File, FileText, FileType, Film, Loader2, Music, Paperclip, X } from "lucide-react";
import { formatBytes } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  ADJUST_ATTACHMENT_EXTENSIONS as EXTENSIONS,
  MAX_ADJUST_ATTACHMENTS as MAX_ATTACHMENTS,
} from "@shared/claude-options.js";
import { ACCEPTED, type AdjustAttachment, type useAdjustAttachments } from "./use-adjust-attachments";

type Props = {
  attachments: ReturnType<typeof useAdjustAttachments>;
  disabled: boolean;
};

/** O ícone de um anexo sem miniatura, pela extensão com que ficou no painel. */
function KindIcon({ item }: { item: AdjustAttachment }) {
  const ext = item.file.split(".").pop() ?? "";
  let Icon = File;
  if (EXTENSIONS.fonte.includes(ext)) Icon = FileType;
  else if (ext === "mp3") Icon = Music;
  else if (EXTENSIONS.midia.includes(ext)) Icon = Film;
  else if (EXTENSIONS.documento.includes(ext)) Icon = FileText;
  return (
    <span className="grid size-12 shrink-0 place-items-center rounded border bg-background text-muted-foreground">
      <Icon className="size-5" aria-hidden />
    </span>
  );
}

/** O botão de anexar e a lista dos arquivos do pedido. */
export function AdjustAttachments({ attachments, disabled }: Props) {
  const input = useRef<HTMLInputElement>(null);
  const { items, uploading } = attachments;
  const full = items.length >= MAX_ATTACHMENTS;

  return (
    <div className="space-y-2">
      {items.length > 0 && (
        <ul className="max-h-96 space-y-1.5 overflow-y-auto">
          {items.map((item) => (
            <li key={item.file} className="flex items-center gap-3 rounded-md border bg-muted/30 p-2">
              {item.preview ? (
                <img
                  src={item.preview}
                  alt=""
                  className="size-12 shrink-0 rounded border bg-background object-cover"
                />
              ) : (
                <KindIcon item={item} />
              )}
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm" title={item.name}>
                  {item.name}
                </p>
                <label className="mt-0.5 flex w-fit items-center gap-1.5 text-xs text-muted-foreground">
                  <Checkbox
                    checked={item.use}
                    disabled={disabled}
                    onCheckedChange={(checked) => attachments.setUse(item, checked === true)}
                  />
                  Usar no site
                  <span aria-hidden>·</span>
                  <span>{formatBytes(item.size)}</span>
                </label>
              </div>
              <Button
                variant="ghost"
                size="icon-sm"
                disabled={disabled}
                aria-label={`Tirar ${item.name}`}
                onClick={() => attachments.remove(item)}
              >
                <X />
              </Button>
            </li>
          ))}
        </ul>
      )}
      <input
        ref={input}
        type="file"
        accept={ACCEPTED}
        multiple
        hidden
        onChange={(event) => {
          const files = [...(event.target.files ?? [])];
          event.target.value = "";
          void attachments.add(files);
        }}
      />
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <Button
          variant="outline"
          size="sm"
          disabled={disabled || uploading || full}
          onClick={() => input.current?.click()}
        >
          {uploading ? <Loader2 className="animate-spin" /> : <Paperclip />}
          Anexar arquivos
        </Button>
        <p className="text-xs text-muted-foreground">
          {items.length > 0
            ? `${items.length} de ${MAX_ATTACHMENTS}. Sem marcar, o arquivo é só referência: o Claude olha, mas não o põe no site.`
            : "Capturas, fotos, PDF, textos, fontes ou vídeos. Imagens também dá para colar no texto do pedido."}
        </p>
      </div>
    </div>
  );
}
