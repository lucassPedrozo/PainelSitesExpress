import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import type { ProjectFileForAdjustments } from "@/lib/api";
import {
  fetchProjectFilesForAdjustments,
  removeProjectFileForAdjustments,
  uploadProjectFileForAdjustments,
} from "@/lib/api";
import { pluralize } from "@/lib/format";
import { queryKeys } from "@/lib/query";
import type { UploadItem } from "@/features/project-files/upload";
import {
  ADJUST_ATTACHMENT_EXTENSIONS as EXTENSIONS,
  MAX_PROJECT_FILE_BYTES as MAX_BYTES,
  PROJECT_FILE_OFFICE_EXTENSIONS as OFFICE,
} from "@shared/claude-options.js";
import { errorMessage } from "./claude-text";

/**
 * Os arquivos do projeto: o que a pessoa encaminha ao painel — arquivos
 * soltos ou uma pasta inteira — para todos os ajustes seguintes levarem em
 * conta. Diferente do anexo de um pedido, ficam até alguém tirá-los.
 */

/** As extensões que o painel guarda, com os apelidos de cada uma. */
const ACCEPTED_EXTENSIONS = [...Object.values(EXTENSIONS).flat(), "jpeg", "htm", "markdown", ...OFFICE];

/** O `accept` do seletor de arquivos. */
export const PROJECT_FILES_ACCEPT = ACCEPTED_EXTENSIONS.map((ext) => `.${ext}`).join(",");

const extensionOf = (name: string) => name.match(/\.([a-z0-9]+)$/i)?.[1].toLowerCase() ?? "";

/** Arquivo que o sistema põe em toda pasta e que não é do cliente. */
const SYSTEM_FILE = /^(\.|thumbs\.db$|desktop\.ini$|__macosx$)/i;

/** O que vai e o que fica de fora de uma leva: pelo tipo, pelo tamanho e pelos arquivos do sistema. */
export function sortUpload(items: UploadItem[]) {
  const accepted: UploadItem[] = [];
  const otherTypes = new Set<string>();
  const tooBig: string[] = [];
  for (const item of items) {
    const parts = item.path.split("/");
    if (parts.some((part) => SYSTEM_FILE.test(part))) continue;
    const ext = extensionOf(item.file.name);
    if (!ACCEPTED_EXTENSIONS.includes(ext)) otherTypes.add(ext ? `.${ext}` : item.file.name);
    else if (item.file.size > MAX_BYTES) tooBig.push(item.path);
    else accepted.push(item);
  }
  return { accepted, otherTypes: [...otherTypes].sort(), tooBig };
}

/** Uma linha da lista: o que a pessoa enviou — um Word conta uma vez, com o texto e as imagens dele. */
export type ProjectFileRow = {
  original: string;
  name: string;
  size: number;
  converted: boolean;
  /** Partes guardadas: 1, ou o texto e as imagens de um documento. */
  parts: number;
  isNew: boolean;
  /** O primeiro arquivo guardado: o tipo que a linha mostra. */
  type: string;
};

export type ProjectFileGroup = { folder: string; rows: ProjectFileRow[]; size: number; newCount: number };

/** Os arquivos agrupados pela pasta com que vieram; a raiz (`""`) primeiro, as pastas em ordem. */
export function groupProjectFiles(files: ProjectFileForAdjustments[]): ProjectFileGroup[] {
  const rows = new Map<string, ProjectFileRow>();
  for (const file of files) {
    const row = rows.get(file.original);
    if (row) {
      row.size += file.size;
      row.parts += 1;
      row.isNew ||= file.isNew;
      continue;
    }
    rows.set(file.original, {
      original: file.original,
      name: file.original.split("/").pop() ?? file.original,
      size: file.size,
      converted: file.converted,
      parts: 1,
      isNew: file.isNew,
      type: file.type,
    });
  }
  const groups = new Map<string, ProjectFileGroup>();
  for (const row of rows.values()) {
    const folder = row.original.includes("/") ? row.original.slice(0, row.original.lastIndexOf("/")) : "";
    const group = groups.get(folder) ?? { folder, rows: [], size: 0, newCount: 0 };
    group.rows.push(row);
    group.size += row.size;
    if (row.isNew) group.newCount += 1;
    groups.set(folder, group);
  }
  const byName = (a: string, b: string) => a.localeCompare(b, "pt-BR", { numeric: true, sensitivity: "base" });
  return [...groups.values()]
    .map((group) => ({ ...group, rows: group.rows.sort((a, b) => byName(a.name, b.name)) }))
    .sort((a, b) => (a.folder === "" ? -1 : b.folder === "" ? 1 : byName(a.folder, b.folder)));
}

/** A frase da confirmação do ajuste sobre os arquivos do projeto, com o espaço na frente. Vazia sem arquivo. */
export function projectFilesSentence(files: ProjectFileForAdjustments[] | undefined) {
  if (!files?.length) return "";
  const rows = groupProjectFiles(files).flatMap((group) => group.rows);
  const fresh = rows.filter((row) => row.isNew).length;
  return ` Junto vai a lista dos arquivos do projeto (${pluralize(rows.length, "arquivo")}${fresh ? `, ${pluralize(fresh, "novo", "novos")}` : ""}).`;
}

/**
 * Os arquivos que vieram num arrastar e soltar, com as pastas abertas: o
 * caminho de cada um começa pela pasta solta (`Fotos novas/fachada.jpg`).
 */
export async function itemsFromDrop(data: DataTransfer): Promise<UploadItem[]> {
  const entries = [...data.items]
    .map((item) => (item.kind === "file" ? item.webkitGetAsEntry?.() : null))
    .filter((entry): entry is FileSystemEntry => Boolean(entry));
  // Sem a leitura de pastas, ficam os arquivos soltos.
  if (!entries.length) return [...data.files].map((file) => ({ path: file.name, file }));

  const items: UploadItem[] = [];
  const walk = async (entry: FileSystemEntry, prefix: string): Promise<void> => {
    const path = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isFile) {
      const file = await new Promise<File>((ok, fail) => (entry as FileSystemFileEntry).file(ok, fail));
      items.push({ path, file });
      return;
    }
    if (["node_modules", ".git"].includes(entry.name)) return;
    const reader = (entry as FileSystemDirectoryEntry).createReader();
    // A leitura vem em partes: lê até voltar vazia.
    for (;;) {
      const batch = await new Promise<FileSystemEntry[]>((ok, fail) => reader.readEntries(ok, fail));
      if (!batch.length) break;
      for (const child of batch) await walk(child, path);
    }
  };
  for (const entry of entries) await walk(entry, "");
  return items;
}

const CONCURRENCY = 3;

/** A lista dos arquivos do projeto, o envio de uma leva e a retirada. */
export function useProjectFiles(projectId: string) {
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: queryKeys.claudeProjectFiles(projectId),
    queryFn: () => fetchProjectFilesForAdjustments(projectId),
  });
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const refresh = () => queryClient.invalidateQueries({ queryKey: queryKeys.claudeProjectFiles(projectId) });

  /** Sobe a leva, três por vez. Um arquivo recusado não para os outros: no fim, o painel diz quais ficaram. */
  const upload = async (items: UploadItem[]) => {
    const { accepted, otherTypes, tooBig } = sortUpload(items);
    if (otherTypes.length) {
      toast.warning(`Ficaram de fora os arquivos ${otherTypes.slice(0, 6).join(", ")}${otherTypes.length > 6 ? " e outros" : ""}`, {
        description: "Vão imagens, PDF, textos, Word, Excel, PowerPoint, fontes, MP4, WebM e MP3. Zip: abra e envie a pasta.",
      });
    }
    if (tooBig.length) {
      toast.warning(`${pluralize(tooBig.length, "arquivo passa", "arquivos passam")} de ${MAX_BYTES / 1024 / 1024} MB e ficou de fora`, {
        description: tooBig.slice(0, 3).join(", "),
      });
    }
    if (!accepted.length) return;

    let cursor = 0;
    let done = 0;
    const failures: string[] = [];
    const worker = async () => {
      while (cursor < accepted.length) {
        const item = accepted[cursor++];
        try {
          await uploadProjectFileForAdjustments(projectId, item.path, item.file);
        } catch (err) {
          failures.push(`${item.path}: ${errorMessage(err)}`);
        }
        done += 1;
        setProgress({ done, total: accepted.length });
      }
    };
    setProgress({ done: 0, total: accepted.length });
    try {
      await Promise.all(Array.from({ length: Math.min(CONCURRENCY, accepted.length) }, worker));
    } finally {
      setProgress(null);
      await refresh();
    }
    const saved = accepted.length - failures.length;
    if (failures.length) {
      toast.error(
        saved
          ? `${pluralize(saved, "arquivo guardado", "arquivos guardados")}; ${pluralize(failures.length, "não entrou", "não entraram")}`
          : "Nenhum arquivo entrou no projeto",
        { description: failures.slice(0, 3).join("\n") },
      );
    } else {
      toast.success(`${pluralize(saved, "arquivo guardado", "arquivos guardados")} no projeto`, {
        description: "Os próximos ajustes já recebem.",
      });
    }
  };

  const remove = async (path: string) => {
    setRemoving(path);
    try {
      await removeProjectFileForAdjustments(projectId, path);
      await refresh();
    } catch (err) {
      toast.error("Não foi possível tirar do projeto", { description: errorMessage(err) });
    } finally {
      setRemoving(null);
    }
  };

  return { query, upload, remove, progress, removing };
}
