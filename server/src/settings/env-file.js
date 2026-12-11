/**
 * Escrita do arquivo `.env` (quem lê é o `dotenv`, em `config.js`). São funções
 * puras de texto: quem toca no disco são `settings/service.js` e
 * `deploy/settings.js`, e assim tudo aqui é testável sem efeito colateral.
 */

import { closeSync, fsyncSync, openSync, renameSync, unlinkSync, writeSync } from "node:fs";
import { randomBytes } from "node:crypto";
import path from "node:path";

/**
 * Valores simples ficam sem aspas para o arquivo continuar legível. Os demais
 * vão entre aspas que o `dotenv` lê *sem* interpretar barras: ele não desfaz
 * `\\` nem `\"` dentro de aspas duplas, então escapar corrompia a senha que
 * tivesse uma barra ou aspas. Escolhe-se a aspa que o valor não contém.
 */
export const formatValue = (value) => {
  if (/^[A-Za-z0-9_@./:+-]*$/.test(value)) return value;
  for (const aspa of ["'", "`", '"']) {
    if (!value.includes(aspa)) return `${aspa}${value}${aspa}`;
  }
  throw new Error("O valor mistura os três tipos de aspas e não cabe no .env.");
};

/** O valor tem como ser gravado no `.env`? (Só falha com os três tipos de aspas juntos.) */
export const isWritableValue = (value) => !(value.includes("'") && value.includes("`") && value.includes('"'));

/**
 * Grava o arquivo inteiro de uma vez: escreve num temporário ao lado, força o
 * disco e troca pelo original. Uma queda no meio (ou duas gravações juntas) não
 * deixa o `.env` pela metade — e com ele, todos os segredos perdidos.
 */
export const writeEnvFileSync = (file, content) => {
  const temporario = path.join(path.dirname(file), `.${path.basename(file)}.${randomBytes(6).toString("hex")}.tmp`);
  const fd = openSync(temporario, "wx", 0o600);
  try {
    writeSync(fd, content, null, "utf8");
    fsyncSync(fd);
  } catch (err) {
    closeSync(fd);
    try { unlinkSync(temporario); } catch { /* já se foi */ }
    throw err;
  }
  closeSync(fd);
  try {
    renameSync(temporario, file);
  } catch (err) {
    try { unlinkSync(temporario); } catch { /* já se foi */ }
    throw err;
  }
};

const matchesKey = (line, key) =>
  new RegExp(`^\\s*(export\\s+)?${key}\\s*=`, "i").test(
    line.replace(/^\uFEFF/, ""),
  );

/**
 * Atualiza chaves preservando comentários, ordem e as demais variáveis.
 * Chaves ausentes são acrescentadas no fim.
 */
export const upsertEnvFile = (content, updates) => {
  const lines = content.replace(/^\uFEFF/, "").split(/\r?\n/);
  const pending = new Map(Object.entries(updates));

  const rewritten = lines.map((line) => {
    for (const [key, value] of pending) {
      if (matchesKey(line, key)) {
        pending.delete(key);
        return `${key}=${formatValue(value)}`;
      }
    }
    return line;
  });

  while (rewritten.length > 0 && rewritten[rewritten.length - 1].trim() === "") {
    rewritten.pop();
  }

  if (pending.size > 0) {
    if (rewritten.length > 0) rewritten.push("");
    for (const [key, value] of pending) {
      rewritten.push(`${key}=${formatValue(value)}`);
    }
  }

  return `${rewritten.join("\n")}\n`;
};

/** Dica exibida na interface no lugar do segredo: `github_pat_…a1b2`. */
export const maskSecret = (value) => {
  const trimmed = value.trim();
  if (!trimmed) return "";
  if (trimmed.length <= 8) return "••••";

  const prefix = trimmed.startsWith("github_pat_")
    ? "github_pat_"
    : trimmed.slice(0, 4);
  return `${prefix}…${trimmed.slice(-4)}`;
};
