import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { checkDomainDns, parseHostingServers } from "./dns-check.js";

// IPs de documentação (RFC 5737): nada aqui é servidor de verdade.
const SERVERS = [
  { name: "Alfa", ip: "203.0.113.10" },
  { name: "Beta", ip: "203.0.113.20" },
];

const naoExiste = () => Object.assign(new Error("sem registro"), { code: "ENODATA" });

/**
 * Um DNS de mentira. `sistema` responde como o resolvedor da máquina (com
 * cache); `zona`, como os servidores NS — quando a pergunta vai a eles.
 */
function dnsFalso({ sistema, zona = sistema, foraDoAr = false, inexistentes = [] }) {
  const responder = (dados, tipo, nome) => {
    if (foraDoAr) return Promise.reject(Object.assign(new Error("timeout"), { code: "ETIMEOUT" }));
    if (inexistentes.includes(nome)) return Promise.reject(Object.assign(new Error("nxdomain"), { code: "ENOTFOUND" }));
    const valor = dados[tipo]?.[nome];
    return valor ? Promise.resolve(valor) : Promise.reject(naoExiste());
  };
  return (servidores) => {
    const dados = servidores ? zona : sistema;
    return /** @type {any} */ ({
      resolveNs: (nome) => responder(dados, "ns", nome),
      resolve4: (nome) => responder(dados, "a", nome),
      resolve6: (nome) => responder(dados, "aaaa", nome),
      resolveCname: (nome) => responder(dados, "cname", nome),
    });
  };
}

const NS_CLOUDFLARE = { "aurora.eng.br": ["ana.ns.cloudflare.com", "bob.ns.cloudflare.com"] };
const IPS_DOS_NS = { "ana.ns.cloudflare.com": ["198.51.100.1"], "bob.ns.cloudflare.com": ["198.51.100.2"] };

describe("parseHostingServers", () => {
  it("lê Nome=IP separados por vírgula e recusa o resto", () => {
    assert.deepEqual(parseHostingServers("Alfa=203.0.113.10, Beta = 203.0.113.20").servers, SERVERS);
    assert.deepEqual(parseHostingServers("").servers, []);
    assert.match(parseHostingServers("Alfa=203.0.113.300").error ?? "", /Nome=IP/);
    assert.match(parseHostingServers("203.0.113.10").error ?? "", /Nome=IP/);
  });
});

describe("checkDomainDns", () => {
  it("raiz e www no mesmo servidor: apontado, com a zona reconhecida", async () => {
    const report = await checkDomainDns({
      domain: "aurora.eng.br",
      servers: SERVERS,
      createResolver: dnsFalso({
        sistema: {
          ns: NS_CLOUDFLARE,
          a: { ...IPS_DOS_NS, "aurora.eng.br": ["203.0.113.10"] },
          cname: { "www.aurora.eng.br": ["aurora.eng.br"] },
        },
      }),
    });
    assert.equal(report.status, "apontado");
    assert.deepEqual(report.server, SERVERS[0]);
    assert.equal(report.zone?.provider, "Cloudflare");
    assert.deepEqual(report.records[1], { host: "www.aurora.eng.br", cname: "aurora.eng.br", ips: ["203.0.113.10"], ipv6: [] });
  });

  it("vale o que a zona diz, e não o cache da máquina", async () => {
    const report = await checkDomainDns({
      domain: "aurora.eng.br",
      servers: SERVERS,
      createResolver: dnsFalso({
        sistema: { ns: NS_CLOUDFLARE, a: { ...IPS_DOS_NS, "aurora.eng.br": ["192.0.2.50"] } },
        zona: { a: { "aurora.eng.br": ["203.0.113.20"], "www.aurora.eng.br": ["203.0.113.20"] } },
      }),
    });
    assert.equal(report.status, "apontado");
    assert.equal(report.server?.name, "Beta");
  });

  it("outro servidor, só a raiz, sem registro e proxy da Cloudflare", async () => {
    const com = (a) =>
      checkDomainDns({
        domain: "aurora.eng.br",
        servers: SERVERS,
        createResolver: dnsFalso({ sistema: { ns: NS_CLOUDFLARE, a: { ...IPS_DOS_NS, ...a } } }),
      });
    assert.equal((await com({ "aurora.eng.br": ["192.0.2.50"] })).status, "outro-servidor");
    const parcial = await com({ "aurora.eng.br": ["203.0.113.10"], "www.aurora.eng.br": ["192.0.2.50"] });
    assert.deepEqual([parcial.status, parcial.server?.name], ["parcial", "Alfa"]);
    assert.equal((await com({})).status, "sem-registro");
    assert.equal((await com({ "aurora.eng.br": ["104.21.3.4", "172.67.1.2"] })).status, "proxy");
  });

  it("acha a zona subindo pelo nome, e diz quando ela está num dos nossos servidores", async () => {
    const report = await checkDomainDns({
      domain: "loja.aurora.eng.br",
      servers: SERVERS,
      createResolver: dnsFalso({
        sistema: {
          ns: { "aurora.eng.br": ["ns1.alfa.exemplo.com.br"] },
          a: { "ns1.alfa.exemplo.com.br": ["203.0.113.10"], "loja.aurora.eng.br": ["203.0.113.10"] },
        },
      }),
    });
    assert.equal(report.zone?.name, "aurora.eng.br");
    assert.deepEqual(report.zone?.hostedOn, SERVERS[0]);
    assert.equal(report.zone?.provider, null);
    assert.equal(report.status, "apontado", "www sem registro não impede: a tela avisa à parte");
  });

  it("domínio sem DNS e DNS fora do ar", async () => {
    const semZona = await checkDomainDns({ domain: "aurora.eng.br", servers: SERVERS, createResolver: dnsFalso({ sistema: {} }) });
    assert.deepEqual([semZona.status, semZona.zone, semZona.records], ["sem-zona", null, []]);
    // Não registrado: o nome não existe, e a busca não sobe até a zona do sufixo.
    const naoRegistrado = await checkDomainDns({
      domain: "aurora.eng.br",
      servers: SERVERS,
      createResolver: dnsFalso({ sistema: { ns: { "eng.br": ["a.dns.br"] } }, inexistentes: ["aurora.eng.br"] }),
    });
    assert.equal(naoRegistrado.status, "sem-zona");
    await assert.rejects(
      checkDomainDns({ domain: "aurora.eng.br", servers: SERVERS, createResolver: dnsFalso({ sistema: {}, foraDoAr: true }) }),
      /timeout/,
    );
  });
});
