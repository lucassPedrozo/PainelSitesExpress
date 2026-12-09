import { describe, expect, it } from "vitest";
import { monthSpend, monthStartOf } from "./month-spend";

const local = (dia: number, hora = 12, mes = 9) => new Date(2026, mes, dia, hora).toISOString();
const HOJE = new Date(2026, 9, 26, 15).getTime();
const COTACAO = { brlPerUsd: 5.5, source: "awesomeapi" as const, at: "2026-10-26T14:00:00.000Z" };

describe("monthSpend", () => {
  it("soma o gasto de todos os projetos por dia do mês, em reais pela cotação, e para hoje", () => {
    const m = monthSpend(
      [
        { at: local(1), costUsd: 2 },
        { at: local(1, 20), costUsd: 1 },
        { at: local(20), costUsd: 4 },
        // Sem gasto (parou antes do fim) não conta execução.
        { at: local(20), costUsd: null },
        // Fora do mês, não entra; à frente do relógio, conta hoje.
        { at: local(30, 12, 8), costUsd: 9 },
        { at: local(28), costUsd: 0.5 },
      ],
      COTACAO,
      HOJE,
    );
    expect(m.days).toHaveLength(31);
    expect(m.label).toBe("Outubro de 2026");
    expect(m.currency).toBe("BRL");
    expect([m.days[0].value, m.days[0].runs]).toEqual([16.5, 2]);
    expect(m.days[19].value).toBe(22);
    expect(m.days[25].value).toBe(2.75);
    expect(m.days[26].value).toBeNull();
    expect([m.totalUsd, m.total, m.runs]).toEqual([7.5, 41.25, 4]);
  });

  it("sem cotação, fica em dólar", () => {
    const m = monthSpend([{ at: local(3), costUsd: 1.25 }], null, HOJE);
    expect([m.currency, m.total, m.days[2].value]).toEqual(["USD", 1.25, 1.25]);
  });

  it("o começo do mês de quem olha", () => {
    expect(monthStartOf(HOJE)).toBe(new Date(2026, 9, 1).getTime());
  });
});
