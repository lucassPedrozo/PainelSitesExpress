import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import { isIP } from "node:net";
import { isLocalNetworkAddress, parseAddressList } from "./security/network.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(here, "..", "..");

/**
 * Dentro do `node --test` o `.env` da máquina não é lido: os testes definem o
 * que precisam, e assim rodam iguais no computador de quem desenvolve e no CI —
 * sem herdar token de GitHub nem chave do painel por acaso.
 */
const underTestRunner = Boolean(process.env.NODE_TEST_CONTEXT);

if (!underTestRunner) {
  // Um arquivo só, o da raiz: é o que a tela de Configurações grava e o que o
  // lançador e a varredura de segredos leem.
  dotenv.config({ path: path.join(projectRoot, ".env"), quiet: true });
}

export const envPath = path.join(projectRoot, ".env");

const getPort = () => {
  const port = Number(process.env.PORT ?? 3333);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("PORT deve ser um número inteiro entre 1 e 65535.");
  }
  return port;
};

/**
 * `https://site.com.br/betterlinks/mcp` → `https://site.com.br`. Um override
 * explícito ganha, para o caso de o MCP responder num host diferente do que
 * serve os links curtos.
 */
const publicBaseFrom = (override, mcpUrl) => {
  const explicito = (override ?? "").trim().replace(/\/+$/, "");
  if (explicito) return explicito;

  const bruto = (mcpUrl ?? "").trim();
  if (!bruto) return "";
  try {
    const { origin } = new URL(bruto);
    return origin;
  } catch {
    return "";
  }
};

/** Tamanho mínimo da chave do administrador quando o painel é alcançável de fora. */
export const MIN_EXTERNAL_TOKEN_LENGTH = 24;

const allowExternal = () => process.env.PANEL_ALLOW_EXTERNAL === "1";

const getServerHost = () => {
  const host = (process.env.SERVER_HOST ?? "127.0.0.1").trim().toLowerCase();
  if (host === "0.0.0.0" || host === "localhost" || isLocalNetworkAddress(host)) return host;
  // Com o acesso externo ligado, qualquer interface vale (um IP público da
  // máquina, `::`): quem decide quem entra é a política de rede, não o bind.
  if (allowExternal() && isIP(host) !== 0) return host;
  throw new Error(
    "SERVER_HOST deve apontar para loopback ou um endereço IP privado da rede local" +
      " (ou outro IP, se PANEL_ALLOW_EXTERNAL=1).",
  );
};

const listFromEnv = (name, options) => {
  const { list, error } = parseAddressList(process.env[name], options);
  if (error) throw new Error(`${name}: ${error}`);
  return list;
};

/**
 * A política de rede do `.env`: quem pode falar com a API (`security/network.js`).
 * Valores inválidos derrubam a subida com a explicação — um filtro de IP lido
 * pela metade seria pior do que nenhum.
 */
const getNetworkPolicy = () => ({
  allowExternal: allowExternal(),
  allowedIps: listFromEnv("PANEL_ALLOWED_IPS"),
  trustedProxies: listFromEnv("PANEL_TRUST_PROXY", { rejectWholeInternet: true }),
  allowedHosts: (process.env.LAN_ALLOWED_HOSTS ?? "")
    .split(",")
    .map((host) => host.trim().toLowerCase())
    .filter(Boolean),
});

export const config = {
  port: getPort(),
  // Por padrão só a própria máquina alcança a API. Abrir para a LAN exige
  // SERVER_HOST=0.0.0.0 e, na prática, uma PANEL_ACCESS_TOKEN.
  serverHost: getServerHost(),
  network: getNetworkPolicy(),
  rootFolderId: process.env.DRIVE_ROOT_FOLDER_ID ?? "",
  credentialsPath: path.isAbsolute(process.env.GOOGLE_CREDENTIALS_PATH ?? "")
    ? process.env.GOOGLE_CREDENTIALS_PATH
    : path.join(projectRoot, process.env.GOOGLE_CREDENTIALS_PATH ?? ""),
  cacheTtlMs: Number(process.env.CACHE_TTL_MS ?? 60_000),
  projectRoot,
  /**
   * Onde ficam os arquivos de estado (banco, sessões, tokens do Lovable). Só
   * muda para testes e verificações: apontar para uma cópia evita mexer nos
   * dados de verdade.
   */
  dataDir: process.env.PANEL_DATA_DIR
    ? path.resolve(process.env.PANEL_DATA_DIR)
    : path.join(projectRoot, "server", "data"),
  webDistPath: path.join(projectRoot, "web", "dist"),
  /**
   * Encurtador de links (BetterLinks, via MCP). O `publicBase` sai da própria
   * URL do MCP: o BetterLinks devolve só o slug do link, e a URL que vai ao
   * cliente precisa do domínio na frente.
   */
  shortlinks: {
    mcpUrl: (process.env.BETTERLINKS_MCP_URL ?? "").trim(),
    mcpToken: (process.env.BETTERLINKS_MCP_TOKEN ?? "").trim(),
    publicBase: publicBaseFrom(
      process.env.BETTERLINKS_PUBLIC_BASE,
      process.env.BETTERLINKS_MCP_URL,
    ),
    /**
     * De quanto em quanto tempo o painel reconfere os links de cliente.
     * `0` desliga a varredura automática e deixa só a manual.
     */
    watchIntervalMs: Number(process.env.PREVIEW_WATCH_INTERVAL_MS ?? 30 * 60_000),
  },
  lovable: {
    // Trava do gasto: enquanto for falso, o painel monta e confere o envio,
    // mas nunca chama `create_project` — a única tool que debita crédito.
    enableGeneration: process.env.LOVABLE_ENABLE_GENERATION === "1",
    maxAttachments: Number(process.env.LOVABLE_MAX_ATTACHMENTS ?? 20),
    // 64 MB. Teto do painel, não do Lovable: o armazenamento dele aceitou PUT
    // de 25 e 60 MB. Vídeo e compactado costumam passar de 20 MB, e o limite
    // antigo tornaria a liberação desses tipos inútil na prática.
    maxAttachmentBytes: Number(
      process.env.LOVABLE_MAX_ATTACHMENT_BYTES ?? 64 * 1024 * 1024,
    ),
  },
};

/**
 * O que a API precisa para subir. Conferido na partida (`index.js`), e não ao
 * importar este módulo: assim os testes carregam o store e as rotas sem Drive
 * configurado.
 */
export const assertStartupConfig = () => {
  if (!config.rootFolderId) {
    throw new Error("DRIVE_ROOT_FOLDER_ID não definido no .env");
  }

  const token = (process.env.PANEL_ACCESS_TOKEN ?? "").trim();
  if (config.network.allowExternal) {
    // Aberto para fora, a chave é a única tranca que resta: sem ela, ou curta
    // demais para resistir a tentativas pela internet, o painel não sobe.
    if (token.length < MIN_EXTERNAL_TOKEN_LENGTH) {
      throw new Error(
        `PANEL_ALLOW_EXTERNAL=1 exige PANEL_ACCESS_TOKEN com pelo menos ${MIN_EXTERNAL_TOKEN_LENGTH} caracteres` +
          " (gere uma com `npm run chave`).",
      );
    }
  }
  // Atrás de um proxy o socket é sempre o dele, e o "painel sem chave só na
  // própria máquina" deixa de proteger: a chave passa a ser obrigatória.
  if (config.network.trustedProxies && !token) {
    throw new Error("PANEL_TRUST_PROXY exige PANEL_ACCESS_TOKEN: atrás de um proxy o painel não pode ficar sem chave.");
  }
};

/**
 * A parte editável pela tela de configuração fica separada: ela é regravada no
 * `.env` em tempo de execução, então precisa ser relida depois de cada escrita
 * em vez de congelar no arranque como o resto.
 */
let cachedRuntime = null;

export const runtimeConfig = () => {
  cachedRuntime ??= {
    githubToken: (process.env.GITHUB_TOKEN ?? "").trim(),
    organization: (process.env.GITHUB_ORG ?? "").trim(),
    defaultFtpHost: (process.env.DEFAULT_FTP_HOST ?? "").trim(),
    panelAccessToken: (process.env.PANEL_ACCESS_TOKEN ?? "").trim(),
  };
  return cachedRuntime;
};

export const resetRuntimeConfig = () => {
  cachedRuntime = null;
};

/**
 * A sincronização dos projetos do painel entre PCs, por um repositório privado
 * da organização (`sync/`). Só liga quando `PANEL_SYNC_REPO` está no `.env`:
 * mandar material de cliente para um repositório não é algo a fazer sem
 * ninguém ter pedido.
 *
 * Lida a cada chamada, como a área de desenvolvimento.
 */
export const syncConfig = () => {
  const repo = (process.env.PANEL_SYNC_REPO ?? "").trim();
  const minutos = Number((process.env.PANEL_SYNC_MINUTES ?? "").trim() || 10);
  const valido = /^[A-Za-z0-9._-]{1,100}$/.test(repo) && repo !== "." && repo !== "..";
  return {
    repo: valido ? repo : "",
    /** O nome foi preenchido mas não é um nome de repositório. */
    repoInvalido: Boolean(repo) && !valido,
    /** De quantos em quantos minutos sincroniza sozinho; `0` deixa só o botão. */
    minutos: Number.isFinite(minutos) && minutos >= 0 ? minutos : 10,
  };
};

/**
 * A área de desenvolvimento: o domínio em que cada site é publicado numa
 * pasta própria para o cliente aprovar (`https://sitexpress.../zezinho/`),
 * antes de ir para o domínio dele.
 *
 * Lida a cada chamada, e não no arranque: o `.env` pode ganhar as credenciais
 * com o painel de pé, e os testes definem o que precisam.
 */
export const devAreaConfig = () => {
  const url = (process.env.DEV_AREA_URL ?? "").trim().replace(/\/+$/, "");
  let host = "";
  try {
    host = url ? new URL(url).hostname : "";
  } catch {
    host = "";
  }
  const ftpDir = (process.env.DEV_AREA_FTP_DIR ?? "").trim();
  const intervalo = Number(process.env.DEV_AREA_WATCH_INTERVAL_MS ?? 3 * 60_000);

  return {
    url,
    ftpServer: (process.env.DEV_AREA_FTP_SERVER ?? "").trim(),
    ftpLogin: (process.env.DEV_AREA_FTP_LOGIN ?? "").trim(),
    ftpPassword: process.env.DEV_AREA_FTP_PASSWORD ?? "",
    // O mesmo padrão do workflow de produção (DirectAdmin). Uma conta FTP
    // presa à pasta do domínio entra direto no public_html: aí o valor é "/".
    ftpDir: ftpDir || (host ? `domains/${host}/public_html` : ""),
    ftpProtocol: (process.env.DEV_AREA_FTP_PROTOCOL ?? "").trim(),
    ftpPort: (process.env.DEV_AREA_FTP_PORT ?? "").trim(),
    /** `0` desliga a publicação automática; o botão do painel continua. */
    watchIntervalMs: Number.isFinite(intervalo) ? intervalo : 3 * 60_000,
  };
};

/**
 * O motor Claude: o pacote `joinvixable/` produzindo o site com o Claude Code
 * desta máquina, pelo login da assinatura.
 *
 * Lido a cada chamada, como a área de aprovação: a tela de configuração
 * regrava o `.env` com o painel de pé, e os testes definem o que precisam.
 */
export const claudeConfig = () => {
  const aprovacao = (process.env.CLAUDE_HUMAN_APPROVAL ?? "").trim();
  const rodadas = Number((process.env.CLAUDE_REVIEW_ROUNDS ?? "").trim() || NaN);
  const sites = Number((process.env.CLAUDE_PARALLEL_SITES ?? "").trim() || NaN);
  const ajustes = Number((process.env.CLAUDE_PARALLEL_ADJUSTMENTS ?? "").trim() || NaN);
  return {
    // Trava do gasto: enquanto for falso, o painel confere o pedido e mostra
    // o comando, mas nunca lança o `claude -p` — que consome a assinatura.
    enableGeneration: process.env.CLAUDE_ENABLE_GENERATION === "1",
    /** Executável do Claude Code. Vazio: o `claude` do PATH. */
    bin: (process.env.CLAUDE_BIN ?? "").trim(),
    /** Vazio: o modelo que o motor espera (`modelo` em `joinvixable/config/headless.json`). */
    model: (process.env.CLAUDE_MODEL ?? "").trim(),
    /** Esforço de raciocínio (`--effort`). Vazio: o que o motor espera para cada tipo de pedido. */
    effort: (process.env.CLAUDE_REASONING_EFFORT ?? "").trim(),
    /** Chrome ou Edge das capturas. Vazio: o que o motor achar instalado. */
    browserPath: (process.env.CLAUDE_BROWSER_PATH ?? "").trim(),
    /** Reais por dólar nas estimativas de consumo. Vazio: a cotação do dia (`engines/claude/cotacao.js`). */
    usdBrl: (process.env.CLAUDE_USD_BRL ?? "").trim(),
    /**
     * O limite de rodadas de crítica e refino do site depois de gerado, de 1
     * a 8: ele é entregue quando uma crítica o aprova, e para à espera de uma
     * pessoa se o limite chegar antes. `null`: o padrão do motor.
     */
    reviewRounds: Number.isInteger(rodadas) && rodadas >= 1 && rodadas <= 8 ? rodadas : null,
    /**
     * Quantos sites nascem ao mesmo tempo (briefing, geração, crítica e
     * refino), de 1 a 3. `null`: o padrão do painel (3).
     */
    parallelSites: Number.isInteger(sites) && sites >= 1 && sites <= 3 ? sites : null,
    /**
     * Quantos ajustes rodam ao mesmo tempo, ao lado da criação de sites.
     * Zero: tudo em uma fila só, um de cada vez. `null`: o padrão do painel (5).
     */
    parallelAdjustments: Number.isInteger(ajustes) && ajustes >= 0 && ajustes <= 5 ? ajustes : null,
    /** A direção de arte e o movimento dos sites. Vazio: o padrão do motor. */
    artDirection: (process.env.CLAUDE_ART_DIRECTION ?? "").trim(),
    motion: (process.env.CLAUDE_MOTION ?? "").trim(),
    /**
     * A geração para depois da direção criativa, para uma pessoa escolher
     * entre as rotas propostas? `null`: o padrão do motor.
     */
    humanApproval: aprovacao === "1" ? true : aprovacao === "0" ? false : null,
    /** O pacote do motor: um repositório privado clonado nesta pasta. */
    engineDir: path.join(projectRoot, "joinvixable"),
  };
};

export const isDevAreaConfigured = () => {
  const area = devAreaConfig();
  return Boolean(
    /^https:\/\/[^/]+$/.test(area.url) &&
      area.ftpServer &&
      area.ftpLogin &&
      area.ftpPassword,
  );
};
