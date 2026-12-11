import { useCallback, useEffect, useRef } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Cloud, CloudAlert, LoaderCircle } from "lucide-react";
import { toast } from "sonner";
import { fetchSync, runSync } from "@/lib/api";
import { describeSync } from "@/features/sync/describe-sync";
import { Button } from "@/components/ui/button";
import { ApiError } from "@/lib/api/errors";
import { formatTime, pluralize } from "@/lib/format";
import { queryKeys } from "@/lib/query";
import { cn } from "@/lib/utils";

/**
 * O botão que sincroniza os projetos criados no painel com os dos outros PCs,
 * por um repositório privado do GitHub. Só aparece quando o `.env` liga a
 * função (`PANEL_SYNC_REPO`). O painel também sincroniza sozinho; o botão é
 * para quem acabou de criar algo e vai trocar de máquina.
 */
export function SyncButton({ className }: { className?: string }) {
  const queryClient = useQueryClient();
  const { data } = useQuery({
    queryKey: queryKeys.sync,
    queryFn: fetchSync,
    // O servidor sincroniza sozinho: o resultado muda sem ninguém pedir.
    refetchInterval: 30_000,
    retry: false,
  });

  const atualizarTelas = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: queryKeys.projects });
    void queryClient.invalidateQueries({ queryKey: queryKeys.tags });
  }, [queryClient]);

  // A sincronização automática pode trazer projetos: a lista se refaz quando chega um resultado novo com mudança.
  const visto = useRef<string | null | undefined>(undefined);
  const ultima = data?.ultima ?? null;
  const terminou = ultima?.terminadoEm ?? null;
  useEffect(() => {
    if (!data) return;
    const anterior = visto.current;
    visto.current = terminou;
    if (anterior !== undefined && terminou && terminou !== anterior && ultima && describeSync(ultima)) atualizarTelas();
  }, [data, terminou, ultima, atualizarTelas]);

  const sincronizar = useMutation({
    mutationFn: runSync,
    onSuccess: (resposta) => {
      queryClient.setQueryData(queryKeys.sync, resposta);
      atualizarTelas();
      const { resultado } = resposta;
      const resumo = describeSync(resultado);
      toast.success(resumo ? `Sincronizado: ${resumo}.` : "Tudo já estava sincronizado.");
      if (resultado.conflitos) {
        toast.warning(
          `${pluralize(resultado.conflitos, "item mudou", "itens mudaram")} nos dois PCs: valeu a versão do GitHub. A sua ficou guardada em server/data/sync/conflitos.`,
        );
      }
      if (resultado.ignorados.length) {
        toast.warning(`${pluralize(resultado.ignorados.length, "arquivo não foi sincronizado", "arquivos não foram sincronizados")} (grande demais ou nome inválido).`);
      }
    },
    onError: (erro) => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.sync });
      toast.error(erro instanceof ApiError ? erro.message : "Não foi possível sincronizar.");
    },
  });

  if (!data?.ligada) return null;

  const ocupado = sincronizar.isPending || data.rodando;
  const falhou = !ocupado && ultima?.ok === false;
  const titulo = ocupado
    ? "Sincronizando com o GitHub…"
    : falhou
      ? `A última sincronização falhou: ${ultima?.erro ?? "erro desconhecido"}`
      : ultima
        ? `Sincronizado às ${formatTime(ultima.terminadoEm)} com ${data.repo} · clique para sincronizar agora`
        : `Ainda não sincronizado com ${data.repo} · clique para sincronizar agora`;

  return (
    <Button
      variant="outline"
      size="icon"
      className={cn("shrink-0", falhou && "border-destructive/50 text-destructive", className)}
      disabled={ocupado}
      onClick={() => sincronizar.mutate()}
      aria-label="Sincronizar os projetos do painel com os outros PCs"
      title={titulo}
    >
      {ocupado ? <LoaderCircle className="animate-spin" /> : falhou ? <CloudAlert /> : <Cloud />}
    </Button>
  );
}
