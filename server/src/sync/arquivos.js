import { createHash, randomBytes } from "node:crypto";
import { createReadStream } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";

/**
 * Os arquivos dos projetos na sincronização: o que existe, o hash de cada um e
 * como o nome vai para o repositório.
 */

/** O GitHub recusa arquivo acima de 100 MiB; um pouco abaixo para ter folga. */
export const LIMITE_DE_ARQUIVO = 99 * 1024 * 1024;

/** Mais que isto num projeto não é material de site (o mesmo teto da varredura do painel). */
const MAX_ARQUIVOS = 20_000;

/**
 * O que o Git trataria como dele em vez de conteúdo: um `.gitignore` do
 * cliente faria o repositório de dados ignorar arquivos, e uma pasta `.git`
 * vira submódulo. Os nomes que começam assim vão com um `@` na frente.
 */
const NOME_DO_GIT = /^(\.git|@)/i;

/** O nome de uma parte do caminho, como fica no repositório. */
export const paraORepositorio = (parte) => (NOME_DO_GIT.test(parte) ? `@${parte}` : parte);

/** O caminho de volta: tira o `@` que `paraORepositorio` pôs. */
export const doRepositorio = (parte) => (parte.startsWith("@") ? parte.slice(1) : parte);

export const caminhoParaORepositorio = (caminho) => caminho.split("/").map(paraORepositorio).join("/");
export const caminhoDoRepositorio = (caminho) => caminho.split("/").map(doRepositorio).join("/");

/** O hash que o Git dá ao conteúdo (o do blob), lido aos poucos: um vídeo não passa pela memória. */
export function shaDoArquivo(absoluto, tamanho) {
  return new Promise((resolve, reject) => {
    const hash = createHash("sha1").update(`blob ${tamanho}\0`);
    createReadStream(absoluto)
      .on("data", (pedaco) => hash.update(pedaco))
      .on("error", reject)
      .on("end", () => resolve(hash.digest("hex")));
  });
}

/**
 * @typedef {{ size: number, mtimeMs: number, sha: string }} EntradaDoCache
 * @typedef {Map<string, { absoluto: string, size: number, mtimeMs: number, sha: string }>} Arquivos
 */

/**
 * Todos os arquivos de uma pasta, com o hash de cada um. O hash só é refeito
 * quando o tamanho ou a data de alteração mudou desde a última leitura.
 *
 * @param {string} raiz
 * @param {Record<string, EntradaDoCache>} cache chaveado por `chavePrefixo + caminho`; é atualizado aqui
 * @param {{ chavePrefixo: string, ignorar?: (relativo: string) => boolean, limite?: number }} opcoes
 * @returns {Promise<{ arquivos: Arquivos, grandes: Array<{ caminho: string, size: number }> }>}
 */
export async function varrerArquivos(raiz, cache, { chavePrefixo, ignorar, limite = LIMITE_DE_ARQUIVO }) {
  /** @type {Arquivos} */
  const arquivos = new Map();
  const grandes = [];

  const visitar = async (dir, prefixo) => {
    let entradas;
    try {
      entradas = await fs.readdir(dir, { withFileTypes: true });
    } catch (erro) {
      if (erro?.code === "ENOENT" || erro?.code === "ENOTDIR") return;
      throw erro;
    }
    for (const entrada of entradas) {
      const relativo = prefixo ? `${prefixo}/${entrada.name}` : entrada.name;
      const absoluto = path.join(dir, entrada.name);
      if (entrada.isDirectory()) {
        await visitar(absoluto, relativo);
      } else if (entrada.isFile()) {
        if (ignorar?.(relativo)) continue;
        if (arquivos.size >= MAX_ARQUIVOS) throw new Error(`Mais de ${MAX_ARQUIVOS} arquivos em ${raiz}.`);
        const info = await fs.stat(absoluto);
        if (info.size > limite) {
          grandes.push({ caminho: relativo, size: info.size });
          continue;
        }
        const chave = chavePrefixo + relativo;
        const guardado = cache[chave];
        let sha;
        if (guardado && guardado.size === info.size && guardado.mtimeMs === info.mtimeMs) sha = guardado.sha;
        else {
          sha = await shaDoArquivo(absoluto, info.size);
          cache[chave] = { size: info.size, mtimeMs: info.mtimeMs, sha };
        }
        arquivos.set(relativo, { absoluto, size: info.size, mtimeMs: info.mtimeMs, sha });
      }
    }
  };

  await visitar(raiz, "");
  return { arquivos, grandes };
}

/**
 * Copia um arquivo para o destino por um temporário (na `staging`, que fica na
 * mesma unidade): o destino nunca fica pela metade.
 */
export async function copiarSemRisco(origem, destino, renomear, staging) {
  await fs.mkdir(path.dirname(destino), { recursive: true });
  await fs.mkdir(staging, { recursive: true });
  const temporario = path.join(staging, `sync-${randomBytes(8).toString("hex")}`);
  try {
    await fs.copyFile(origem, temporario);
    await renomear(temporario, destino);
  } catch (erro) {
    await fs.rm(temporario, { force: true }).catch(() => undefined);
    throw erro;
  }
}
