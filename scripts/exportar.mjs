#!/usr/bin/env node
/**
 * Empacota o painel para instalar em outro computador da empresa.
 *
 *   npm run exportar                     só o código do painel
 *   npm run exportar -- --motor          + o pacote do motor Claude (joinvixable/)
 *   npm run exportar -- --dados          + o estado do painel (projetos, etapas, tags, chaves)
 *   npm run exportar -- --env            + um .env para o operador, num arquivo à parte
 *   npm run exportar -- --saida <pasta>  onde gravar (padrão: exportacao/)
 *
 * O que entra no .zip é o que o Git considera código — arquivos versionados e
 * novos que não estão no .gitignore — *na versão desta pasta*, inclusive o que
 * ainda não foi commitado. Nunca entram: `.env`, a chave do Google, `server/data/`
 * (exceto o que `--dados` escolhe), logs, `node_modules/`, o histórico do Git e
 * o `Painel Sites Express.exe` (compilado para esta pasta; o operador recompila
 * com `launcher/build.ps1`).
 *
 * `--env` NÃO coloca o .env no .zip: grava `exportacao/env-do-operador.txt`, que
 * contém segredos de verdade. É o que o operador vai usar como `.env`, com a rede
 * fechada (só a própria máquina) e uma chave de administrador nova; o resto vem
 * do .env desta máquina, e o relatório lista os nomes (nunca os valores).
 */
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { createZip } from "../server/src/archive/zip-writer.js";
import { upsertEnvFile } from "../server/src/settings/env-file.js";

const RAIZ = path.resolve(import.meta.dirname, "..");
const args = process.argv.slice(2);
const tem = (flag) => args.includes(flag);
const valorDe = (flag) => {
  const i = args.indexOf(flag);
  return i >= 0 ? args[i + 1] : undefined;
};

const saida = path.resolve(RAIZ, valorDe("--saida") ?? "exportacao");
const data = new Date().toISOString().slice(0, 10);

/** O que nunca vai, qualquer que seja a opção (rede de segurança sobre o .gitignore). */
const PROIBIDO = [
  /(^|\/)\.env($|\.(?!example$))/i,
  /(^|\/)g-suite-.*\.json$/i,
  /service-account.*\.json$/i,
  /\.(pem|key|pfx|p12)$/i,
  /(^|\/)node_modules\//,
  /(^|\/)\.git\//,
  /\.log$/i,
  /\.exe$/i,
  /(^|\/)\.claude\/(settings\.local|launch)\.json$/i,
  /^exportacao\//,
  /^server\/\.impeccable\//,
  /^server\/data\//,
];

const git = (cwd, ...argumentos) => {
  const r = spawnSync("git", argumentos, { cwd, encoding: "utf8", maxBuffer: 256 * 1024 * 1024, windowsHide: true });
  if (r.status !== 0) throw new Error(`git ${argumentos.join(" ")} falhou: ${r.stderr || r.error}`);
  return r.stdout.split("\0").filter(Boolean);
};

/** Os arquivos de uma pasta que o Git versiona ou versionaria (respeitando o .gitignore). */
const arquivosDoGit = (cwd) => [
  ...new Set([
    ...git(cwd, "ls-files", "-z", "--cached"),
    ...git(cwd, "ls-files", "-z", "--others", "--exclude-standard"),
  ]),
];

/** Sem Git (o pacote do motor pode ter sido copiado sem o `.git`): percorre a pasta. */
const arquivosDaPasta = (cwd, relativo = "") =>
  readdirSync(path.join(cwd, relativo), { withFileTypes: true }).flatMap((item) => {
    const caminho = relativo ? `${relativo}/${item.name}` : item.name;
    if (["node_modules", ".git", "dist"].includes(item.name)) return [];
    return item.isDirectory() ? arquivosDaPasta(cwd, caminho) : item.isFile() ? [caminho] : [];
  });

const entradas = [];
const excluidos = [];
const adicionar = (base, relativos, prefixo = "") => {
  for (const relativo of relativos) {
    const noZip = prefixo + relativo.replaceAll("\\", "/");
    if (PROIBIDO.some((regra) => regra.test(noZip))) {
      excluidos.push(noZip);
      continue;
    }
    const absoluto = path.join(base, relativo);
    if (!existsSync(absoluto) || !statSync(absoluto).isFile()) continue; // apagado e ainda não commitado
    entradas.push({ path: noZip, bytes: readFileSync(absoluto) });
  }
};

/* ---------------------------------------------------------------- o código */

adicionar(RAIZ, arquivosDoGit(RAIZ));

/* ---------------------------------------------------------------- o motor */

if (tem("--motor")) {
  const motor = path.join(RAIZ, "joinvixable");
  if (!existsSync(path.join(motor, "package.json"))) {
    console.error("--motor: não há joinvixable/ nesta pasta.");
    process.exit(1);
  }
  const versionado = existsSync(path.join(motor, ".git"));
  adicionar(motor, versionado ? arquivosDoGit(motor) : arquivosDaPasta(motor), "joinvixable/");
}

/* ---------------------------------------------------------------- o estado */

const dadosIncluidos = [];
if (tem("--dados")) {
  const pasta = path.join(RAIZ, "server", "data");
  // O essencial: etapas, tags, responsáveis, execuções e as chaves de acesso (em
  // hash). Ficam de fora as sessões abertas e o login do Lovable (são desta
  // máquina e desta pessoa), as cópias diárias e as pastas do motor, que somam
  // gigabytes — quem precisar delas as copia à mão.
  for (const nome of ["painel.json"]) {
    const arquivo = path.join(pasta, nome);
    if (existsSync(arquivo)) {
      entradas.push({ path: `server/data/${nome}`, bytes: readFileSync(arquivo) });
      dadosIncluidos.push(nome);
    }
  }
  const projetos = path.join(pasta, "projetos");
  if (existsSync(projetos)) {
    for (const relativo of arquivosDaPasta(projetos)) {
      if (relativo.startsWith(".envios/")) continue;
      entradas.push({ path: `server/data/projetos/${relativo}`, bytes: readFileSync(path.join(projetos, relativo)) });
    }
    dadosIncluidos.push("projetos/");
  }
}

/* ---------------------------------------------------------------- o zip */

mkdirSync(saida, { recursive: true });
const arquivoZip = path.join(saida, `painel-sites-express-${data}.zip`);
writeFileSync(arquivoZip, createZip(entradas));
const mb = (bytes) => `${(bytes / 1024 / 1024).toFixed(1)} MB`;

/* ---------------------------------------------------------------- o .env do operador */

let envDoOperador = null;
if (tem("--env")) {
  const origem = path.join(RAIZ, ".env");
  if (!existsSync(origem)) {
    console.error("--env: não há .env nesta pasta para servir de base.");
    process.exit(1);
  }
  const texto = readFileSync(origem, "utf8");
  const nomes = [...texto.matchAll(/^\s*([A-Z][A-Z0-9_]*)\s*=\s*(\S.*)$/gm)].map((m) => m[1]);
  const novaChave = randomBytes(32).toString("base64url");
  // Fechado: só a máquina do operador, sem exposição nenhuma, e uma chave só dele.
  const ajustado = upsertEnvFile(texto, {
    SERVER_HOST: "127.0.0.1",
    PANEL_ALLOW_EXTERNAL: "0",
    PANEL_ALLOWED_IPS: "",
    PANEL_TRUST_PROXY: "",
    LAN_ALLOWED_HOSTS: "",
    PANEL_ACCESS_TOKEN: novaChave,
  });
  envDoOperador = path.join(saida, "env-do-operador.txt");
  writeFileSync(envDoOperador, ajustado, { encoding: "utf8", mode: 0o600 });
  console.log(`\n.env do operador gravado em ${envDoOperador}`);
  console.log("  Contém segredos: envie por um canal seguro e apague depois. Ele vira o `.env` na pasta do painel.");
  console.log(`  Segredos/valores definidos: ${[...new Set(nomes)].filter((n) => !/^(PORT|CACHE_TTL_MS|SERVER_HOST)$/.test(n)).join(", ")}`);
  console.log("  Chave do administrador DELE (nova): é a que ele usa para entrar no painel dele.");
}

/* ---------------------------------------------------------------- relatório */

const tamanho = entradas.reduce((soma, { bytes }) => soma + bytes.length, 0);
console.log(`\nPacote: ${arquivoZip}`);
console.log(`  ${entradas.length} arquivos, ${mb(tamanho)} (sem compressão).`);
console.log(`  Código do painel${tem("--motor") ? " + motor Claude" : ""}${dadosIncluidos.length ? ` + dados (${dadosIncluidos.join(", ")})` : ""}.`);
if (excluidos.length) console.log(`  Barrados pela lista de proibidos: ${excluidos.length} (ex.: ${excluidos.slice(0, 3).join(", ")}).`);

console.log("\nO que o operador ainda precisa receber à parte:");
if (!envDoOperador) console.log("  - o .env (use --env para gerar uma versão pronta para ele);");
console.log("  - o arquivo .json da service account do Google (o caminho está em GOOGLE_CREDENTIALS_PATH);");
if (!tem("--motor")) console.log("  - o pacote do motor (joinvixable/) — rode de novo com --motor, ou clone o repositório privado;");
console.log("  - nada mais: Node 22, Git, Claude Code (login @joinvix.com.br) e Chrome/Edge ele instala.");
if (!tem("--dados")) console.log("\nSem --dados o painel dele começa vazio (sem as etapas e tags dos projetos). Com --dados vão painel.json e as pastas de projetos locais.");
console.log("\nNo computador dele: descompactar, `npm run setup`, colocar o .env e o .json da Google, `npm run doctor`, `npm run build`, `npm start`. Passo a passo em docs/OPERADOR.md (quem recebe) e docs/EXPORTACAO.md (quem exporta).");
