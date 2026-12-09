import { describe, expect, it } from "vitest";
import type { ClaudeUsageEntry } from "@/lib/api";
import { moneyTicks, summarizeUsage } from "./claude-usage";

// Datas no fuso local: o teste vale em qualquer máquina.
const local = (y: number, m: number, d: number, h = 12) => new Date(y, m - 1, d, h).getTime();
const iso = (y: number, m: number, d: number, h = 12) => new Date(local(y, m, d, h)).toISOString();

const entrada = (over: Partial<ClaudeUsageEntry>): ClaudeUsageEntry => ({
  runId: Math.random().toString(36).slice(2),
  at: iso(2026, 10, 7),
  type: "cliente",
  status: "sucesso",
  by: null,
  costUsd: 1,
  tokens: { input: 10, output: 100, cacheRead: 1000, cacheWrite: 200 },
  durationMs: 60_000,
  turns: 5,
  model: "claude-opus-5-5",
  ...over,
});

const AGORA = local(2026, 10, 10, 9);
const COTACAO = { brlPerUsd: 5, source: "awesomeapi" as const, at: iso(2026, 10, 10) };

describe("summarizeUsage — o consumo do Claude no projeto", () => {
  const entradas = [
    entrada({ at: iso(2026, 10, 7, 9), type: "analisar", costUsd: 2 }),
    entrada({ at: iso(2026, 10, 7, 15), type: "cliente", costUsd: 10 }),
    entrada({ at: iso(2026, 10, 8), type: "ajuste", costUsd: 3, tokens: null }),
    entrada({ at: iso(2026, 10, 10, 8), type: "edicao", costUsd: 1 }),
    entrada({ at: iso(2026, 10, 10, 8), type: "edicao", status: "falha", costUsd: 0.5 }),
    entrada({ at: iso(2026, 10, 10, 8), type: "edicao", status: "interrompida", costUsd: null, tokens: null, durationMs: null }),
  ];
  const resumo = summarizeUsage(entradas, COTACAO, AGORA);

  it("o total em dólar e em reais, os tokens e o tempo", () => {
    expect(resumo.runs).toBe(6);
    expect(resumo.usd).toBeCloseTo(16.5);
    expect(resumo.brl).toBeCloseTo(82.5);
    expect(resumo.tokens).toEqual({ total: 4 * 1310, input: 40, output: 400, cacheRead: 4000, cacheWrite: 800 });
    expect(resumo.withoutTokens).toBe(2);
    expect(resumo.durationMs).toBe(5 * 60_000);
    expect(resumo.unfinished).toBe(2);
  });

  it("os ajustes: só os que terminaram bem contam; a média inclui o que falhou, porque gastou", () => {
    expect(resumo.adjustments).toBe(2);
    expect(resumo.adjustmentAvgUsd).toBeCloseTo((3 + 1 + 0.5 + 0) / 4);
  });

  it("por tipo de pedido, do que mais custou para o que menos", () => {
    expect(resumo.byType.map((tipo) => [tipo.label, tipo.runs, tipo.usd])).toEqual([
      ["Site", 1, 10],
      ["Ajuste", 1, 3],
      ["Briefing", 1, 2],
      ["Ajuste no repositório", 3, 1.5],
    ]);
  });

  it("dia a dia, do primeiro dia até hoje, sem pular o dia sem gasto", () => {
    expect(resumo.bucket).toBe("day");
    expect(resumo.buckets.map((dia) => [new Date(dia.at).getDate(), dia.usd, dia.runs])).toEqual([
      [7, 12, 2],
      [8, 3, 1],
      [9, 0, 0],
      [10, 1.5, 3],
    ]);
    expect(resumo.buckets[0].types).toEqual(["Briefing", "Site"]);
    expect(resumo.topDays.map((dia) => new Date(dia.at).getDate())).toEqual([7, 8, 10]);
  });

  it("sem cotação, fica no dólar; sem execução, tudo zerado e o eixo só com hoje", () => {
    expect(summarizeUsage(entradas, null, AGORA).brl).toBeNull();
    const vazio = summarizeUsage([], COTACAO, AGORA);
    expect([vazio.runs, vazio.usd, vazio.adjustmentAvgUsd, vazio.first, vazio.topDays]).toEqual([0, 0, null, null, []]);
    expect(vazio.buckets).toHaveLength(1);
  });

  it("um projeto longo conta por semana, a partir da segunda-feira; os dias de maior gasto continuam sendo dias", () => {
    const longo = summarizeUsage(
      [
        entrada({ at: iso(2026, 7, 1), costUsd: 4 }), // quarta-feira
        entrada({ at: iso(2026, 7, 2), costUsd: 6 }),
        entrada({ at: iso(2026, 10, 9), costUsd: 1 }),
      ],
      COTACAO,
      AGORA,
    );
    expect(longo.bucket).toBe("week");
    expect(new Date(longo.buckets[0].at).getDay()).toBe(1);
    expect(longo.buckets[0].usd).toBe(10);
    expect(longo.buckets.at(-1)!.usd).toBe(1);
    expect(longo.topDays.map((dia) => [new Date(dia.at).getDate(), dia.usd])).toEqual([
      [2, 6],
      [1, 4],
      [9, 1],
    ]);
  });
});

describe("moneyTicks — o eixo do dinheiro", () => {
  it("do zero a um teto redondo", () => {
    expect(moneyTicks(10)).toEqual([0, 2.5, 5, 7.5, 10]);
    expect(moneyTicks(11)).toEqual([0, 5, 10, 15]);
    expect(moneyTicks(0.8)).toEqual([0, 0.2, 0.4, 0.6, 0.8]);
    expect(moneyTicks(173)).toEqual([0, 50, 100, 150, 200]);
    expect(moneyTicks(0)).toEqual([0, 1]);
  });
});
