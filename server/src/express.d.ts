import type { Identity } from "./security/authenticate.js";

/**
 * `req.identity` é preenchido pelo middleware de autenticação. Fica ausente
 * quando o painel não pede chave nenhuma (uso local de dono único).
 */
declare global {
  namespace Express {
    interface Request {
      identity?: Identity;
      /** O IP real de quem pediu, já resolvido pela política de rede (`security/network.js`). */
      clientAddress?: string;
      /** A requisição chegou por HTTPS, direto ou pelo proxy confiável. */
      isSecure?: boolean;
      /** O projeto criado no painel a que o `:id` da rota se refere. */
      localProject?: {
        id: string;
        name: string;
        kind?: string;
        createdAt: string;
        createdBy: string | null;
        /** A cópia fiel de outro site, quando é o caso (`copia/servico.js`). */
        copy?: Record<string, any> | null;
        /** A extração de conteúdo de outro site, quando é o caso (`extracao/servico.js`). */
        extraction?: Record<string, any> | null;
      };
    }
  }
}

export {};
