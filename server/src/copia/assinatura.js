/**
 * A cópia fiel sem a assinatura Joinvix.
 *
 * Todo build de site passa pelo passo `ensure-joinvix-signature.sh`, que acrescenta
 * uma faixa com a logo a quem não a tem e fixa a altura da logo em quem tem. Numa
 * cópia isso quebraria o "igual ao original". O passo mora no workflow de cada
 * repositório: mudá-lo faria o painel regravar a área de aprovação de todos os
 * clientes. A saída é a própria regra dele, que já pula a página com as duas
 * palavras abaixo: a faixa, se o site citar `joinvix.com`; a altura, na página que
 * citar `joinvix-assinatura-tamanho`. Um comentário basta, e não muda nada na tela.
 *
 * O teste `assinatura.test.js` roda o script de verdade contra uma página marcada:
 * se um dia o passo mudar de regra, é lá que aparece.
 */
export const MARCA_SEM_ASSINATURA = "\n<!-- Copia fiel: sem a faixa joinvix.com e sem a regra joinvix-assinatura-tamanho -->\n";

const HTML = /\.html?$/i;

/**
 * Os arquivos do envio ao GitHub, com a marca nas páginas.
 *
 * No site com build, só o `index.html` da raiz é conhecido, e é ele que o Vite leva
 * ao resultado. Outro gerador pode descartar o comentário: aí a faixa aparece, e é
 * só ver na prévia.
 *
 * @template {{ path: string, size: number, read: () => Promise<Buffer> }} F
 * @param {F[]} arquivos
 * @param {"build" | "static"} tipo
 * @returns {F[]}
 */
export function semAssinatura(arquivos, tipo) {
  return arquivos.map((arquivo) => {
    const marcar = tipo === "static" ? HTML.test(arquivo.path) : arquivo.path === "index.html";
    if (!marcar) return arquivo;
    return {
      ...arquivo,
      size: arquivo.size + Buffer.byteLength(MARCA_SEM_ASSINATURA),
      read: async () => Buffer.concat([await arquivo.read(), Buffer.from(MARCA_SEM_ASSINATURA)]),
    };
  });
}
