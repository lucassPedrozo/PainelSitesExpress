import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CircleAlert, CircleCheck, Globe, Info, Loader2, RefreshCw, TriangleAlert } from "lucide-react";
import { DOMAIN_PATTERN } from "@shared/deploy-rules.js";
import { deployApi, type DnsReport } from "@/lib/api/deploy";
import { queryKeys } from "@/lib/query";
import { Alert, AlertAction, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { errorMessage } from "./error-message";
import { dnsVerdict } from "./dns-verdict";

/** Espera a pessoa parar de digitar antes de consultar. */
const DEBOUNCE_MS = 700;

const ICONS = {
  success: CircleCheck,
  warning: TriangleAlert,
  info: Info,
  destructive: CircleAlert,
};

const normalize = (domain: string) => domain.trim().toLowerCase().replace(/^www\./, "");

/** Os registros que a zona tem hoje, para quem vai fazer o apontamento. */
function Records({ report }: { report: DnsReport }) {
  return (
    <details className="mt-1.5 text-xs text-muted-foreground">
      <summary className="cursor-pointer select-none hover:text-foreground">O que o DNS diz agora</summary>
      <dl className="mt-1.5 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 break-all">
        {report.zone && (
          <>
            <dt>Zona</dt>
            <dd>
              {report.zone.name} · {report.zone.nameservers.join(", ")}
            </dd>
          </>
        )}
        {report.records.map((record) => (
          <div key={record.host} className="contents">
            <dt>{record.host}</dt>
            <dd>
              {record.cname && <>CNAME {record.cname} → </>}
              {record.ips.length ? record.ips.join(", ") : "sem registro A"}
              {record.ipv6.length > 0 && <> · IPv6 {record.ipv6.join(", ")}</>}
            </dd>
          </div>
        ))}
      </dl>
    </details>
  );
}

/**
 * Para onde o domínio da publicação aponta hoje. Se já cai num servidor da
 * Joinvix, basta o FTP; se não, a pessoa vê que falta o apontamento e onde
 * fazê-lo — antes de publicar num servidor que o domínio não alcança.
 */
export function DnsCheck({ domain, ftpServer }: { domain: string; ftpServer: string }) {
  const queryClient = useQueryClient();
  const [typed, setTyped] = useState(() => normalize(domain));
  const [refreshing, setRefreshing] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => setTyped(normalize(domain)), DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [domain]);

  const valid = DOMAIN_PATTERN.test(typed) && /\.[a-z]{2,}$/.test(typed);
  const dns = useQuery({
    queryKey: queryKeys.domainDns(typed),
    queryFn: () => deployApi.checkDns(typed),
    enabled: valid,
    staleTime: 60_000,
    retry: false,
  });

  if (!valid) return null;

  const refresh = async () => {
    setRefreshing(true);
    try {
      queryClient.setQueryData(queryKeys.domainDns(typed), await deployApi.checkDns(typed, true));
    } catch {
      await dns.refetch();
    } finally {
      setRefreshing(false);
    }
  };

  if (dns.isPending) {
    return (
      <p className="flex items-center gap-1.5 text-xs text-muted-foreground" role="status">
        <Loader2 className="size-3 animate-spin" aria-hidden />
        Conferindo o DNS de {typed}…
      </p>
    );
  }

  if (dns.isError) {
    return (
      <Alert variant="warning">
        <Globe />
        <AlertTitle>Não deu para conferir o DNS</AlertTitle>
        <AlertDescription>
          <p>{errorMessage(dns.error)}</p>
          <Button type="button" variant="outline" size="xs" className="mt-1.5" onClick={() => void dns.refetch()}>
            <RefreshCw /> Tentar de novo
          </Button>
        </AlertDescription>
      </Alert>
    );
  }

  const report = dns.data;
  const verdict = dnsVerdict(report, ftpServer);
  const Icon = ICONS[verdict.tone];

  // O botão com rótulo vai embaixo do texto no celular e para o canto a partir
  // de `sm`, como em `NoticeWithAction`: no canto, em tela estreita, cobriria o título.
  return (
    <Alert
      variant={verdict.tone}
      role="status"
      className="has-data-[slot=alert-action]:pr-2.5 sm:has-data-[slot=alert-action]:pr-36"
    >
      <Icon />
      <AlertTitle>{verdict.title}</AlertTitle>
      <AlertDescription>
        <p>{verdict.action}</p>
        {verdict.notes.map((note) => (
          <p key={note}>{note}</p>
        ))}
        {report.zone && <Records report={report} />}
      </AlertDescription>
      <AlertAction className="static col-start-2 mt-1.5 justify-self-start sm:absolute sm:top-2 sm:right-2 sm:mt-0">
        <Button
          type="button"
          variant="ghost"
          size="xs"
          disabled={refreshing}
          onClick={() => void refresh()}
          title={`Consultado às ${new Date(report.checkedAt).toLocaleTimeString("pt-BR")}`}
        >
          <RefreshCw className={refreshing ? "animate-spin" : undefined} />
          Conferir de novo
        </Button>
      </AlertAction>
    </Alert>
  );
}
