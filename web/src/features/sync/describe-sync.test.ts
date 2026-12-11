import { describe, expect, it } from "vitest";
import type { SyncResult } from "@/lib/api";
import { describeSync } from "./describe-sync";

const resultado = (parcial: Partial<SyncResult>): SyncResult => ({
  ok: true,
  iniciadoEm: "2026-12-11T10:00:00Z",
  terminadoEm: "2026-12-11T10:00:05Z",
  por: null,
  projetosRecebidos: 0,
  projetosEnviados: 0,
  projetosExcluidos: 0,
  arquivosRecebidos: 0,
  arquivosEnviados: 0,
  arquivosExcluidos: 0,
  conflitos: 0,
  ignorados: [],
  ...parcial,
});

describe("describeSync", () => {
  it("não diz nada quando nada mudou", () => {
    expect(describeSync(resultado({}))).toBeNull();
  });

  it("conta o que veio do outro PC e o que foi enviado, no singular e no plural", () => {
    expect(describeSync(resultado({ projetosRecebidos: 1, arquivosRecebidos: 12 }))).toBe(
      "1 projeto novo do outro PC, 12 arquivos recebidos",
    );
    expect(describeSync(resultado({ projetosRecebidos: 3, arquivosEnviados: 1, projetosExcluidos: 2 }))).toBe(
      "3 projetos novos do outro PC, 2 projetos excluídos, 1 arquivo enviado",
    );
  });
});
