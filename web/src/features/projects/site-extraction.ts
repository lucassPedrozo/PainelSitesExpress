import type { SiteExtraction } from "@/lib/api";
import { pluralize } from "@/lib/format";

/** A pasta do projeto onde o conteúdo extraído fica (a mesma do servidor). */
export const EXTRACTION_FOLDER = "conteudo-do-site";

export const extractionPhaseLabel = (fase: string | undefined) =>
  fase === "paginas"
    ? "Lendo as páginas do site"
    : fase === "imagens"
      ? "Baixando as imagens"
      : fase === "documentos"
        ? "Baixando os documentos"
        : fase === "montar"
          ? "Organizando os textos e as imagens"
          : "Preparando o navegador";

export type ExtractionNotice = { title: string; detail?: string; items?: string[] };

const LIMITE: Record<string, string> = {
  paginas: "páginas",
  imagens: "imagens",
  documentos: "documentos",
  tamanho: "tamanho total",
};

/** O que ficou de fora da extração, do que mais pesa para o que menos pesa. */
export function extractionNotices(extraction: SiteExtraction): ExtractionNotice[] {
  const report = extraction.report;
  if (!report) return [];
  const notices: ExtractionNotice[] = [];
  if (report.limitada.length) {
    notices.push({
      title: "A extração parou no limite do painel",
      detail:
        report.limitada.includes("paginas") && report.paginasDeFora
          ? `O site passa do limite de ${report.limitada.map((item) => LIMITE[item] ?? item).join(", ")}: ${pluralize(report.paginasDeFora, "página ficou", "páginas ficaram")} de fora, as últimas do menu e do sitemap.`
          : `O site passa do limite de ${report.limitada.map((item) => LIMITE[item] ?? item).join(", ")}: ficaram as maiores e as primeiras.`,
    });
  }
  if (report.naoAbriram.length) {
    notices.push({
      title: "Páginas que não abriram",
      items: report.naoAbriram.map((item) => `${item.endereco}${item.status ? ` (HTTP ${item.status})` : ""}`),
    });
  }
  if (report.imagensNaoBaixadas.length) {
    notices.push({
      title: pluralize(report.imagensNaoBaixadas.length, "imagem não pôde ser baixada", "imagens não puderam ser baixadas"),
      detail: "Costumam estar quebradas também no site original.",
      items: report.imagensNaoBaixadas,
    });
  }
  if (report.documentosNaoBaixados.length) {
    notices.push({ title: "Documentos que não puderam ser baixados", items: report.documentosNaoBaixados });
  }
  return notices;
}

/** O resumo de uma linha: "12 páginas · 84 imagens · 2 documentos". */
export function extractionSummary(extraction: SiteExtraction): string {
  const report = extraction.report;
  if (!report) return "";
  return [
    pluralize(report.paginas.length, "página"),
    pluralize(report.imagens, "imagem", "imagens"),
    ...(report.documentos ? [pluralize(report.documentos, "documento")] : []),
  ].join(" · ");
}
