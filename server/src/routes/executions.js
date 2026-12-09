import { Router } from "express";
import { servicoClaude } from "../engines/claude/service.js";
import { activeExecutions, executionHistory, MAX_HISTORY } from "../executions/build.js";
import { listClaudeRuns } from "../store/claude.js";
import { listGenerations } from "../store/generations.js";
import { listPublications } from "../store/publications.js";
import { listRunHistory } from "../store/run-history.js";

/** Rotas /api/executions: o que roda agora e o que terminou por último. */
export const executionsRouter = Router();

/** Sem `limit`, a tela pede o bastante para uma página. */
const DEFAULT_LIMIT = 60;

/**
 * Só lê o que o painel já sabe — o banco e a fila do Claude. Não consulta o
 * GitHub: quem relê as execuções são os acompanhamentos de cada publicação
 * e de cada área, e a tela pode repetir a consulta a cada poucos segundos.
 */
executionsRouter.get("/executions", async (req, res) => {
  const pedido = Number(req.query.limit);
  const limit = Number.isFinite(pedido) && pedido > 0 ? Math.min(Math.floor(pedido), MAX_HISTORY) : DEFAULT_LIMIT;

  const [publications, generations, claude, runHistory, claudeRuns] = await Promise.all([
    listPublications(),
    listGenerations(),
    // Sem o motor (pacote ausente, fila sem subir), o resto da tela continua valendo.
    servicoClaude()
      .estado()
      .catch((/** @type {any} */ err) => {
        console.warn("[execuções] fila do Claude:", err?.message ?? err);
        return null;
      }),
    listRunHistory(),
    listClaudeRuns(),
  ]);

  res.json({
    active: activeExecutions({ publications, generations, claudeQueue: claude?.queue ?? null }),
    /** A fila voltou pausada de um reinício: nada do Claude roda até alguém retomar. */
    claudePaused: claude?.queue?.paused === true,
    history: executionHistory({ runHistory, claudeRuns, limit }),
    checkedAt: new Date().toISOString(),
  });
});
