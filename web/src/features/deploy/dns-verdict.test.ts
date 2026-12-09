import { describe, expect, it } from "vitest";
import type { DnsReport } from "@/lib/api/deploy";
import { dnsVerdict } from "./dns-verdict";

// IPs de documentação (RFC 5737): nada aqui é servidor de verdade.
const ALFA = { name: "Alfa", ip: "203.0.113.10" };
const BETA = { name: "Beta", ip: "203.0.113.20" };

const relatorio = (patch: Partial<DnsReport> = {}): DnsReport => ({
  domain: "aurora.eng.br",
  checkedAt: "2026-10-20T12:00:00.000Z",
  status: "apontado",
  server: ALFA,
  zone: { name: "aurora.eng.br", nameservers: ["ana.ns.cloudflare.com"], provider: "Cloudflare", hostedOn: null },
  records: [
    { host: "aurora.eng.br", cname: null, ips: [ALFA.ip], ipv6: [] },
    { host: "www.aurora.eng.br", cname: "aurora.eng.br", ips: [ALFA.ip], ipv6: [] },
  ],
  servers: [ALFA, BETA],
  ...patch,
});

describe("dnsVerdict", () => {
  it("apontado: basta o FTP", () => {
    const verdict = dnsVerdict(relatorio(), "alfa.exemplo.dev.br");
    expect(verdict).toEqual({
      tone: "success",
      title: "Já aponta para o Alfa",
      action: "Basta preencher as credenciais FTP e publicar.",
      notes: [],
    });
  });

  it("apontado, mas com www sem registro e FTP do outro servidor", () => {
    const report = relatorio({
      server: BETA,
      records: [
        { host: "aurora.eng.br", cname: null, ips: [BETA.ip], ipv6: [] },
        { host: "www.aurora.eng.br", cname: null, ips: [], ipv6: [] },
      ],
    });
    const { notes } = dnsVerdict(report, "alfa.exemplo.dev.br");
    expect(notes[0]).toMatch(/www\.aurora\.eng\.br não tem registro/);
    expect(notes[1]).toBe("O servidor FTP está como alfa.exemplo.dev.br, do Alfa, mas o domínio aponta para o Beta.");
    // Um host que não leva nome de servidor nenhum não gera aviso.
    expect(dnsVerdict(report, "ftp.hospedagem.com.br").notes).toHaveLength(1);
  });

  it("outro servidor: diz para onde apontar e onde mexer", () => {
    const verdict = dnsVerdict(
      relatorio({ status: "outro-servidor", server: null, records: [{ host: "aurora.eng.br", cname: null, ips: ["192.0.2.50"], ipv6: [] }] }),
      "",
    );
    expect(verdict.tone).toBe("warning");
    expect(verdict.title).toBe("Aponta para outro servidor (192.0.2.50)");
    expect(verdict.action).toContain("Alfa (203.0.113.10) ou Beta (203.0.113.20)");
    expect(verdict.notes).toEqual(["A zona DNS está na Cloudflare: a mudança é feita no painel de lá, com o acesso do cliente."]);
  });

  it("zona num dos nossos servidores, parcial, sem DNS e sem servidores cadastrados", () => {
    const nossa = relatorio({
      status: "sem-registro",
      server: null,
      zone: { name: "aurora.eng.br", nameservers: ["ns1.alfa"], provider: null, hostedOn: ALFA },
    });
    expect(dnsVerdict(nossa, "").notes).toEqual(["A zona DNS está no Alfa: dá para ajustar os registros no próprio servidor."]);

    const parcial = relatorio({
      status: "parcial",
      records: [
        { host: "aurora.eng.br", cname: null, ips: [ALFA.ip], ipv6: [] },
        { host: "www.aurora.eng.br", cname: null, ips: ["192.0.2.50"], ipv6: [] },
      ],
    });
    expect(dnsVerdict(parcial, "").action).toBe(
      "O www.aurora.eng.br ainda vai para outro lugar: aponte-o também para 203.0.113.10 antes de publicar.",
    );

    expect(dnsVerdict(relatorio({ status: "sem-zona", zone: null, records: [] }), "").tone).toBe("destructive");
    expect(dnsVerdict(relatorio({ servers: [] }), "").title).toBe("Servidores de hospedagem não cadastrados");
  });
});
