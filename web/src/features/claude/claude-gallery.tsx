import { useMemo, useState, type KeyboardEvent, type ReactNode } from "react";
import { Camera, ChevronLeft, ChevronRight, Images, Monitor, Smartphone, Tablet } from "lucide-react";
import type { ClaudeSite, Project } from "@/lib/api";
import { claudeImageUrl } from "@/lib/api";
import { pluralize } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Segmented } from "@/components/segmented";
import { EmptyNotice } from "@/components/page-header";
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
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ClaudeScreenImage } from "./claude-screen-image";
import { defaultWidth, INICIO, organizeScreens, screenAspect, type ScreenDevice } from "./claude-screens";

/** O que a galeria mostra: um dispositivo do motor, ou as imagens com outro nome. */
type Vista = ScreenDevice | "outras";

const ICONES: Record<Vista, typeof Monitor> = { computador: Monitor, tablet: Tablet, celular: Smartphone, outras: Images };

/** Como cada imagem foi montada, para quem olha saber o que está vendo. */
const COMO_LER: Record<ScreenDevice, string> = {
  computador: "Cada imagem junta duas telas seguidas da página, uma embaixo da outra.",
  tablet: "Cada imagem junta duas telas seguidas da página, lado a lado.",
  celular: "Cada imagem junta três telas seguidas da página, lado a lado.",
};

/** Colunas da grade: as imagens do computador são altas, as do tablet e do celular, largas. */
const GRADE: Record<Vista, string> = {
  computador: "grid-cols-2 @xl:grid-cols-3 @3xl:grid-cols-4",
  tablet: "grid-cols-1 @2xl:grid-cols-2",
  celular: "grid-cols-1 @xl:grid-cols-2 @4xl:grid-cols-3",
  outras: "grid-cols-2 @2xl:grid-cols-4",
};

/** Acima disto, as páginas vão para uma lista em vez de botões lado a lado. */
const PAGINAS_EM_BOTOES = 4;

/**
 * As telas do site, organizadas como o motor as fotografou: o dispositivo
 * (computador, tablet, celular — só os que foram fotografados), a resolução
 * quando há mais de uma, a página em site de várias páginas, e as imagens da
 * página na ordem, do topo ao rodapé. Cada miniatura tem a proporção da
 * imagem, sem corte; um clique a abre em tamanho real, e as setas passam
 * para a seguinte da mesma página.
 *
 * Imagens com outro nome (de uma versão antiga do motor) ficam em "Outras".
 */
export function ClaudeGallery({
  project,
  arquivos,
  versoes,
  versao,
  actions,
}: {
  project: Project;
  /** O que se faz com as telas (validar, fotografar de novo): fica no cabeçalho, ao lado dos filtros. */
  actions?: ReactNode;
  arquivos: ClaudeSite["telas"];
  /** A versão de cada imagem (quando o arquivo mudou): o endereço muda com ela. */
  versoes?: ClaudeSite["telasVersoes"];
  /** A da última captura pedida aqui, para quando o motor não manda as versões. */
  versao: number;
}) {
  const arvore = useMemo(() => organizeScreens(arquivos), [arquivos]);
  const [escolha, setEscolha] = useState<{ vista?: Vista; largura?: number; pagina?: string }>({});
  const [aberta, setAberta] = useState<number | null>(null);
  const url = (arquivo: string) => claudeImageUrl(project.id, "telas", arquivo, versoes?.[arquivo] ?? (versao || undefined));

  // O que está escolhido, ou, quando sumiu (outra captura), o de sempre.
  const vistas: Vista[] = [...arvore.devices.map((device) => device.id), ...(arvore.others.length ? (["outras"] as const) : [])];
  const vista = vistas.includes(escolha.vista as Vista) ? (escolha.vista as Vista) : vistas[0];
  const dispositivo = arvore.devices.find((device) => device.id === vista) ?? null;
  const largura = dispositivo
    ? (dispositivo.widths.find((item) => item.width === escolha.largura) ?? defaultWidth(dispositivo))
    : null;
  const pagina = largura
    ? (largura.pages.find((item) => item.id === escolha.pagina) ??
      largura.pages.find((item) => item.id === INICIO) ??
      largura.pages[0])
    : null;
  const imagens = pagina ? pagina.files.map((tela) => tela.file) : arvore.others;
  const proporcao = dispositivo && largura ? screenAspect(dispositivo.id, largura.width) : 4 / 3;

  const rotuloDaVista = (item: Vista) => (item === "outras" ? "Outras" : arvore.devices.find((device) => device.id === item)!.label);
  const onde = [pagina && arvore.multiPage ? pagina.label : null, dispositivo?.label ?? "Outras", largura?.label]
    .filter(Boolean)
    .join(" · ");

  const passar = (delta: number) =>
    setAberta((atual) => (atual === null ? atual : Math.min(Math.max(atual + delta, 0), imagens.length - 1)));
  const teclado = (event: KeyboardEvent) => {
    if (event.key === "ArrowLeft") passar(-1);
    else if (event.key === "ArrowRight") passar(1);
    else return;
    event.preventDefault();
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <h4 className="text-sm font-semibold">
          Telas
          {arquivos.length > 0 && <span className="ml-1.5 text-xs font-normal text-muted-foreground">{arquivos.length}</span>}
        </h4>
        {(vistas.length > 0 || actions) && (
          <div className="ml-auto flex flex-wrap items-center gap-2">
            {actions}
            {vistas.length > 1 && (
              <Segmented
                label="Dispositivo"
                value={vista}
                onChange={(item) => setEscolha((atual) => ({ ...atual, vista: item, largura: undefined }))}
                options={vistas.map((item) => {
                  const Icone = ICONES[item];
                  // Estreito, fica o ícone com a contagem; o nome continua para o leitor de tela e no título.
                  return {
                    value: item,
                    label: (
                      <>
                        <span className="hidden @lg:inline">{rotuloDaVista(item)}</span>
                        <span className="sr-only @lg:hidden">{rotuloDaVista(item)}</span>
                      </>
                    ),
                    title: rotuloDaVista(item),
                    icon: <Icone />,
                    count: item === "outras" ? arvore.others.length : arvore.devices.find((device) => device.id === item)!.count,
                  };
                })}
              />
            )}
            {dispositivo && dispositivo.widths.length > 1 && (
              <Segmented
                label="Resolução"
                value={String(largura!.width)}
                onChange={(item) => setEscolha((atual) => ({ ...atual, largura: Number(item) }))}
                options={dispositivo.widths.map((item) => ({ value: String(item.width), label: item.label }))}
              />
            )}
          </div>
        )}
      </div>

      {arquivos.length === 0 ? (
        <EmptyNotice icon={<Camera />} title="Nenhuma tela fotografada ainda." className="rounded-lg border py-6" />
      ) : (
        <>
          {largura && pagina && (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
              {arvore.multiPage &&
                largura.pages.length > 1 &&
                (largura.pages.length <= PAGINAS_EM_BOTOES ? (
                  <Segmented
                    label="Página"
                    value={pagina.id}
                    onChange={(item) => setEscolha((atual) => ({ ...atual, pagina: item }))}
                    options={largura.pages.map((item) => ({ value: item.id, label: item.label, count: item.files.length }))}
                  />
                ) : (
                  <Select value={pagina.id} onValueChange={(item) => setEscolha((atual) => ({ ...atual, pagina: item }))}>
                    <SelectTrigger className="w-56" aria-label="Página">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {largura.pages.map((item) => (
                        <SelectItem key={item.id} value={item.id}>
                          {item.label} · {pluralize(item.files.length, "imagem", "imagens")}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                ))}
              <p className="min-w-0 flex-1 basis-60 text-xs text-muted-foreground">
                {arvore.multiPage && largura.pages.length === 1 && `Nesta resolução, só ${pagina.id === INICIO ? "o Início foi fotografado" : `a página ${pagina.label} foi fotografada`}. `}
                {largura.label} de largura. {COMO_LER[dispositivo!.id]}
              </p>
            </div>
          )}

          <ul className={cn("grid items-start gap-3", GRADE[vista])} aria-label={`Telas: ${onde}`}>
            {imagens.map((arquivo, indice) => (
              <li key={arquivo}>
                <button
                  type="button"
                  onClick={() => setAberta(indice)}
                  className="group block w-full overflow-hidden rounded-lg border bg-card text-left outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
                  aria-label={`Abrir a imagem ${indice + 1} de ${imagens.length} (${onde}) em tamanho real`}
                >
                  <ClaudeScreenImage
                    src={url(arquivo)}
                    alt=""
                    loading="lazy"
                    style={{ aspectRatio: proporcao }}
                    className="w-full bg-muted/40 object-contain object-left-top transition group-hover:opacity-90"
                  />
                  <span className="block truncate border-t px-2 py-1 text-2xs text-muted-foreground tabular-nums">
                    {pagina ? `${indice + 1} de ${imagens.length} · ` : ""}
                    {arquivo.replace(/\.png$/i, "")}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}

      <Dialog open={aberta !== null} onOpenChange={(open) => !open && setAberta(null)}>
        <DialogContent layout="sectioned" className="h-dialog-tall sm:max-w-7xl" onKeyDown={teclado}>
          {aberta !== null && imagens[aberta] && (
            <>
              <DialogHeader>
                <DialogTitle>{onde}</DialogTitle>
                <DialogDescription>
                  Imagem {aberta + 1} de {imagens.length}
                  {dispositivo && ` · ${COMO_LER[dispositivo.id]}`}
                </DialogDescription>
              </DialogHeader>
              <DialogBody className="bg-muted/30 p-4">
                <ClaudeScreenImage
                  src={url(imagens[aberta])}
                  alt={`Tela do site: ${onde}, imagem ${aberta + 1} de ${imagens.length}`}
                  className="mx-auto h-auto max-w-full rounded-md border shadow-sm"
                />
              </DialogBody>
              {imagens.length > 1 && (
                <DialogFooter className="sm:justify-between">
                  <Button variant="outline" size="sm" disabled={aberta === 0} onClick={() => passar(-1)}>
                    <ChevronLeft />
                    Anterior
                  </Button>
                  <Button variant="outline" size="sm" disabled={aberta === imagens.length - 1} onClick={() => passar(1)}>
                    Próxima
                    <ChevronRight />
                  </Button>
                </DialogFooter>
              )}
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
