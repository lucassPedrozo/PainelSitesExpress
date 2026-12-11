import { createHash } from "node:crypto";

/**
 * A regra de três pontas da sincronização entre PCs.
 *
 * Cada item (uma seção do projeto, um arquivo) tem três versões: a daqui, a do
 * repositório e a da última sincronização (a base). Cada versão é identificada
 * por um hash; `null` é "não existe". Excluir é só mudar para `null`, então a
 * mesma regra serve a criar, editar e excluir — sem lápide nem caso especial.
 */

/**
 * @typedef {"igual" | "enviar" | "receber" | "conflito"} Decisao
 *   `enviar`: só mudou aqui; `receber`: só mudou no repositório;
 *   `conflito`: mudou nos dois — vale o do repositório, e o daqui é guardado.
 */

/**
 * @param {string | null} aqui hash daqui
 * @param {string | null} remoto hash do repositório
 * @param {string | null} baseAqui o que daqui foi visto na última sincronização
 * @param {string | null} baseRemoto o que do repositório foi visto na última sincronização
 * @returns {Decisao}
 */
export function decidir(aqui, remoto, baseAqui, baseRemoto) {
  if (aqui === remoto) return "igual";
  const mudouAqui = aqui !== baseAqui;
  const mudouLa = remoto !== baseRemoto;
  if (mudouAqui && !mudouLa) return "enviar";
  if (!mudouAqui && mudouLa) return "receber";
  // Nada mudou desde a última vez: as duas formas já eram diferentes só na
  // escrita (o que se aplica aqui volta com outra forma), mas diziam o mesmo.
  if (!mudouAqui && !mudouLa) return "igual";
  return "conflito";
}

/** JSON com as chaves em ordem: o mesmo conteúdo dá sempre o mesmo texto. */
export function jsonEstavel(valor, espaco) {
  return JSON.stringify(
    valor,
    (_chave, v) => {
      if (v && typeof v === "object" && !Array.isArray(v)) {
        return Object.fromEntries(Object.keys(v).sort().map((k) => [k, v[k]]));
      }
      return v;
    },
    espaco,
  );
}

/** O hash de um valor; `null` e `undefined` são "não existe". */
export const hashDe = (valor) =>
  valor == null ? null : createHash("sha256").update(jsonEstavel(valor)).digest("hex");
