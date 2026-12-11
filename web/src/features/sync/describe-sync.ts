import type { SyncResult } from "@/lib/api";
import { pluralize } from "@/lib/format";

/** O que a sincronização trouxe, em uma frase; `null` quando nada mudou. */
export function describeSync(r: SyncResult): string | null {
  const partes = [
    r.projetosRecebidos && `${pluralize(r.projetosRecebidos, "projeto novo", "projetos novos")} do outro PC`,
    r.projetosEnviados && `${pluralize(r.projetosEnviados, "projeto enviado", "projetos enviados")}`,
    r.projetosExcluidos && `${pluralize(r.projetosExcluidos, "projeto excluído", "projetos excluídos")}`,
    r.arquivosRecebidos && `${pluralize(r.arquivosRecebidos, "arquivo recebido", "arquivos recebidos")}`,
    r.arquivosEnviados && `${pluralize(r.arquivosEnviados, "arquivo enviado", "arquivos enviados")}`,
    r.arquivosExcluidos && `${pluralize(r.arquivosExcluidos, "arquivo removido", "arquivos removidos")}`,
  ].filter(Boolean);
  return partes.length ? partes.join(", ") : null;
}
