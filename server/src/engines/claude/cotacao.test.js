import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { cotacaoFixa, criarCotacao } from "./cotacao.js";
import { resultadoNoFimDoStream, tokensDoResultado } from "./stream.js";

const resposta = (bid, ok = true) => ({
  ok,
  status: ok ? 200 : 503,
  json: async () => ({ USDBRL: { bid: String(bid), timestamp: "1792772317" } }),
});

const calado = async (fn) => {
  const { warn } = console;
  console.warn = () => {};
  try {
    return await fn();
  } finally {
    console.warn = warn;
  }
};

describe("cotação do dólar", () => {
  it("o valor das Configurações aceita vírgula e recusa o implausível", () => {
    assert.equal(cotacaoFixa("5,40"), 5.4);
    assert.equal(cotacaoFixa(" 5.1 "), 5.1);
    assert.equal(cotacaoFixa(""), null);
    assert.equal(cotacaoFixa("540"), null);
    assert.equal(cotacaoFixa("abc"), null);
  });

  it("com valor fixo, não busca nada", async () => {
    let buscas = 0;
    const cotacao = criarCotacao({
      fixa: () => "5,25",
      fetchImpl: async () => {
        buscas += 1;
        return resposta(9);
      },
    });
    assert.deepEqual({ ...(await cotacao()), at: null }, { brlPerUsd: 5.25, source: "settings", at: null });
    assert.equal(buscas, 0);
  });

  it("sem valor fixo, busca a cotação e a guarda por uma hora", async () => {
    let agora = 0;
    let buscas = 0;
    let valor = 5.03;
    const cotacao = criarCotacao({
      fixa: () => "",
      agora: () => agora,
      fetchImpl: async () => {
        buscas += 1;
        return resposta(valor);
      },
    });
    const [a, b] = await Promise.all([cotacao(), cotacao()]);
    assert.deepEqual(a, { brlPerUsd: 5.03, source: "awesomeapi", at: new Date(1792772317_000).toISOString() });
    assert.deepEqual(b, a);
    assert.equal(buscas, 1, "quem chega durante a busca espera a mesma");

    valor = 5.5;
    agora = 59 * 60_000;
    assert.equal((await cotacao()).brlPerUsd, 5.03);
    agora = 61 * 60_000;
    assert.equal((await cotacao()).brlPerUsd, 5.5);
    assert.equal(buscas, 2);
  });

  it("quando a busca falha, fica a última boa; sem nenhuma, não há cotação", () =>
    calado(async () => {
      let agora = 0;
      let falhar = true;
      let buscas = 0;
      const cotacao = criarCotacao({
        fixa: () => "",
        agora: () => agora,
        fetchImpl: async () => {
          buscas += 1;
          return falhar ? resposta(0, false) : resposta(5.1);
        },
      });
      assert.equal(await cotacao(), null);
      // Logo depois da falha, não tenta de novo a cada pedido.
      falhar = false;
      assert.equal(await cotacao(), null);
      assert.equal(buscas, 1);
      agora = 31 * 60_000;
      assert.equal((await cotacao()).brlPerUsd, 5.1);

      falhar = true;
      agora += 2 * 60 * 60_000;
      assert.equal((await cotacao()).brlPerUsd, 5.1, "a última boa continua valendo");
    }));
});

describe("tokens do stream", () => {
  const result = {
    type: "result",
    total_cost_usd: 0.89,
    usage: { input_tokens: 22, output_tokens: 20291, cache_read_input_tokens: 326508, cache_creation_input_tokens: 52483 },
  };

  it("saem do usage do evento result", () => {
    assert.deepEqual(tokensDoResultado(result), { entrada: 22, saida: 20291, cache_leitura: 326508, cache_escrita: 52483 });
    assert.equal(tokensDoResultado({ type: "result" }), null);
    assert.equal(tokensDoResultado(null), null);
  });

  it("o último result do fim do arquivo, mesmo com a primeira linha partida", () => {
    const fim = [
      'ype":"assistant"}',
      JSON.stringify({ ...result, total_cost_usd: 0.1 }),
      JSON.stringify(result),
      '{"type":"joinvixable"}',
      "",
    ].join("\n");
    assert.equal(resultadoNoFimDoStream(fim).total_cost_usd, 0.89);
    assert.equal(resultadoNoFimDoStream('"type":"result" partido}'), null);
  });
});
