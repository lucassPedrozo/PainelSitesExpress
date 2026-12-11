import assert from "node:assert/strict";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";

/**
 * A política de rede do `.env` (acesso externo, lista de IPs, proxy confiável) e,
 * de ponta a ponta, o desvio de autenticação por `/API/...` que existiu.
 */

const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "painel-rede-"));
const MASTER_KEY = "chave-mestra-de-teste-0123456789-abcdef";

process.env.PANEL_DATA_DIR = dataDir;
process.env.PANEL_ACCESS_TOKEN = MASTER_KEY;
process.env.PREVIEW_WATCH_INTERVAL_MS = "0";

const { createApp } = await import("../app.js");
const { resetRuntimeConfig } = await import("../config.js");
const {
  canAdministerAccessKeys,
  evaluateNetworkAccess,
  isAllowedLocalHost,
  parseAddressList,
  resolveClient,
} = await import("./network.js");

after(() => fs.rm(dataDir, { recursive: true, force: true }));

const lista = (texto, opcoes) => {
  const { list, error } = parseAddressList(texto, opcoes);
  assert.equal(error, null, error ?? "");
  return list;
};

describe("listas de IPs e faixas", () => {
  it("aceita IP, CIDR, IPv6 e a palavra loopback", () => {
    const l = lista("203.0.113.7, 198.51.100.0/24; 2001:db8::/32 loopback");
    assert.equal(l.has("203.0.113.7"), true);
    assert.equal(l.has("198.51.100.200"), true);
    assert.equal(l.has("198.51.101.1"), false);
    assert.equal(l.has("2001:db8:1::5"), true);
    assert.equal(l.has("127.0.0.1"), true);
    assert.equal(l.has("::ffff:203.0.113.7"), true, "IPv4 mapeado em IPv6 vale como IPv4");
    assert.equal(l.has("8.8.8.8"), false);
  });

  it("vazia significa sem lista", () => {
    assert.deepEqual(parseAddressList(""), { list: null, error: null });
    assert.deepEqual(parseAddressList(undefined), { list: null, error: null });
  });

  it("recusa o que não é IP, prefixo inválido e, para proxies, faixa larga demais", () => {
    for (const ruim of ["painel.exemplo.com", "1.2.3", "1.2.3.4/33", "::1/129", "1.2.3.4/x", "1.2.3.4/8/9"]) {
      assert.ok(parseAddressList(ruim).error, ruim);
    }
    assert.ok(parseAddressList("0.0.0.0/0", { rejectWholeInternet: true }).error);
    assert.ok(parseAddressList("::/0", { rejectWholeInternet: true }).error);
    assert.ok(parseAddressList("10.0.0.0/7", { rejectWholeInternet: true }).error);
    assert.equal(parseAddressList("10.0.0.0/8", { rejectWholeInternet: true }).error, null);
    // Para a lista de IPs autorizados, /0 é só "todos" e não é um perigo.
    assert.equal(parseAddressList("0.0.0.0/0").error, null);
  });
});

describe("IP real do cliente atrás de proxy", () => {
  const proxies = lista("127.0.0.1, 10.0.0.0/8");
  const resolver = (socketAddress, headers = {}) => resolveClient({ socketAddress, headers, trustedProxies: proxies });

  it("sem proxy confiável, o IP é o do socket e o cabeçalho não vale nada", () => {
    const r = resolveClient({ socketAddress: "::ffff:1.2.3.4", headers: { "x-forwarded-for": "9.9.9.9" }, trustedProxies: null });
    assert.equal(r.address, "1.2.3.4");
    assert.equal(r.viaProxy, false);
  });

  it("de um socket que não é proxy confiável, o cabeçalho é ignorado", () => {
    const r = resolver("8.8.8.8", { "x-forwarded-for": "127.0.0.1" });
    assert.equal(r.address, "8.8.8.8");
    assert.equal(r.viaProxy, false);
  });

  it("do proxy confiável, vale o primeiro endereço da direita que não é proxy", () => {
    assert.equal(resolver("127.0.0.1", { "x-forwarded-for": "203.0.113.9" }).address, "203.0.113.9");
    assert.equal(resolver("127.0.0.1", { "x-forwarded-for": "203.0.113.9, 10.1.1.1" }).address, "203.0.113.9");
  });

  it("um IP que o visitante inventa à esquerda não o faz passar por quem ele não é", () => {
    // O visitante manda "127.0.0.1"; o proxy acrescenta o endereço verdadeiro à direita.
    assert.equal(resolver("127.0.0.1", { "x-forwarded-for": "127.0.0.1, 203.0.113.9" }).address, "203.0.113.9");
  });

  it("entrada ilegível na cadeia marca o pedido como inválido", () => {
    const r = resolver("127.0.0.1", { "x-forwarded-for": "não-é-ip" });
    assert.equal(r.invalid, true);
  });

  it("sem X-Forwarded-For, vale o próprio proxy (a máquina falando com ela mesma)", () => {
    const r = resolver("127.0.0.1", {});
    assert.equal(r.address, "127.0.0.1");
  });

  it("lê porta e colchetes no endereço e o X-Forwarded-Proto", () => {
    assert.equal(resolver("127.0.0.1", { "x-forwarded-for": "203.0.113.9:4455" }).address, "203.0.113.9");
    assert.equal(resolver("127.0.0.1", { "x-forwarded-for": "[2001:db8::7]:99" }).address, "2001:db8::7");
    assert.equal(resolver("127.0.0.1", { "x-forwarded-for": "8.8.8.8", "x-forwarded-proto": "https" }).secure, true);
    assert.equal(resolver("127.0.0.1", { "x-forwarded-for": "8.8.8.8", "x-forwarded-proto": "http" }).secure, false);
  });
});

describe("decisão de acesso", () => {
  const base = { remoteAddress: "8.8.8.8", host: "203.0.113.50:3333" };

  it("público é recusado por padrão e aceito com PANEL_ALLOW_EXTERNAL", () => {
    assert.equal(evaluateNetworkAccess(base).reason, "public-address");
    assert.deepEqual(evaluateNetworkAccess({ ...base, allowExternal: true }), { allowed: true });
  });

  it("a lista de IPs estreita nos dois modos; a própria máquina nunca fica de fora", () => {
    const allowedIps = lista("203.0.113.7");
    assert.equal(evaluateNetworkAccess({ ...base, allowExternal: true, allowedIps }).reason, "ip-not-allowed");
    assert.deepEqual(evaluateNetworkAccess({ ...base, remoteAddress: "203.0.113.7", allowExternal: true, allowedIps }), { allowed: true });
    // Rede local com lista: quem não está nela fica de fora.
    assert.equal(
      evaluateNetworkAccess({ remoteAddress: "192.168.1.9", host: "192.168.1.5:3333", allowedIps }).reason,
      "ip-not-allowed",
    );
    assert.deepEqual(
      evaluateNetworkAccess({ remoteAddress: "127.0.0.1", host: "localhost:3333", allowedIps }),
      { allowed: true },
    );
  });

  it("um domínio só passa no Host se estiver em LAN_ALLOWED_HOSTS", () => {
    const dominio = { ...base, host: "painel.exemplo.com.br", allowExternal: true };
    assert.equal(evaluateNetworkAccess(dominio).reason, "invalid-host");
    assert.deepEqual(evaluateNetworkAccess({ ...dominio, allowedHosts: ["painel.exemplo.com.br"] }), { allowed: true });
  });

  it("IP público no Host só vale com o acesso externo ligado", () => {
    assert.equal(isAllowedLocalHost("203.0.113.50:3333"), false);
    assert.equal(isAllowedLocalHost("203.0.113.50:3333", [], { allowAnyIp: true }), true);
  });

  it("encaminhamento só vale vindo de proxy confiável", () => {
    const ctx = { ...base, allowExternal: true, hasForwardingHeaders: true };
    assert.equal(evaluateNetworkAccess(ctx).reason, "forwarded-request");
    assert.deepEqual(evaluateNetworkAccess({ ...ctx, viaTrustedProxy: true }), { allowed: true });
    assert.equal(evaluateNetworkAccess({ ...ctx, viaTrustedProxy: true, invalidForwarding: true }).reason, "forwarded-request");
  });

  it("endereço desconhecido nunca passa", () => {
    assert.equal(evaluateNetworkAccess({ remoteAddress: undefined, host: "localhost", allowExternal: true }).allowed, false);
    assert.equal(evaluateNetworkAccess({ remoteAddress: "não-ip", host: "localhost", allowExternal: true }).allowed, false);
  });

  it("administrar chaves de fora da rede local exige a chave mestra e o acesso externo ligado", () => {
    assert.equal(canAdministerAccessKeys({ remoteAddress: "8.8.8.8", isAdmin: true }), false);
    assert.equal(canAdministerAccessKeys({ remoteAddress: "8.8.8.8", isAdmin: true, allowExternal: true }), true);
    assert.equal(canAdministerAccessKeys({ remoteAddress: "8.8.8.8", isAdmin: false, allowExternal: true }), false);
    assert.equal(canAdministerAccessKeys({ remoteAddress: undefined, isAdmin: true, allowExternal: true }), false);
  });
});

/** Pedido com o Host e os cabeçalhos que se quiser (o `fetch` não deixa trocar o Host). */
const pedir = (port, { path: caminho = "/api/me", method = "GET", headers = {} } = {}) =>
  new Promise((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port, path: caminho, method, headers }, (res) => {
      let corpo = "";
      res.on("data", (parte) => (corpo += parte));
      res.on("end", () => resolve({ status: res.statusCode, corpo, headers: res.headers }));
    });
    req.on("error", reject);
    req.end();
  });

const subir = async (network) => {
  const server = await new Promise((resolve) => {
    const s = createApp({ network }).listen(0, "127.0.0.1", () => resolve(s));
  });
  return { port: server.address().port, parar: () => new Promise((r) => server.close(r)) };
};

const comChave = { Authorization: `Bearer ${MASTER_KEY}` };

describe("API — o desvio por maiúsculas", () => {
  let api;
  before(async () => {
    resetRuntimeConfig();
    api = await subir({});
  });
  after(() => api.parar());

  it("/api e /API respondem igual: sem chave, 401 nos dois", async () => {
    for (const caminho of ["/api/me", "/API/me", "/Api/me", "/aPi/access-keys", "/API/settings", "/API/deploy/status"]) {
      const r = await pedir(api.port, { path: caminho });
      assert.equal(r.status, 401, `${caminho}: ${r.corpo.slice(0, 80)}`);
    }
  });

  it("com a chave, a rota certa responde e as variações não escapam da checagem", async () => {
    assert.equal((await pedir(api.port, { path: "/api/me", headers: comChave })).status, 200);
    // `/API/me` não é uma rota: com a chave ela cai na interface (ou 404), nunca nos dados.
    const r = await pedir(api.port, { path: "/API/me", headers: comChave });
    assert.doesNotMatch(r.corpo, /"permissions"/);
  });
});

describe("API — acesso externo e proxy, de ponta a ponta", () => {
  it("padrão: pedido encaminhado por proxy é recusado", async () => {
    const api = await subir({});
    try {
      const r = await pedir(api.port, { headers: { ...comChave, "X-Forwarded-For": "8.8.8.8" } });
      assert.equal(r.status, 403);
    } finally {
      await api.parar();
    }
  });

  it("proxy confiável sem acesso externo: o visitante público continua de fora", async () => {
    const api = await subir({ trustedProxies: lista("127.0.0.1") });
    try {
      const r = await pedir(api.port, { headers: { ...comChave, "X-Forwarded-For": "8.8.8.8" } });
      assert.equal(r.status, 403);
      assert.match(r.corpo, /rede local/);
    } finally {
      await api.parar();
    }
  });

  it("proxy confiável com acesso externo: sem chave 401, com chave 200", async () => {
    const api = await subir({ allowExternal: true, trustedProxies: lista("127.0.0.1") });
    try {
      const cabecalho = { "X-Forwarded-For": "8.8.8.8" };
      assert.equal((await pedir(api.port, { headers: cabecalho })).status, 401);
      assert.equal((await pedir(api.port, { headers: { ...cabecalho, ...comChave } })).status, 200);
    } finally {
      await api.parar();
    }
  });

  it("quem forja 127.0.0.1 no cabeçalho não ganha os privilégios da máquina", async () => {
    const api = await subir({ allowExternal: true, trustedProxies: lista("127.0.0.1") });
    try {
      // Sem chave nenhuma o painel só atende o loopback; o visitante real é 8.8.8.8.
      const r = await pedir(api.port, { headers: { "X-Forwarded-For": "127.0.0.1, 8.8.8.8" } });
      assert.equal(r.status, 401);
    } finally {
      await api.parar();
    }
  });

  it("lista de IPs: só quem está nela passa, mesmo com a chave certa", async () => {
    const api = await subir({
      allowExternal: true,
      trustedProxies: lista("127.0.0.1"),
      allowedIps: lista("203.0.113.0/24"),
    });
    try {
      const fora = await pedir(api.port, { headers: { ...comChave, "X-Forwarded-For": "198.51.100.1" } });
      assert.equal(fora.status, 403);
      const dentro = await pedir(api.port, { headers: { ...comChave, "X-Forwarded-For": "203.0.113.77" } });
      assert.equal(dentro.status, 200);
    } finally {
      await api.parar();
    }
  });

  it("domínio de fora só com o Host na lista", async () => {
    const semLista = await subir({ allowExternal: true, trustedProxies: lista("127.0.0.1") });
    const comLista = await subir({ allowExternal: true, trustedProxies: lista("127.0.0.1"), allowedHosts: ["painel.exemplo.com.br"] });
    try {
      const cab = { ...comChave, Host: "painel.exemplo.com.br", "X-Forwarded-For": "8.8.8.8" };
      assert.equal((await pedir(semLista.port, { headers: cab })).status, 403);
      assert.equal((await pedir(comLista.port, { headers: cab })).status, 200);
    } finally {
      await semLista.parar();
      await comLista.parar();
    }
  });

  it("o cookie ganha Secure (e o HSTS sai) só quando a conexão é HTTPS", async () => {
    const api = await subir({ allowExternal: true, trustedProxies: lista("127.0.0.1") });
    try {
      const entrar = (extra) =>
        pedir(api.port, { path: "/api/session", method: "POST", headers: { ...comChave, "X-Forwarded-For": "8.8.8.8", ...extra } });
      const https = await entrar({ "X-Forwarded-Proto": "https" });
      assert.equal(https.status, 200);
      assert.match(String(https.headers["set-cookie"]), /;\s*Secure/i);
      assert.match(String(https.headers["strict-transport-security"]), /max-age=/);

      const http1 = await entrar({});
      assert.doesNotMatch(String(http1.headers["set-cookie"]), /Secure/i);
      assert.equal(http1.headers["strict-transport-security"], undefined);
    } finally {
      await api.parar();
    }
  });

  it("o bloqueio por tentativas é por IP real: errar a chave de um não trava o outro", async () => {
    const api = await subir({ allowExternal: true, trustedProxies: lista("127.0.0.1") });
    try {
      const como = (ip, chave) => pedir(api.port, { headers: { Authorization: `Bearer ${chave}`, "X-Forwarded-For": ip } });
      for (let i = 0; i < 6; i += 1) await como("198.51.100.1", "errada");
      assert.equal((await como("198.51.100.1", "errada")).status, 429);
      assert.equal((await como("203.0.113.5", MASTER_KEY)).status, 200);
    } finally {
      await api.parar();
    }
  });
});

describe("configuração sensível: só a chave do administrador", () => {
  let api;
  let chavePessoal;
  before(async () => {
    resetRuntimeConfig();
    const { createAccessUser } = await import("../store/access-users.js");
    ({ key: chavePessoal } = await createAccessUser("Fulana", ["configurar", "publicar"]));
    api = await subir({});
  });
  after(() => api.parar());

  // Só caminhos de recusa: uma gravação bem-sucedida tocaria no `.env` de verdade.
  const enviar = (caminho, corpo, chave) =>
    new Promise((resolve, reject) => {
      const dados = JSON.stringify(corpo);
      const req = http.request(
        {
          host: "127.0.0.1",
          port: api.port,
          path: caminho,
          method: caminho === "/api/settings" ? "PUT" : "POST",
          headers: { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(dados), Authorization: `Bearer ${chave}` },
        },
        (res) => {
          let texto = "";
          res.on("data", (parte) => (texto += parte));
          res.on("end", () => resolve({ status: res.statusCode, texto }));
        },
      );
      req.on("error", reject);
      req.end(dados);
    });

  it("quem só tem `configurar` não troca a chave do administrador, a rede nem os programas lançados", async () => {
    for (const updates of [
      { PANEL_ACCESS_TOKEN: "x".repeat(30) },
      { SERVER_HOST: "0.0.0.0" },
      { PANEL_ALLOW_EXTERNAL: "1" },
      { PANEL_TRUST_PROXY: "127.0.0.1" },
      { CLAUDE_BIN: "C:/Users/Fulana/Downloads/claude.exe" },
    ]) {
      const r = await enviar("/api/settings", { updates }, chavePessoal);
      assert.equal(r.status, 403, JSON.stringify(updates));
      assert.match(r.texto, /Só a chave do administrador/);
    }
  });

  it("a rota antiga do Deploy também não deixa trocar a chave do administrador", async () => {
    const r = await enviar("/api/deploy/config", { panelAccessToken: "y".repeat(30) }, chavePessoal);
    assert.equal(r.status, 403);
    assert.match(r.texto, /Só a chave do administrador/);
  });
});

describe("sessões", () => {
  it("uma chave não acumula sessões sem limite: passando de 20, as mais antigas caem", async () => {
    const { createSession, readSession, countSessions, resetSessions } = await import("./access.js");
    resetSessions();
    const ids = Array.from({ length: 25 }, () => createSession("usuario-teste"));
    assert.equal(countSessions(), 20);
    assert.equal(readSession(ids[0]), null, "a mais antiga caiu");
    assert.ok(readSession(ids[24]), "a mais nova segue valendo");
    // O teto é por chave: a de outra pessoa não é afetada.
    const outra = createSession("outra-pessoa");
    assert.ok(readSession(outra));
    resetSessions();
  });
});
