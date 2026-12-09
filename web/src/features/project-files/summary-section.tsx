import type { ReactNode } from "react";
import { ArrowRight } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";

/** Um bloco do Resumo: título com ícone, uma informação curta ao lado e o atalho à direita. */
export function Section({
  id,
  title,
  icon,
  meta,
  action,
  children,
}: {
  id: string;
  title: string;
  icon: ReactNode;
  /** Uma informação curta ao lado do título: o nome do arquivo, a situação. */
  meta?: ReactNode;
  /** O atalho para o detalhe, à direita. */
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section aria-labelledby={id} className="space-y-3">
      <header className="flex min-h-7 flex-wrap items-center gap-x-2.5 gap-y-1">
        <h3 id={id} className="flex items-center gap-2 text-sm font-semibold [&_svg]:size-4 [&_svg]:text-muted-foreground">
          {icon}
          {title}
        </h3>
        {meta && <div className="min-w-0 text-xs text-muted-foreground">{meta}</div>}
        {action && <div className="ml-auto shrink-0">{action}</div>}
      </header>
      {children}
    </section>
  );
}

/** O atalho de um bloco para a aba com o detalhe. */
export function GoTo({ children, onClick }: { children: ReactNode; onClick: () => void }) {
  return (
    <Button variant="ghost" size="sm" className="-mr-2 text-muted-foreground" onClick={onClick}>
      {children}
      <ArrowRight />
    </Button>
  );
}

export function Item({ label, children, className }: { label: string; children: ReactNode; className?: string }) {
  return (
    <div className={cn("min-w-0", className)}>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="min-w-0">{children}</dd>
    </div>
  );
}
