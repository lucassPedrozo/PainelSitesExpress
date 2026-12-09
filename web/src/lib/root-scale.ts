/**
 * Quanto vale 1rem em relação aos 16px do navegador. O painel roda a 90%
 * (`html { font-size: 90% }` em index.css), e o que é medido em px no código
 * — a altura e as margens dos gráficos em SVG — multiplica por isto para
 * encolher junto com o resto. Sem documento (ou sem a fonte calculada), 1.
 */
export function rootScale(): number {
  if (typeof document === "undefined") return 1;
  const px = Number.parseFloat(getComputedStyle(document.documentElement).fontSize);
  return Number.isFinite(px) && px > 0 ? px / 16 : 1;
}
