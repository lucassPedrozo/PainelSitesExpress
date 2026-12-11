import { Router } from "express";
import { httpError } from "../http.js";
import { requirePermission } from "../security/permissions.js";
import { situacao, situacaoDaConfiguracao, sincronizador } from "../sync/index.js";

/**
 * A sincronização dos projetos do painel entre PCs (`sync/`): o estado dela e o
 * botão "Sincronizar agora".
 */
export const syncRouter = Router();

syncRouter.get("/sync", async (_req, res) => {
  res.json(await situacao());
});

syncRouter.post("/sync", requirePermission("organizar"), async (req, res) => {
  const configuracao = situacaoDaConfiguracao();
  if (!configuracao.ligada) throw httpError(409, configuracao.motivo ?? "A sincronização não está configurada.");
  try {
    // Só aqui, por um pedido de alguém, o repositório de dados pode ser criado.
    const resultado = await sincronizador().sincronizar({ por: req.identity?.name ?? null, criar: true });
    res.json({ resultado, ...(await situacao()) });
  } catch (erro) {
    // A mensagem é escrita para a tela e o Git já a entrega sem o token.
    throw httpError(502, erro?.message ?? "A sincronização falhou.");
  }
});
