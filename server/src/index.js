import path from "node:path";
import { createApp } from "./app.js";
import { assertStartupConfig, config, runtimeConfig } from "./config.js";
import { startDeployWatch } from "./deploy/watch.js";
import { startDevAreaWatch } from "./devarea/service.js";
import { servicoClaude } from "./engines/claude/service.js";
import { resumeGenerationWatch } from "./lovable/progress.js";
import { startSharePreviewWatch } from "./preview/service.js";
import { configureSessionPersistence } from "./security/access.js";
import { iniciarSincronizacao } from "./sync/index.js";

const descreverRede = () => {
  const { allowExternal, allowedIps, trustedProxies } = config.network;
  const partes = [
    allowExternal
      ? "ACESSO EXTERNO LIGADO (qualquer endereço chega à tela de entrada; a chave do administrador é a tranca)"
      : "somente loopback e endereços privados",
  ];
  if (allowedIps) partes.push(`só os IPs ${allowedIps.entries.join(", ")}`);
  partes.push(
    trustedProxies
      ? `proxy confiável: ${trustedProxies.entries.join(", ")}`
      : "pedidos encaminhados por proxy são bloqueados",
  );
  return `${partes.join("; ")}.`;
};

const avisosDeRede = () => {
  const { allowExternal, trustedProxies, allowedIps, allowedHosts } = config.network;
  const avisos = [];
  if (allowExternal && !trustedProxies) {
    avisos.push(
      "o acesso externo está ligado sem proxy/túnel: o tráfego e a chave seguem em HTTP puro pela internet. Prefira um túnel com HTTPS (Cloudflare Tunnel, Tailscale) e PANEL_TRUST_PROXY.",
    );
  }
  if (allowExternal && !allowedIps) {
    avisos.push("PANEL_ALLOWED_IPS está vazio: qualquer IP da internet pode tentar a chave. Se os acessos saem de poucos lugares, liste-os.");
  }
  if (allowExternal && trustedProxies && allowedHosts.length === 0) {
    avisos.push("LAN_ALLOWED_HOSTS está vazio: o domínio público do painel será recusado (Host inválido).");
  }
  return avisos;
};

/**
 * Partida do painel: confere a configuração, retoma as sessões e abre a porta.
 * As rotas e os middlewares moram em `app.js`, e cada grupo de rotas no seu
 * router em `routes/`.
 */

assertStartupConfig();

// Sessões sobrevivem ao reinício da API; em disco fica só o hash de cada id.
const sessoesCarregadas = configureSessionPersistence({
  file: path.join(config.dataDir, "sessions.json"),
});
if (sessoesCarregadas) {
  console.log(`[sessões] ${sessoesCarregadas} sessão(ões) retomada(s).`);
}

const server = createApp().listen(config.port, config.serverHost);

// O callback de `listen` do Express 5 dispara mesmo quando o bind falha, então
// o banner sai do evento `listening` — o único que só ocorre de fato ouvindo.
// Sem o handler de `error` abaixo, uma porta ocupada derrubava o processo em
// silêncio (código 0) logo depois de anunciar que a API tinha subido.
server.on("error", (/** @type {NodeJS.ErrnoException} */ err) => {
  if (err.code === "EADDRINUSE") {
    console.error(
      `A porta ${config.port} já está em uso — provavelmente um \`npm run dev\` anterior ficou aberto.`,
    );
    console.error(
      `Descubra o processo com \`netstat -ano | findstr :${config.port}\` e encerre com \`taskkill /PID <pid> /F\`, ou defina outra porta em PORT no .env.`,
    );
  } else {
    console.error("Falha ao subir a API:", err?.message ?? err);
  }
  process.exit(1);
});

server.on("listening", () => {
  startSharePreviewWatch();
  void resumeGenerationWatch().catch((err) =>
    console.warn("[lovable] não retomou o acompanhamento:", err?.message ?? err),
  );
  startDeployWatch();
  startDevAreaWatch();
  iniciarSincronizacao();
  // A fila do motor Claude sobe pausada: o que rodava quando o painel caiu
  // vira interrompido, e nada volta a gastar sem alguém mandar.
  void servicoClaude()
    .fila()
    .catch((err) => console.warn("[claude] a fila não subiu:", err?.message ?? err));
  console.log(`Painel Gerenciador em http://localhost:${config.port}`);
  console.log(`Pasta raiz: ${config.rootFolderId}`);
  console.log(`Política de rede: ${descreverRede()}`);
  for (const aviso of avisosDeRede()) console.warn(`Aviso: ${aviso}`);
  if (
    !runtimeConfig().panelAccessToken &&
    config.serverHost !== "127.0.0.1" &&
    config.serverHost !== "localhost"
  ) {
    console.warn(
      "Aviso: o painel escuta a rede sem PANEL_ACCESS_TOKEN. Sem nenhuma chave de acesso, ele só atende nesta máquina.",
    );
  }
});
