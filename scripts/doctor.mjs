#!/usr/bin/env node
/**
 * Diagnóstico da instalação: confere, nesta máquina, tudo o que o painel precisa
 * para subir e para fazer o trabalho — e diz, para cada coisa que falta, o que
 * fazer. Não grava nada, não chama nenhum serviço externo e não consome a
 * assinatura do Claude.
 *
 *   npm run doctor
 *
 * Sai com código 1 se algo obrigatório faltar.
 */
import { spawnSync } from "node:child_process";
import { accessSync, constants, existsSync, readFileSync, statSync } from "node:fs";
import { createServer } from "node:net";
import { isIP } from "node:net";
import path from "node:path";

const RAIZ = path.resolve(import.meta.dirname, "..");

// O `dotenv` vem das dependências do servidor. Sem elas o diagnóstico ainda
// precisa explicar o que fazer, então a leitura do .env tem um plano B simples.
let lerEnv;
try {
  lerEnv = (await import("../server/node_modules/dotenv/lib/main.js")).default.parse;
} catch {
  lerEnv = (texto) =>
    Object.fromEntries(
      texto.split(/\r?\n/).flatMap((linha) => {
        const m = linha.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
        return m ? [[m[1], m[2].replace(/^(['"`])(.*)\1$/, "$2")]] : [];
      }),
    );
}
const resultados = [];
const registrar = (nivel, titulo, detalhe = "") => resultados.push({ nivel, titulo, detalhe });
const ok = (titulo, detalhe) => registrar("ok", titulo, detalhe);
const aviso = (titulo, detalhe) => registrar("aviso", titulo, detalhe);
const falta = (titulo, detalhe) => registrar("falta", titulo, detalhe);

const rodar = (comando, args, opcoes = {}) =>
  spawnSync(comando, args, { encoding: "utf8", timeout: 30_000, windowsHide: true, shell: process.platform === "win32" && /\.(cmd|bat)$|^(npm|npx)$/i.test(comando), ...opcoes });

/* ---------------------------------------------------------------- Node e ferramentas */

const [maior] = process.versions.node.split(".").map(Number);
if (maior >= 22) ok(`Node.js ${process.versions.node}`);
else falta(`Node.js ${process.versions.node} é antigo`, "Instale o Node 22 ou mais novo (https://nodejs.org).");

const git = rodar("git", ["--version"]);
if (git.status === 0) ok(git.stdout.trim());
else falta("Git não encontrado", "Instale o Git (https://git-scm.com): o painel o usa para enviar os sites ao GitHub.");

/* ---------------------------------------------------------------- dependências */

for (const [pasta, comando] of [
  ["node_modules", "npm run setup"],
  ["server/node_modules", "npm run setup"],
  ["web/node_modules", "npm run setup"],
]) {
  if (existsSync(path.join(RAIZ, pasta))) ok(`Dependências: ${pasta}/`);
  else falta(`Faltam as dependências (${pasta}/)`, `Rode \`${comando}\` na pasta do painel.`);
}

/* ---------------------------------------------------------------- .env */

const arquivoEnv = path.join(RAIZ, ".env");
let env = {};
if (!existsSync(arquivoEnv)) {
  falta(".env não existe", "Copie o arquivo .env que recebeu para a pasta do painel (ou `copy .env.example .env` e preencha).");
} else {
  env = lerEnv(readFileSync(arquivoEnv, "utf8"));
  ok(".env encontrado");
}
const valor = (chave) => (env[chave] ?? "").trim();

if (!valor("DRIVE_ROOT_FOLDER_ID")) falta("DRIVE_ROOT_FOLDER_ID vazio", "É o ID da pasta raiz das coletas no Google Drive.");
else ok("Pasta raiz do Drive definida");

/* Chave da service account do Google */
const credenciais = valor("GOOGLE_CREDENTIALS_PATH");
if (!credenciais) {
  falta("GOOGLE_CREDENTIALS_PATH vazio", "Aponte para o .json da service account do Google (o arquivo vem à parte do .env).");
} else {
  const caminho = path.isAbsolute(credenciais) ? credenciais : path.join(RAIZ, credenciais);
  if (!existsSync(caminho)) {
    falta(`Chave do Google não encontrada (${credenciais})`, "Coloque o .json da service account nesse caminho — ele vem separado do .env e nunca vai para o repositório.");
  } else {
    try {
      const json = JSON.parse(readFileSync(caminho, "utf8"));
      if (json.type === "service_account" && json.client_email && json.private_key) ok("Chave do Google válida (service account)");
      else falta("O arquivo da chave do Google não parece uma service account", `Confira ${credenciais}.`);
    } catch {
      falta("O arquivo da chave do Google não é um JSON válido", `Confira ${credenciais}.`);
    }
  }
}

/* GitHub */
if (!valor("GITHUB_TOKEN") || !valor("GITHUB_ORG")) {
  aviso("GitHub não configurado (GITHUB_TOKEN / GITHUB_ORG)", "Sem isso não há publicação nem envio de sites. Também dá para preencher em Configurações.");
} else if (!valor("GITHUB_TOKEN").startsWith("github_pat_")) {
  falta("GITHUB_TOKEN não é um token fine-grained", "Use um token com prefixo github_pat_ (ver .env.example).");
} else {
  ok(`GitHub configurado (organização ${valor("GITHUB_ORG")})`);
}

/* Sincronização dos projetos do painel entre PCs */
if (valor("PANEL_SYNC_REPO")) {
  if (!/^[A-Za-z0-9._-]{1,100}$/.test(valor("PANEL_SYNC_REPO")) || /^\.+$/.test(valor("PANEL_SYNC_REPO"))) {
    falta("PANEL_SYNC_REPO não é um nome de repositório", "Use só o nome (letras, números, ponto, hífen e sublinhado), sem a organização.");
  } else if (!valor("GITHUB_TOKEN") || !valor("GITHUB_ORG")) {
    falta("A sincronização precisa de GITHUB_TOKEN e GITHUB_ORG", "Ela usa o mesmo token e a mesma organização da publicação.");
  } else {
    ok(`Sincronização dos projetos com ${valor("GITHUB_ORG")}/${valor("PANEL_SYNC_REPO")}`);
  }
} else {
  aviso("Sincronização entre PCs desligada", "Sem PANEL_SYNC_REPO, os projetos criados no painel ficam só neste computador (veja docs/OPERADOR.md).");
}

/* Área de aprovação */
const areaCompleta = valor("DEV_AREA_URL") && valor("DEV_AREA_FTP_SERVER") && valor("DEV_AREA_FTP_LOGIN") && valor("DEV_AREA_FTP_PASSWORD");
if (areaCompleta) ok("Área de aprovação configurada");
else aviso("Área de aprovação incompleta", "Sem DEV_AREA_URL e as credenciais de FTP, o link de aprovação do cliente não é publicado.");

/* ---------------------------------------------------------------- rede e segurança */

const { parseAddressList, isLocalNetworkAddress } = await import("../server/src/security/network.js");
const host = (valor("SERVER_HOST") || "127.0.0.1").toLowerCase();
const externo = valor("PANEL_ALLOW_EXTERNAL") === "1";
const token = valor("PANEL_ACCESS_TOKEN");
const local = host === "127.0.0.1" || host === "localhost";

if (!local && host !== "0.0.0.0" && !isLocalNetworkAddress(host) && !(externo && isIP(host))) {
  falta(`SERVER_HOST=${host} não é aceito`, "Use 127.0.0.1 (só esta máquina), 0.0.0.0 (rede local) ou, com PANEL_ALLOW_EXTERNAL=1, outro IP.");
}
for (const chave of ["PANEL_ALLOWED_IPS", "PANEL_TRUST_PROXY"]) {
  const { error } = parseAddressList(valor(chave), { rejectWholeInternet: chave === "PANEL_TRUST_PROXY" });
  if (error) falta(`${chave} inválida`, error);
}

if (externo) {
  if (token.length < 24) falta("Acesso externo ligado com chave fraca ou ausente", "PANEL_ACCESS_TOKEN precisa de 24+ caracteres. Gere uma com `npm run chave -- --gravar`.");
  else ok("Acesso externo ligado, com chave forte");
  if (!valor("PANEL_TRUST_PROXY")) aviso("Acesso externo sem proxy/túnel", "O tráfego e a chave vão em HTTP puro pela internet. Use um túnel com HTTPS (veja docs/OPERADOR.md).");
  if (!valor("PANEL_ALLOWED_IPS")) aviso("Acesso externo sem lista de IPs", "Qualquer IP da internet poderá tentar a chave. Liste os IPs de onde o painel será usado, se forem poucos.");
} else if (local) {
  ok("Painel fechado: só esta máquina o alcança (o mais seguro)");
} else if (!token) {
  falta("Painel aberto à rede local sem chave", "Defina PANEL_ACCESS_TOKEN (`npm run chave -- --gravar`).");
} else {
  ok("Painel aberto à rede local, com chave");
}
if (token && token.length < 16) falta("PANEL_ACCESS_TOKEN com menos de 16 caracteres", "Gere outra com `npm run chave -- --gravar`.");
if (!token && local) aviso("Sem PANEL_ACCESS_TOKEN", "Aceitável numa máquina só sua; qualquer programa nela abre o painel. Defina uma chave se outras pessoas usam o computador.");

try {
  const modo = statSync(arquivoEnv).mode & 0o077;
  if (process.platform !== "win32" && modo) aviso(".env legível por outros usuários", "Rode `chmod 600 .env`.");
} catch {
  /* sem .env: já foi dito */
}

/* ---------------------------------------------------------------- porta e dados */

const porta = Number(valor("PORT") || 3333);
await new Promise((resolve) => {
  const teste = createServer();
  teste.once("error", (/** @type {NodeJS.ErrnoException} */ erro) => {
    if (erro.code === "EADDRINUSE") aviso(`Porta ${porta} em uso`, "Se o painel já está aberto, tudo bem; senão, outro programa a ocupa. (O login do Lovable espera a porta 3333.)");
    else aviso(`Não consegui testar a porta ${porta}`, erro.message);
    resolve();
  });
  teste.once("listening", () => teste.close(() => { ok(`Porta ${porta} livre`); resolve(); }));
  teste.listen(porta, "127.0.0.1");
});

const dados = path.join(RAIZ, "server", "data");
try {
  accessSync(existsSync(dados) ? dados : path.join(RAIZ, "server"), constants.W_OK);
  ok(existsSync(dados) ? "Pasta de dados (server/data/) gravável" : "Pasta de dados será criada na primeira subida");
} catch {
  falta("Sem permissão de escrita na pasta de dados", dados);
}

if (existsSync(path.join(RAIZ, "web", "dist", "index.html"))) ok("Interface compilada (web/dist)");
else aviso("A interface ainda não foi compilada", "Rode `npm run build` (o lançador também faz isso sozinho).");

/* ---------------------------------------------------------------- motor Claude */

const motor = path.join(RAIZ, "joinvixable");
if (existsSync(path.join(motor, "package.json"))) {
  ok("Pacote do motor (joinvixable/) presente");
  if (!existsSync(path.join(motor, "node_modules"))) falta("Faltam as dependências do motor", "Rode `npm run setup`.");
} else {
  aviso("Pacote do motor (joinvixable/) ausente", "Sem ele não há geração de sites pelo Claude. Ele vem do repositório privado da Joinvix.");
}

const claudeBin = valor("CLAUDE_BIN") || "claude";
const versao = rodar(claudeBin, ["--version"]);
if (versao.error || versao.status !== 0) {
  aviso("Claude Code não encontrado", "Instale o Claude Code (https://claude.com/claude-code) e entre com a conta @joinvix.com.br; ou informe o caminho em CLAUDE_BIN.");
} else {
  ok(`Claude Code ${versao.stdout.trim()}`);
  try {
    const { motivoDaConta } = await import("../server/src/engines/claude/executor.js");
    const status = rodar(claudeBin, ["auth", "status", "--json"]);
    const motivo = motivoDaConta(status.stdout);
    if (motivo) aviso("Conta do Claude Code", motivo);
    else ok("Claude Code logado em conta @joinvix.com.br");
  } catch {
    aviso("Não consegui conferir a conta do Claude Code", "Instale as dependências (`npm run setup`) e rode o diagnóstico de novo.");
  }
}

const navegadores = [
  valor("CLAUDE_BROWSER_PATH"),
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  "C:/Program Files/Microsoft/Edge/Application/msedge.exe",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
].filter(Boolean);
const navegador = navegadores.find((candidato) => existsSync(candidato));
if (navegador) ok(`Navegador para as capturas: ${path.basename(navegador)}`);
else aviso("Nenhum Chrome/Edge encontrado nos lugares de costume", "Instale o Chrome ou informe o caminho em CLAUDE_BROWSER_PATH (as capturas do motor dependem dele).");

/* ---------------------------------------------------------------- relatório */

const rotulo = { ok: "[ ok ]", aviso: "[aviso]", falta: "[FALTA]" };
console.log("\nDiagnóstico do Painel Sites Express\n");
for (const { nivel, titulo, detalhe } of resultados) {
  console.log(`${rotulo[nivel]} ${titulo}`);
  if (detalhe && nivel !== "ok") console.log(`         ${detalhe}`);
}
const faltas = resultados.filter((r) => r.nivel === "falta").length;
const avisos = resultados.filter((r) => r.nivel === "aviso").length;
console.log(`\n${faltas ? `${faltas} item(ns) obrigatório(s) faltando` : "Nada obrigatório faltando"}${avisos ? `; ${avisos} aviso(s)` : ""}.`);
process.exit(faltas ? 1 : 0);
