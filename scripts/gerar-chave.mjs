#!/usr/bin/env node
/**
 * Gera uma chave de administrador forte para o painel (PANEL_ACCESS_TOKEN).
 *
 *   npm run chave              só mostra a chave, para colar onde quiser
 *   npm run chave -- --gravar  grava no .env (preservando o resto) e mostra
 *
 * São 32 bytes aleatórios do sistema (43 caracteres), mais que o mínimo de 24
 * exigido quando o painel é alcançável de fora da rede local. Trocar a chave
 * encerra as sessões abertas com a antiga — a de quem trocou inclusive.
 */
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { upsertEnvFile, writeEnvFileSync } from "../server/src/settings/env-file.js";

const RAIZ = resolve(import.meta.dirname, "..");
const chave = randomBytes(32).toString("base64url");

if (process.argv.includes("--gravar")) {
  const arquivo = join(RAIZ, ".env");
  const atual = existsSync(arquivo) ? readFileSync(arquivo, "utf8") : "";
  writeEnvFileSync(arquivo, upsertEnvFile(atual, { PANEL_ACCESS_TOKEN: chave }));
  console.log("PANEL_ACCESS_TOKEN gravada no .env. Reinicie o painel se ele estiver aberto.");
  console.log("Guarde a chave agora: o painel só pede por ela na entrada e não a mostra de novo.\n");
}

console.log(chave);
