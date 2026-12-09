import type { DnsReport, HostingServer } from "@/lib/api/deploy";

export type DnsVerdict = {
  tone: "success" | "warning" | "info" | "destructive";
  title: string;
  /** O que fazer agora. */
  action: string;
  /** Avisos que não mudam o veredito (www sem registro, FTP de outro servidor). */
  notes: string[];
};

const listServers = (servers: HostingServer[]) =>
  servers.map((server) => `${server.name} (${server.ip})`).join(" ou ");

/** Onde a pessoa muda o apontamento: no nosso servidor, no provedor reconhecido ou nos NS. */
export function whereToChange(report: DnsReport): string {
  const zone = report.zone;
  if (!zone) return "";
  if (zone.hostedOn) return `A zona DNS está no ${zone.hostedOn.name}: dá para ajustar os registros no próprio servidor.`;
  if (zone.provider) return `A zona DNS está na ${zone.provider}: a mudança é feita no painel de lá, com o acesso do cliente.`;
  return `A zona DNS está em ${zone.nameservers.join(", ")}: a mudança é feita no painel de quem administra esses servidores.`;
}

/**
 * O servidor FTP digitado leva o nome de outro servidor da Joinvix — o
 * domínio aponta para o Sul e o FTP está em `norte.…`. Só compara com
 * nomes conhecidos: um host qualquer não gera aviso.
 */
function ftpMismatch(report: DnsReport, ftpServer: string): string | null {
  const host = ftpServer.trim().toLowerCase();
  const target = report.server;
  if (!host || !target) return null;
  if (host === target.ip || host.includes(target.name.toLowerCase())) return null;
  const other = report.servers.find(
    (server) => server !== target && (host === server.ip || host.includes(server.name.toLowerCase())),
  );
  return other
    ? `O servidor FTP está como ${ftpServer.trim()}, do ${other.name}, mas o domínio aponta para o ${target.name}.`
    : null;
}

/** O que o resultado da consulta quer dizer para quem vai publicar. */
export function dnsVerdict(report: DnsReport, ftpServer: string): DnsVerdict {
  const servers = listServers(report.servers);
  const [root, www] = report.records;
  const where = whereToChange(report);
  const notes: string[] = [];

  if (!report.servers.length) {
    return {
      tone: "info",
      title: "Servidores de hospedagem não cadastrados",
      action: "Cadastre-os em Configurações → GitHub e publicação (Nome=IP) para o painel conferir o apontamento.",
      notes: where ? [where] : [],
    };
  }

  const pointTo = `Aponte o registro A de @ e de www para ${servers}.`;

  switch (report.status) {
    case "apontado": {
      const server = report.server!;
      if (www && !www.ips.length) {
        notes.push(`O www.${report.domain} não tem registro: crie um CNAME de www para ${report.domain} (ou um A para ${server.ip}).`);
      }
      const ftp = ftpMismatch(report, ftpServer);
      if (ftp) notes.push(ftp);
      return {
        tone: "success",
        title: `Já aponta para o ${server.name}`,
        action: "Basta preencher as credenciais FTP e publicar.",
        notes,
      };
    }
    case "parcial": {
      const server = report.server!;
      const rootOk = root?.ips.length && root.ips.every((ip) => ip === server.ip);
      const wrong = rootOk ? `www.${report.domain}` : report.domain;
      const ftp = ftpMismatch(report, ftpServer);
      return {
        tone: "warning",
        title: `Só parte do domínio aponta para o ${server.name}`,
        action: `O ${wrong} ainda vai para outro lugar: aponte-o também para ${server.ip} antes de publicar.`,
        notes: [where, ...(ftp ? [ftp] : [])].filter(Boolean),
      };
    }
    case "proxy":
      return {
        tone: "info",
        title: "Proxy da Cloudflare ligado",
        action: `O DNS mostra os IPs da Cloudflare, não o do servidor. Confira no painel da Cloudflare se @ e www estão com ${servers}.`,
        notes: [],
      };
    case "sem-registro":
      return {
        tone: "warning",
        title: "O domínio ainda não aponta para nenhum servidor",
        action: `A zona não tem registro A na raiz. ${pointTo}`,
        notes: where ? [where] : [],
      };
    case "sem-zona":
      return {
        tone: "destructive",
        title: "O domínio não tem DNS",
        action:
          "Ele não está registrado, venceu ou está sem servidores DNS. Confira no registrador (Registro.br, para .br) antes de apontar.",
        notes: [],
      };
    default:
      return {
        tone: "warning",
        title: `Aponta para outro servidor (${root?.ips.join(", ") ?? "?"})`,
        action: `Antes de publicar é preciso fazer o apontamento. ${pointTo}`,
        notes: where ? [where] : [],
      };
  }
}
