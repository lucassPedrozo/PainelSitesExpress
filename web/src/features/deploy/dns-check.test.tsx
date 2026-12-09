import { QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { DnsReport } from "@/lib/api/deploy";

/**
 * O aviso de DNS no formulário de publicação, renderizado: consulta o domínio
 * digitado (sem `www.`), mostra o veredito e reconsulta sem cache no botão.
 */

const checkDns = vi.fn();

vi.mock("@/lib/api/deploy", async (original) => {
  const real = await original<typeof import("@/lib/api/deploy")>();
  return { ...real, deployApi: { ...real.deployApi, checkDns: (...args: unknown[]) => checkDns(...args) } };
});

const { createQueryClient } = await import("@/lib/query");
const { DnsCheck } = await import("./dns-check");

// IPs de documentação (RFC 5737): nada aqui é servidor de verdade.
const ALFA = { name: "Alfa", ip: "203.0.113.10" };
const relatorio = (patch: Partial<DnsReport> = {}): DnsReport => ({
  domain: "aurora.eng.br",
  checkedAt: "2026-10-20T12:00:00.000Z",
  status: "apontado",
  server: ALFA,
  zone: { name: "aurora.eng.br", nameservers: ["ana.ns.cloudflare.com"], provider: "Cloudflare", hostedOn: null },
  records: [
    { host: "aurora.eng.br", cname: null, ips: [ALFA.ip], ipv6: [] },
    { host: "www.aurora.eng.br", cname: null, ips: [ALFA.ip], ipv6: [] },
  ],
  servers: [ALFA, { name: "Beta", ip: "203.0.113.20" }],
  ...patch,
});

const montar = (domain: string) =>
  render(
    <QueryClientProvider client={createQueryClient()}>
      <DnsCheck domain={domain} ftpServer="" />
    </QueryClientProvider>,
  );

beforeEach(() => checkDns.mockReset());

describe("DnsCheck", () => {
  it("domínio já apontado: diz que basta o FTP", async () => {
    checkDns.mockResolvedValue(relatorio());
    montar(" www.Aurora.eng.br ");
    expect(await screen.findByText("Já aponta para o Alfa")).toBeTruthy();
    expect(screen.getByText("Basta preencher as credenciais FTP e publicar.")).toBeTruthy();
    expect(checkDns).toHaveBeenCalledWith("aurora.eng.br");
  });

  it("domínio em outro servidor: pede o apontamento, e reconsulta sem cache", async () => {
    checkDns.mockResolvedValue(
      relatorio({ status: "outro-servidor", server: null, records: [{ host: "aurora.eng.br", cname: null, ips: ["192.0.2.50"], ipv6: [] }] }),
    );
    montar("aurora.eng.br");
    expect(await screen.findByText("Aponta para outro servidor (192.0.2.50)")).toBeTruthy();
    expect(screen.getByText(/A zona DNS está na Cloudflare/)).toBeTruthy();

    checkDns.mockResolvedValue(relatorio());
    await userEvent.click(screen.getByRole("button", { name: /Conferir de novo/ }));
    await waitFor(() => expect(screen.getByText("Já aponta para o Alfa")).toBeTruthy());
    expect(checkDns).toHaveBeenLastCalledWith("aurora.eng.br", true);
  });

  it("sem domínio válido, não consulta nem mostra nada", () => {
    const { container } = montar("https://aurora");
    expect(container.textContent).toBe("");
    expect(checkDns).not.toHaveBeenCalled();
  });
});
