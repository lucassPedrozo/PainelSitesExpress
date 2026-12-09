import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import type { ClaudeAdjustAttachments, ClaudeAttachment } from "@/lib/api";
import { removeClaudeAttachment, uploadClaudeAttachment } from "@/lib/api";
import { errorMessage } from "./claude-text";
import {
  ADJUST_ATTACHMENT_EXTENSIONS as EXTENSIONS,
  MAX_ADJUST_ATTACHMENT_BYTES as MAX_BYTES,
  MAX_ADJUST_ATTACHMENTS as MAX_ATTACHMENTS,
} from "@shared/claude-options.js";

/** As extensões que o painel aceita, com os apelidos de cada uma. */
const ACCEPTED_EXTENSIONS = [...Object.values(EXTENSIONS).flat(), "jpeg", "htm", "markdown"];

/** O `accept` do seletor de arquivos. */
export const ACCEPTED = ACCEPTED_EXTENSIONS.map((ext) => `.${ext}`).join(",");

const extensionOf = (name: string) => name.match(/\.([a-z0-9]+)$/i)?.[1].toLowerCase() ?? "";

export const isAccepted = (file: File) => ACCEPTED_EXTENSIONS.includes(extensionOf(file.name));

/** Imagem que o navegador mostra em miniatura. */
const isImage = (file: File) => EXTENSIONS.imagem.includes(extensionOf(file.name).replace("jpeg", "jpg"));

export type AdjustAttachment = {
  file: string;
  name: string;
  size: number;
  /** Miniatura feita do arquivo escolhido (o arquivo não volta do painel); nula fora das imagens. */
  preview: string | null;
  /** Marcado: o Claude põe o arquivo no site. Desmarcado: é só referência. */
  use: boolean;
};

/** O que vai junto do pedido de ajuste. */
export const attachmentsPayload = (
  draft: string | null,
  items: AdjustAttachment[],
): ClaudeAdjustAttachments | undefined =>
  draft && items.length
    ? { draft, items: items.map(({ file, name, use }) => ({ file, name, use })) }
    : undefined;

/** Onde os anexos de um pedido sobem: o ajuste do motor, ou o de um site de repositório. */
export type AttachmentApi = {
  upload: (projectId: string, file: File, draft?: string | null) => Promise<ClaudeAttachment>;
  remove: (projectId: string, draft: string, file: string) => Promise<unknown>;
};

const doMotor: AttachmentApi = { upload: uploadClaudeAttachment, remove: removeClaudeAttachment };

/**
 * Os arquivos de um pedido de ajuste. Cada um sobe ao painel assim que é
 * escolhido — ou colado no texto do pedido — e só segue para o Claude quando
 * o ajuste é pedido.
 */
export function useAdjustAttachments(projectId: string, api: AttachmentApi = doMotor) {
  const [draft, setDraft] = useState<string | null>(null);
  const [items, setItems] = useState<AdjustAttachment[]>([]);
  const [uploading, setUploading] = useState(false);
  // O rascunho nasce no primeiro arquivo; os seguintes da mesma leva o reusam.
  const draftRef = useRef<string | null>(null);
  const countRef = useRef(0);
  const previews = useRef(new Set<string>());

  useEffect(() => {
    const urls = previews.current;
    return () => urls.forEach((url) => URL.revokeObjectURL(url));
  }, []);

  const add = async (files: File[]) => {
    const accepted = files.filter(isAccepted);
    if (accepted.length < files.length) {
      toast.error("Tipo de arquivo que o Claude não usa", {
        description: "Vão imagens, PDF, texto (TXT, MD, CSV, JSON, HTML, CSS), fontes, MP4, WebM e MP3. Os outros ficaram de fora.",
      });
    }
    if (!accepted.length) return;
    setUploading(true);
    try {
      for (const file of accepted) {
        if (countRef.current >= MAX_ATTACHMENTS) {
          toast.error(`Um pedido leva até ${MAX_ATTACHMENTS} arquivos`);
          break;
        }
        if (file.size > MAX_BYTES) {
          toast.error(`${file.name} passa de ${MAX_BYTES / 1024 / 1024} MB`, {
            description: "Reduza o arquivo e anexe de novo.",
          });
          continue;
        }
        try {
          const saved = await api.upload(projectId, file, draftRef.current);
          draftRef.current = saved.draft;
          countRef.current += 1;
          const preview = isImage(file) ? URL.createObjectURL(file) : null;
          if (preview) previews.current.add(preview);
          setDraft(saved.draft);
          setItems((current) => [
            ...current,
            { file: saved.file, name: saved.name, size: saved.size, preview, use: false },
          ]);
        } catch (err) {
          toast.error(`${file.name} não foi anexado`, { description: errorMessage(err) });
        }
      }
    } finally {
      setUploading(false);
    }
  };

  const remove = (item: AdjustAttachment) => {
    setItems((current) => current.filter((other) => other.file !== item.file));
    countRef.current = Math.max(0, countRef.current - 1);
    if (item.preview) {
      URL.revokeObjectURL(item.preview);
      previews.current.delete(item.preview);
    }
    // O arquivo sai da tela na hora; se o painel não o apagar, ele só não é usado.
    if (draftRef.current) void api.remove(projectId, draftRef.current, item.file).catch(() => {});
  };

  const setUse = (item: AdjustAttachment, use: boolean) =>
    setItems((current) => current.map((other) => (other.file === item.file ? { ...other, use } : other)));

  /** Depois do pedido aceito: os arquivos já são dele, a tela começa outra leva. */
  const reset = () => {
    previews.current.forEach((url) => URL.revokeObjectURL(url));
    previews.current.clear();
    draftRef.current = null;
    countRef.current = 0;
    setDraft(null);
    setItems([]);
  };

  return { draft, items, uploading, add, remove, setUse, reset };
}
