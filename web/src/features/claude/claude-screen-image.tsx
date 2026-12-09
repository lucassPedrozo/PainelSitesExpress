import { useEffect, useRef, useState, type CSSProperties } from "react";
import { Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * Uma tela do site do Claude. Enquanto o site é gerado, o motor fotografa de
 * novo, e uma imagem pode sumir por um instante (um build novo apaga as telas
 * do anterior) bem quando a tela a pede. Um `<img>` que falhou não tenta de
 * novo sozinho — ficava o ícone de imagem quebrada até a página recarregar.
 * Aqui ela tenta outra vez, com espera crescente, e enquanto não chega mostra
 * que está carregando; só depois de várias tentativas diz que não está lá.
 *
 * Um endereço novo (outra versão da imagem) recomeça do zero.
 */

/** Quantas vezes tentar de novo, e a espera antes da primeira (cresce a cada uma). */
const TENTATIVAS = 6;
const ESPERA_MS = 1500;

type Props = {
  src: string;
  alt: string;
  className?: string;
  style?: CSSProperties;
  loading?: "lazy" | "eager";
};

export function ClaudeScreenImage(props: Props) {
  return <Tentativas key={props.src} {...props} />;
}

function Tentativas({ src, alt, className, style, loading }: Props) {
  const [tentativa, setTentativa] = useState(0);
  const [estado, setEstado] = useState<"carregando" | "pronta" | "falhou">("carregando");
  const espera = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(espera.current), []);

  const falhou = () => {
    if (tentativa >= TENTATIVAS) return setEstado("falhou");
    espera.current = window.setTimeout(() => setTentativa((atual) => atual + 1), ESPERA_MS * (tentativa + 1));
  };
  // A tentativa entra no endereço: o navegador não repete a resposta que falhou.
  const endereco = tentativa ? `${src}${src.includes("?") ? "&" : "?"}r=${tentativa}` : src;

  return (
    <span className={cn("relative block", estado !== "pronta" && "min-h-24")}>
      <img
        src={endereco}
        alt={alt}
        loading={loading}
        style={style}
        onLoad={() => setEstado("pronta")}
        onError={falhou}
        className={cn(className, estado !== "pronta" && "invisible")}
      />
      {estado !== "pronta" && (
        <span className="absolute inset-0 grid place-items-center rounded-[inherit] bg-muted/40 text-2xs text-muted-foreground">
          {estado === "carregando" ? (
            <Loader2 className="size-4 animate-spin motion-reduce:animate-none" aria-label="Carregando a tela" />
          ) : (
            "Tela indisponível"
          )}
        </span>
      )}
    </span>
  );
}
