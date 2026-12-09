import { Resolver } from "node:dns/promises";
import { DOMAIN_PATTERN } from "../../../shared/deploy-rules.js";
import { HttpError } from "../http.js";

/**
 * Para onde o domínio do cliente aponta hoje.
 *
 * Antes de publicar, a pessoa precisa saber se basta preencher o FTP ou se
 * ainda falta apontar o domínio para um dos servidores da Joinvix. O painel
 * descobre a zona DNS do domínio (os servidores NS e de quem eles são) e
 * pergunta à própria zona — e não a um cache no caminho — os registros A da
 * raiz e do `www`, comparando com os IPs dos servidores.
 *
 * Os servidores vêm do `.env` (`HOSTING_SERVERS`, editável em Configurações):
 * o repositório é público e os IPs não moram no código.
 */

/** `Norte=203.0.113.10, Sul=203.0.113.20` → lista de servidores. */
const SERVER_ENTRY = /^([\p{L}\p{N}][\p{L}\p{N} ._-]{0,39})\s*=\s*(\d{1,3}(?:\.\d{1,3}){3})$/u;

const isIpv4 = (ip) => ip.split(".").every((part) => Number(part) <= 255);

/**
 * @param {string | undefined} text
 * @returns {{ servers: Array<{ name: string, ip: string }>, error: string | null }}
 */
export function parseHostingServers(text) {
  const entries = String(text ?? "")
    .split(/[,;\n]/)
    .map((entry) => entry.trim())
    .filter(Boolean);
  /** @type {Array<{ name: string, ip: string }>} */
  const servers = [];
  for (const entry of entries) {
    const match = entry.match(SERVER_ENTRY);
    if (!match || !isIpv4(match[2])) {
      return { servers: [], error: `"${entry.slice(0, 60)}" não está no formato Nome=IP.` };
    }
    servers.push({ name: match[1].trim(), ip: match[2] });
  }
  return { servers, error: null };
}

export const hostingServers = () => parseHostingServers(process.env.HOSTING_SERVERS).servers;

/** De quem é a zona, pelo nome dos servidores NS. */
/** @type {Array<[RegExp, string]>} */
const PROVIDERS = [
  [/\.ns\.cloudflare\.com$/, "Cloudflare"],
  [/\.(auto\.)?dns\.br$/, "Registro.br"],
  [/(dns-parking\.com|main-hosting\.eu|hostinger\.)/, "Hostinger"],
  [/domaincontrol\.com$/, "GoDaddy"],
  [/hostgator\.com(\.br)?$/, "HostGator"],
  [/locaweb\.com\.br$/, "Locaweb"],
  [/kinghost\.(net|com\.br)$/, "KingHost"],
  [/umbler\.com$/, "Umbler"],
  [/uolhost\.com\.br$/, "UOL Host"],
  [/awsdns-/, "Amazon Route 53"],
  [/googledomains\.com$|\.google\.com$/, "Google"],
  [/azure-dns\./, "Azure DNS"],
  [/registrar-servers\.com$/, "Namecheap"],
  [/wixdns\.net$/, "Wix"],
  [/vercel-dns\.com$/, "Vercel"],
  [/nsone\.net$/, "NS1 (Netlify)"],
  [/digitalocean\.com$/, "DigitalOcean"],
];

const providerOf = (nameservers) => {
  for (const [pattern, name] of PROVIDERS) {
    if (nameservers.some((ns) => pattern.test(ns))) return name;
  }
  return null;
};

/** As faixas da Cloudflare: um domínio com proxy ligado mostra estes IPs, e não o do servidor. */
const CLOUDFLARE_RANGES = [
  "173.245.48.0/20", "103.21.244.0/22", "103.22.200.0/22", "103.31.4.0/22", "141.101.64.0/18",
  "108.162.192.0/18", "190.93.240.0/20", "188.114.96.0/20", "197.234.240.0/22", "198.41.128.0/17",
  "162.158.0.0/15", "104.16.0.0/13", "104.24.0.0/14", "172.64.0.0/13", "131.0.72.0/22",
];

const ipToNumber = (ip) => ip.split(".").reduce((total, part) => total * 256 + Number(part), 0);

const inRange = (ip, cidr) => {
  const [base, bits] = cidr.split("/");
  const size = 2 ** (32 - Number(bits));
  const start = Math.floor(ipToNumber(base) / size) * size;
  const value = ipToNumber(ip);
  return value >= start && value < start + size;
};

const isCloudflareIp = (ip) => CLOUDFLARE_RANGES.some((cidr) => inRange(ip, cidr));

/** Respostas que dizem "não existe", e não "não deu para perguntar". */
const ANSWERED = new Set(["ENODATA", "ENOTFOUND", "NOTFOUND", "ENONAME"]);

const newResolver = (/** @type {string[] | undefined} */ servers) => {
  const resolver = new Resolver({ timeout: 3_000, tries: 2 });
  if (servers?.length) resolver.setServers(servers);
  return resolver;
};

/**
 * Pergunta a cada resolvedor até um responder. "Não existe" é resposta e para
 * ali; falha de rede ou de servidor passa para o próximo.
 *
 * @template T
 * @param {Resolver[]} resolvers
 * @param {(resolver: Resolver) => Promise<T>} ask
 * @returns {Promise<T | null>} `null` quando o registro não existe
 */
async function askFirst(resolvers, ask) {
  let lastError;
  for (const resolver of resolvers) {
    try {
      return await ask(resolver);
    } catch (err) {
      if (ANSWERED.has(/** @type {any} */ (err)?.code)) return null;
      lastError = err;
    }
  }
  throw lastError;
}

/** O nome não existe (NXDOMAIN) — diferente de existir sem o registro pedido. */
const NXDOMAIN = "nxdomain";

/**
 * A zona que responde pelo domínio: sobe de `loja.cliente.com.br` até achar
 * quem tem NS. Só sobe enquanto o nome existe sem ser zona (resposta vazia);
 * um nome que não existe (NXDOMAIN) para ali, senão um domínio não registrado
 * acharia a zona do `com.br`. `null`: domínio não registrado ou sem delegação.
 */
async function findZone(domain, resolvers) {
  const labels = domain.split(".");
  for (let i = 0; i <= labels.length - 2; i++) {
    const name = labels.slice(i).join(".");
    const nameservers = await askFirst(resolvers, (resolver) =>
      resolver.resolveNs(name).catch((err) => {
        if (err?.code === "ENOTFOUND") return NXDOMAIN;
        throw err;
      }),
    );
    if (nameservers === NXDOMAIN) return null;
    if (Array.isArray(nameservers) && nameservers.length) {
      return { name, nameservers: nameservers.map((ns) => ns.toLowerCase().replace(/\.$/, "")).sort() };
    }
  }
  return null;
}

/** Os IPs de um nome: pelo CNAME, quando houver, ou pelos registros A. */
async function readHost(host, authoritative, system) {
  const cname = (await askFirst(authoritative, (resolver) => resolver.resolveCname(host)))?.[0] ?? null;
  // Um CNAME para fora da zona só o resolvedor comum segue até o fim.
  const ips = await askFirst(cname ? system : authoritative, (resolver) => resolver.resolve4(cname ?? host));
  const ipv6 = cname ? [] : ((await askFirst(authoritative, (resolver) => resolver.resolve6(host)).catch(() => null)) ?? []);
  return { host, cname, ips: (ips ?? []).sort(), ipv6 };
}

/**
 * @typedef {{ name: string, ip: string }} HostingServer
 * @typedef {"apontado" | "parcial" | "outro-servidor" | "proxy" | "sem-registro" | "sem-zona"} DnsStatus
 * @typedef {{
 *   domain: string,
 *   checkedAt: string,
 *   status: DnsStatus,
 *   server: HostingServer | null,
 *   zone: { name: string, nameservers: string[], provider: string | null, hostedOn: HostingServer | null } | null,
 *   records: Array<{ host: string, cname: string | null, ips: string[], ipv6: string[] }>,
 *   servers: HostingServer[],
 * }} DnsReport
 */

/** O servidor da Joinvix para onde todos os IPs apontam, ou `null`. */
const serverOf = (ips, servers) => {
  if (!ips.length) return null;
  const found = servers.find((server) => server.ip === ips[0]);
  return found && ips.every((ip) => ip === found.ip) ? found : null;
};

/**
 * @param {{ domain: string, servers: HostingServer[], createResolver?: (servers?: string[]) => Resolver }} input
 *   `createResolver`: sem servidores, o resolvedor do sistema; com eles, o que pergunta a eles (trocado nos testes).
 * @returns {Promise<DnsReport>}
 */
export async function checkDomainDns({ domain, servers, createResolver = newResolver }) {
  const system = [createResolver()];
  const base = { domain, checkedAt: new Date().toISOString(), servers };

  const zone = await findZone(domain, system);
  if (!zone) {
    return { ...base, status: "sem-zona", server: null, zone: null, records: [] };
  }

  // A própria zona responde, sem cache no caminho; se ela não atender, vale o resolvedor comum.
  const nsIps = (
    await Promise.all(
      zone.nameservers.map((ns) => askFirst(system, (resolver) => resolver.resolve4(ns)).catch(() => null)),
    )
  ).flatMap((ips) => ips ?? []);
  const authoritative = nsIps.length ? [createResolver(nsIps), ...system] : system;

  const hostedOn = servers.find((server) => nsIps.includes(server.ip)) ?? null;
  const records = await Promise.all(
    [domain, `www.${domain}`].map((host) => readHost(host, authoritative, system)),
  );
  const [root, www] = records;
  const rootServer = serverOf(root.ips, servers);
  const wwwServer = serverOf(www.ips, servers);

  /** @type {DnsStatus} */
  let status;
  if (rootServer && (wwwServer === rootServer || !www.ips.length)) status = "apontado";
  else if (rootServer || wwwServer) status = "parcial";
  else if (root.ips.length && root.ips.every(isCloudflareIp)) status = "proxy";
  else if (!root.ips.length) status = "sem-registro";
  else status = "outro-servidor";

  return {
    ...base,
    status,
    server: rootServer ?? wwwServer,
    zone: { ...zone, provider: hostedOn ? null : providerOf(zone.nameservers), hostedOn },
    records,
  };
}

/** Respostas recentes: abrir e fechar o diálogo não repete a consulta. */
const CACHE_MS = 60_000;
const cache = new Map();

/**
 * A consulta como a rota a usa: domínio conferido, sem `www.`, com cache curto.
 * @param {unknown} rawDomain
 * @param {{ fresh?: boolean }} [options]
 */
export async function domainDnsReport(rawDomain, { fresh = false } = {}) {
  const domain = String(rawDomain ?? "").trim().toLowerCase().replace(/^www\./, "");
  if (!DOMAIN_PATTERN.test(domain) || !/\.[a-z]{2,}$/.test(domain)) {
    throw new HttpError(400, "Informe só o domínio, sem https:// nem caminho.");
  }
  const servers = hostingServers();
  const key = `${domain}|${servers.map((server) => server.ip).join(",")}`;
  const cached = cache.get(key);
  if (!fresh && cached && Date.now() - cached.at < CACHE_MS) return cached.report;

  try {
    const report = await checkDomainDns({ domain, servers });
    cache.set(key, { at: Date.now(), report });
    if (cache.size > 200) cache.delete(cache.keys().next().value);
    return report;
  } catch {
    throw new HttpError(502, "Não deu para consultar o DNS agora. Confira a internet desta máquina e tente de novo.");
  }
}
