/**
 * Política de rede do painel.
 *
 * Por padrão ele roda na máquina de quem o usa e, no máximo, na rede local. Guarda
 * a chave da service account do Drive, o token do GitHub e as senhas de FTP —
 * nada disso deve ser alcançável de fora sem uma decisão explícita.
 *
 * A decisão vem do `.env` (nada aqui é fixo no código):
 *
 * - `PANEL_ALLOW_EXTERNAL=1` aceita também endereços públicos (a internet). Exige
 *   a chave do administrador, forte, e vale junto com as demais travas.
 * - `PANEL_ALLOWED_IPS` estreita: só estes IPs/faixas (CIDR) falam com o painel.
 *   Serve nos dois modos — é a "restrição por IP", agora escolhida no `.env`.
 * - `PANEL_TRUST_PROXY` lista os proxies/túneis (cloudflared, Caddy, nginx) em que
 *   se confia para dizer o IP real do cliente (`X-Forwarded-For`). Sem isso,
 *   qualquer cabeçalho de encaminhamento derruba a requisição.
 * - `LAN_ALLOWED_HOSTS` lista os domínios pelos quais o painel é alcançado.
 */
import { BlockList, isIP } from "node:net";

export const normalizeAddress = (address) => {
  const withoutZone = String(address ?? "").trim().toLowerCase().split("%")[0];
  return withoutZone.startsWith("::ffff:")
    ? withoutZone.slice(7)
    : withoutZone;
};

const isPrivateIpv4 = (address) => {
  const octets = address.split(".").map(Number);
  if (
    octets.length !== 4 ||
    octets.some(
      (octet) => !Number.isInteger(octet) || octet < 0 || octet > 255,
    )
  ) {
    return false;
  }

  const [first, second] = octets;
  return (
    first === 10 ||
    first === 127 ||
    (first === 172 && second >= 16 && second <= 31) ||
    (first === 192 && second === 168) ||
    (first === 169 && second === 254)
  );
};

const isPrivateIpv6 = (address) => {
  if (address === "::1") return true;
  if (/^f[cd][0-9a-f]{0,2}:/i.test(address)) return true;
  return /^fe[89ab][0-9a-f]?:/i.test(address);
};

/**
 * Só a própria máquina. A administração das chaves e o "painel sem chave" valem
 * para quem está sentado nela.
 */
export const isLoopbackAddress = (rawAddress) => {
  if (!rawAddress) return false;
  const address = normalizeAddress(rawAddress);
  if (address === "::1") return true;
  return isIP(address) === 4 && address.split(".")[0] === "127";
};

export const isLocalNetworkAddress = (rawAddress) => {
  if (!rawAddress) return false;
  const address = normalizeAddress(rawAddress);
  const version = isIP(address);
  if (version === 4) return isPrivateIpv4(address);
  if (version === 6) return isPrivateIpv6(address);
  return false;
};

/* ------------------------------------------------------------------ *
 * Listas de endereços (IPs e faixas CIDR) vindas do `.env`
 * ------------------------------------------------------------------ */

/**
 * @typedef {object} AddressList
 * @property {BlockList} blocks
 * @property {string[]} entries
 * @property {(address: string | undefined) => boolean} has
 */

/**
 * Lê `1.2.3.4, 10.0.0.0/8, 2001:db8::/32, loopback`. Separa por vírgula, ponto e
 * vírgula ou espaço. `loopback` vale por `127.0.0.0/8` e `::1`.
 *
 * @param {string | undefined} raw
 * @param {{ rejectWholeInternet?: boolean }} [options] `rejectWholeInternet`:
 *   recusa `/0` e faixas largas demais — para a lista de proxies confiáveis,
 *   onde "confiar em todo mundo" anularia a proteção.
 * @returns {{ list: AddressList | null, error: string | null }}
 */
export const parseAddressList = (raw, { rejectWholeInternet = false } = {}) => {
  const tokens = String(raw ?? "")
    .split(/[\s,;]+/)
    .map((token) => token.trim())
    .filter(Boolean);
  if (tokens.length === 0) return { list: null, error: null };

  const blocks = new BlockList();
  const entries = [];

  for (const token of tokens) {
    if (token.toLowerCase() === "loopback") {
      blocks.addSubnet("127.0.0.0", 8, "ipv4");
      blocks.addAddress("::1", "ipv6");
      entries.push("loopback");
      continue;
    }

    const [rawAddress, rawPrefix, extra] = token.split("/");
    const address = normalizeAddress(rawAddress);
    const family = isIP(address);
    if (extra !== undefined || family === 0) {
      return { list: null, error: `"${token}" não é um IP nem uma faixa (ex.: 203.0.113.7 ou 203.0.113.0/24).` };
    }

    const type = family === 4 ? "ipv4" : "ipv6";
    if (rawPrefix === undefined) {
      blocks.addAddress(address, type);
    } else {
      const prefix = Number(rawPrefix);
      const max = family === 4 ? 32 : 128;
      if (!/^\d{1,3}$/.test(rawPrefix) || prefix > max) {
        return { list: null, error: `"${token}": o prefixo deve ir de 0 a ${max}.` };
      }
      if (rejectWholeInternet && prefix < (family === 4 ? 8 : 16)) {
        return { list: null, error: `"${token}" é larga demais para uma lista de confiança. Informe só o IP do proxy.` };
      }
      blocks.addSubnet(address, prefix, type);
    }
    entries.push(token);
  }

  return {
    list: {
      blocks,
      entries,
      has: (candidate) => {
        const normalized = normalizeAddress(candidate);
        const family = isIP(normalized);
        return family !== 0 && blocks.check(normalized, family === 4 ? "ipv4" : "ipv6");
      },
    },
    error: null,
  };
};

/**
 * A política de rede em vigor. Montada uma vez, em `config.js`, a partir do `.env`.
 *
 * @typedef {object} NetworkPolicy
 * @property {boolean} allowExternal  aceita endereços públicos
 * @property {AddressList | null} allowedIps  se houver, só estes (e a própria máquina)
 * @property {AddressList | null} trustedProxies  quem pode dizer o IP real do cliente
 * @property {string[]} allowedHosts  domínios extras aceitos no cabeçalho Host
 */

/** @returns {NetworkPolicy} */
export const defaultNetworkPolicy = () => ({
  allowExternal: false,
  allowedIps: null,
  trustedProxies: null,
  allowedHosts: [],
});

/* ------------------------------------------------------------------ *
 * Quem está do outro lado
 * ------------------------------------------------------------------ */

/** `1.2.3.4`, `1.2.3.4:5678`, `[::1]:80` ou `::1` → só o endereço; `""` se não for IP. */
const addressFromForwardedEntry = (entry) => {
  const value = entry.trim();
  const bracketed = value.match(/^\[([^\]]+)\](?::\d+)?$/);
  const candidate = normalizeAddress(
    bracketed ? bracketed[1] : /^[\d.]+:\d+$/.test(value) ? value.split(":")[0] : value,
  );
  return isIP(candidate) ? candidate : "";
};

const hasForwardingHeaders = (headers) =>
  Boolean(
    headers.forwarded ||
      headers["x-forwarded-for"] ||
      headers["x-forwarded-host"] ||
      headers["x-forwarded-proto"] ||
      headers["x-real-ip"],
  );

/**
 * O endereço de quem fez o pedido.
 *
 * Sem proxy confiável é o do socket e pronto: cabeçalho de encaminhamento não
 * vale nada, e quem o manda é recusado adiante. Com proxy confiável, e só quando
 * o socket é um deles, o IP real é lido de `X-Forwarded-For` da direita para a
 * esquerda: o primeiro que não é um dos nossos proxies. É a única leitura que
 * quem fala com o proxy não consegue forjar — os valores à esquerda são dele.
 *
 * @param {{ socketAddress: string | undefined, headers: import("node:http").IncomingHttpHeaders, trustedProxies: AddressList | null }} input
 * @returns {{ address: string, peer: string, viaProxy: boolean, secure: boolean, invalid: boolean }}
 */
export const resolveClient = ({ socketAddress, headers, trustedProxies }) => {
  const peer = normalizeAddress(socketAddress);
  const direct = { address: peer, peer, viaProxy: false, secure: false, invalid: false };
  if (!trustedProxies || !trustedProxies.has(peer)) return direct;

  const chain = String(headers["x-forwarded-for"] ?? "")
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean);
  const secure =
    String(headers["x-forwarded-proto"] ?? "").split(",")[0].trim().toLowerCase() === "https";

  // O proxy não disse de quem é o pedido: vale o do próprio proxy (ex.: o
  // operador na máquina, falando direto com o painel pela porta local).
  if (chain.length === 0) return { ...direct, viaProxy: true, secure };

  for (let index = chain.length - 1; index >= 0; index -= 1) {
    const address = addressFromForwardedEntry(chain[index]);
    if (!address) return { ...direct, viaProxy: true, invalid: true };
    if (!trustedProxies.has(address)) return { address, peer, viaProxy: true, secure, invalid: false };
  }
  // Todos da cadeia são proxies nossos: o cliente é o primeiro deles.
  const first = addressFromForwardedEntry(chain[0]);
  return { address: first || peer, peer, viaProxy: true, secure, invalid: !first };
};

/** O endereço do cliente que o middleware de rede deixou na requisição. */
export const clientAddress = (req) =>
  req.clientAddress || normalizeAddress(req.socket?.remoteAddress) || "desconhecido";

/* ------------------------------------------------------------------ *
 * Permissões que dependem do lugar de onde se fala
 * ------------------------------------------------------------------ */

/**
 * A parte *de rede* da administração de chaves. A parte *de permissão* —
 * `administrar`, que a chave mestra sempre tem — é conferida antes, em
 * `canManageAccessKeys` (`routes/access.js`), que chama esta função com `isAdmin`
 * já resolvido.
 *
 * O loopback vale por si: é a máquina que executa o painel. Pela rede local, só
 * com `isAdmin`. De fora da rede local só com `isAdmin` **e** com o acesso
 * externo ligado no `.env` — quem o ligou assumiu que o painel é alcançado de
 * fora, e a chave mestra é o que impede o resto.
 */
export const canAdministerAccessKeys = ({ remoteAddress, isAdmin, allowExternal = false }) => {
  if (isLoopbackAddress(remoteAddress)) return true;
  if (!isAdmin) return false;
  if (isLocalNetworkAddress(remoteAddress)) return true;
  return Boolean(allowExternal) && isIP(normalizeAddress(remoteAddress)) !== 0;
};

/* ------------------------------------------------------------------ *
 * Host e origem
 * ------------------------------------------------------------------ */

const getHostname = (host) => {
  try {
    return new URL(`http://${host}`).hostname
      .replace(/^\[|\]$/g, "")
      .toLowerCase();
  } catch {
    return "";
  }
};

/**
 * O cabeçalho Host é o que impede o "DNS rebinding": uma página de outro site
 * que faz o navegador da pessoa falar com o painel pelo nome dela. Por isso só
 * passam nomes locais (localhost, nomes simples, `.local`), IPs privados e os
 * domínios listados em `LAN_ALLOWED_HOSTS`. Com o acesso externo ligado, um IP
 * qualquer também passa — não há nome a sequestrar num IP literal.
 */
export const isAllowedLocalHost = (host, allowedHosts = [], { allowAnyIp = false } = {}) => {
  if (!host) return false;
  const hostname = getHostname(host);
  if (!hostname) return false;
  if (hostname === "localhost" || hostname.endsWith(".localhost")) return true;
  if (isLocalNetworkAddress(hostname)) return true;
  if (allowAnyIp && isIP(hostname) !== 0) return true;
  if (/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(hostname)) return true;
  if (hostname.endsWith(".local")) return true;
  return allowedHosts.some((allowed) => hostname === allowed.toLowerCase());
};

/**
 * @param {{
 *   remoteAddress: string | undefined,
 *   host?: string,
 *   origin?: string,
 *   hasForwardingHeaders?: boolean,
 *   viaTrustedProxy?: boolean,
 *   invalidForwarding?: boolean,
 *   allowedHosts?: string[],
 *   allowExternal?: boolean,
 *   allowedIps?: AddressList | null,
 * }} context
 */
export const evaluateNetworkAccess = (context) => {
  const loopback = isLoopbackAddress(context.remoteAddress);

  if (!loopback) {
    // Primeiro a classe do endereço: público só com o acesso externo ligado.
    const known = isIP(normalizeAddress(context.remoteAddress)) !== 0;
    if (!known || (!context.allowExternal && !isLocalNetworkAddress(context.remoteAddress))) {
      return { allowed: false, reason: "public-address" };
    }
    // Depois a lista de IPs, que só estreita. A própria máquina nunca fica de fora.
    if (context.allowedIps && !context.allowedIps.has(context.remoteAddress)) {
      return { allowed: false, reason: "ip-not-allowed" };
    }
  }

  if (!isAllowedLocalHost(context.host, context.allowedHosts, { allowAnyIp: context.allowExternal })) {
    return { allowed: false, reason: "invalid-host" };
  }

  // Cabeçalho de encaminhamento só vale vindo de um proxy confiável; de qualquer
  // outro é tentativa de forjar a origem.
  if (context.invalidForwarding) {
    return { allowed: false, reason: "forwarded-request" };
  }
  if (context.hasForwardingHeaders && !context.viaTrustedProxy) {
    return { allowed: false, reason: "forwarded-request" };
  }

  if (context.origin) {
    try {
      const origin = new URL(context.origin);
      if (
        !/^https?:$/.test(origin.protocol) ||
        origin.host.toLowerCase() !== context.host?.toLowerCase()
      ) {
        return { allowed: false, reason: "cross-origin" };
      }
    } catch {
      return { allowed: false, reason: "cross-origin" };
    }
  }

  return { allowed: true };
};

const REFUSALS = {
  "public-address": "Acesso permitido somente pela rede local.",
  "ip-not-allowed": "Este endereço não está na lista de IPs autorizados.",
  "invalid-host": "Endereço de acesso não reconhecido.",
  "forwarded-request": "Requisição encaminhada por um proxy que não é de confiança.",
  "cross-origin": "Origem não permitida.",
};

/**
 * Middleware do Express: aplica a política e deixa em cada requisição
 * `req.clientAddress` (o IP real) e `req.isSecure` (HTTPS de ponta a ponta,
 * direto ou pelo proxy confiável).
 *
 * Aceita a lista de hosts como antes (`localNetworkOnly(["painel.exemplo"])`) ou
 * a política inteira.
 *
 * @param {string[] | Partial<NetworkPolicy>} [policyOrHosts]
 * @returns {import("express").RequestHandler}
 */
export const networkGuard = (policyOrHosts = []) => {
  const policy = {
    ...defaultNetworkPolicy(),
    ...(Array.isArray(policyOrHosts) ? { allowedHosts: policyOrHosts } : policyOrHosts),
  };

  return (req, res, next) => {
    const client = resolveClient({
      socketAddress: req.socket.remoteAddress,
      headers: req.headers,
      trustedProxies: policy.trustedProxies,
    });
    req.clientAddress = client.address;
    req.isSecure = Boolean(/** @type {any} */ (req.socket).encrypted) || client.secure;

    const decision = evaluateNetworkAccess({
      remoteAddress: client.address,
      host: req.headers.host,
      origin: req.headers.origin,
      hasForwardingHeaders: hasForwardingHeaders(req.headers),
      viaTrustedProxy: client.viaProxy,
      invalidForwarding: client.invalid,
      allowedHosts: policy.allowedHosts,
      allowExternal: policy.allowExternal,
      allowedIps: policy.allowedIps,
    });
    if (decision.allowed) return next();

    res.status(403).type("text/plain").send(REFUSALS[decision.reason] ?? REFUSALS["public-address"]);
  };
};

/** Nome antigo, mantido para quem o importa. */
export const localNetworkOnly = networkGuard;
