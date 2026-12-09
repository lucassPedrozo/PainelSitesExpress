import type { SiteCopy, SiteCopyCapture, SiteCopyComparison } from "@/lib/api";
import { pluralize } from "@/lib/format";

/** O que a pessoa escolheu no "Novo projeto", para a tela da cópia continuar dali. */
export type SiteCopyDraft = {
  mode: "url" | "files";
  url: string;
  signature: boolean;
};

/** O texto de um endereço digitado, em forma de URL; `null` se não for um. */
export function parseSiteUrl(text: string): URL | null {
  const trimmed = text.trim();
  if (!trimmed) return null;
  try {
    const url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    return url.hostname.includes(".") ? url : null;
  } catch {
    return null;
  }
}

/** O nome que um projeto de cópia recebe quando ninguém digitou: o domínio. */
export const projectNameFromUrl = (text: string) => parseSiteUrl(text)?.hostname.replace(/^www\./i, "") ?? "";

/**
 * A fidelidade em texto, arredondada para baixo: 99,9996% é mostrado como 99,99%.
 * "100%" só aparece quando é exatamente 100%.
 */
export const formatFidelity = (value: number) =>
  `${(Math.floor(value * 10000) / 100).toLocaleString("pt-BR", { maximumFractionDigits: 2 })}%`;

export const copyPhaseLabel = (fase: string | undefined) =>
  fase === "paginas"
    ? "Abrindo as páginas do site"
    : fase === "completar"
      ? "Baixando fontes, imagens e o que mais as páginas usam"
      : fase === "montar"
        ? "Montando os arquivos da cópia"
        : fase === "comparar"
          ? "Comparando a cópia com o original, tela a tela"
          : "Preparando o navegador";

export const hasComparison = (value: SiteCopyComparison | { erro: string } | null | undefined): value is SiteCopyComparison =>
  Boolean(value && "telas" in value);

export type CopyNotice = { title: string; detail?: string; items?: string[] };

const FORM_KIND: Record<string, string> = {
  envio: "envia dados",
  busca: "busca no site",
  login: "pede login",
};

/**
 * O que a cópia não leva, ou não conseguiu medir, do mais grave para o menos.
 * Cada item é algo que a pessoa precisa saber antes de mandar o site ao cliente.
 */
export function copyNotices(copy: SiteCopy): CopyNotice[] {
  const report = copy.report;
  if (!report) return [];
  const capture: SiteCopyCapture = report.capture;
  const comparison = report.comparison;
  const notices: CopyNotice[] = [];

  const forms = capture.formularios ?? [];
  if (forms.length) {
    notices.push({
      title:
        forms.length === 1
          ? "1 formulário aparece igual, mas não vai funcionar"
          : `${forms.length} formulários aparecem iguais, mas não vão funcionar`,
      detail:
        forms.length === 1
          ? "Ele enviava para o servidor do site antigo, e a cópia é feita de páginas prontas: o que for preenchido não chega a ninguém. Defina para onde deve enviar antes de publicar."
          : "Eles enviavam para o servidor do site antigo, e a cópia é feita de páginas prontas: o que for preenchido não chega a ninguém. Defina para onde devem enviar antes de publicar.",
      items: forms.map((form) => `${form.pagina}${form.nome ? ` · ${form.nome}` : ""} (${FORM_KIND[form.tipo] ?? form.tipo})`),
    });
  }
  if (hasComparison(comparison)) {
    if (comparison.dependencias.length) {
      notices.push({
        title: "A cópia ainda pede arquivos ao site original",
        detail: "Na comparação eles foram barrados. Quando o site antigo sair do ar, o que depende deles para de funcionar.",
        items: comparison.dependencias,
      });
    }
    if (comparison.faltando.length) {
      notices.push({ title: "A cópia pediu arquivos que não existem nela", items: comparison.faltando });
    }
    if (comparison.errosNovos.length) {
      notices.push({ title: "Scripts deram erro na cópia, e não no original", items: comparison.errosNovos });
    }
    if (comparison.previa && !comparison.previa.ok) {
      notices.push({
        title: "A prévia pode não abrir igual",
        detail:
          "O link de aprovação fica numa subpasta, e nela este site não saiu como na raiz. No domínio definitivo a medida acima continua valendo.",
      });
    }
    if (comparison.paginasNoTotal > comparison.paginasComparadas) {
      notices.push({
        title: `${pluralize(comparison.paginasComparadas, "página")} de ${comparison.paginasNoTotal} comparadas`,
        detail: "Todas foram copiadas; as demais não têm medida de fidelidade.",
      });
    }
  }
  if (capture.limitada?.length) {
    const motivo = capture.limitada
      .map((item) => (item === "paginas" ? "páginas" : item === "arquivos" ? "arquivos" : "tamanho total"))
      .join(", ");
    notices.push({ title: "A cópia parou no limite do painel", detail: `O site passa do limite de ${motivo}: ficou faltando uma parte.` });
  }
  if (capture.naoAbriram?.length) {
    notices.push({
      title: "Páginas que não abriram",
      items: capture.naoAbriram.map((item) => `${item.endereco}${item.status ? ` (HTTP ${item.status})` : ""}`),
    });
  }
  if (capture.grandesDemais?.length) {
    notices.push({ title: "Arquivos grandes demais ficaram de fora (mais de 50 MB)", items: capture.grandesDemais });
  }
  if (capture.naoBaixados?.length) {
    notices.push({
      title: "Arquivos citados pelo site que não puderam ser baixados",
      detail: "Costumam estar quebrados também no original.",
      items: capture.naoBaixados,
    });
  }
  if (capture.linksParaOOriginal?.length) {
    notices.push({ title: "Links que continuam levando ao site original", items: capture.linksParaOOriginal });
  }
  if (capture.scriptsDeFora?.length) {
    notices.push({
      title: "Serviços de terceiros mantidos",
      detail: "Continuam carregando da origem deles, como no site original.",
      items: capture.scriptsDeFora,
    });
  }
  for (const aviso of capture.avisos ?? []) notices.push({ title: aviso });
  return notices;
}
