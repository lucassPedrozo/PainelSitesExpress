import { describe, expect, it } from "vitest";
import type { ClaudeBriefing } from "@/lib/api";
import { withProofs } from "./briefing-fields";
import { briefingGaps, citedSites, gapsMessage, isLogo, siteHost, sitesInText } from "./briefing-gaps";

// O briefing do site que saiu genérico em 2026-12-01: só o logotipo, cinco nomes de produto e os telefones.
const ralo: ClaudeBriefing = {
  empresa: { nome: "Alfa Multimarcas", ramo: "Venda porta a porta de alimentos" },
  servicos: [{ nome: "Caixas de pão de queijo" }, { nome: "Salgados" }],
  contato: { whatsapp: "5547999990001", endereco: "Rua B, 20, Centro" },
  imagens: [{ arquivo: "img/file-0000-1.jpg", descricao: "Logotipo da Alfa Multimarcas: círculo azul; arquivo JPG, fundo branco, qualidade média." }],
  preferencias_visuais: "O cliente indicou como referência o site https://alfa-exemplo.netlify.app/, de que gostou das cores. Instagram: https://www.instagram.com/alfa/.",
};

const completo: ClaudeBriefing = {
  empresa: { nome: "Voltagem", ramo: "Auto elétrica", cidade: "Centro, Joinville, SC", cnpj: "00.000.000/0001-00", area_atendida: "Joinville e Araquari" },
  servicos: [{ nome: "Baterias", descricao: "Troca na hora.", preco: "R$ 390" }],
  contato: { whatsapp: "5547999990000", endereco: "Rua A, 10, Centro, Joinville, SC", horario: "Seg. a sex., 8h às 18h" },
  imagens: [
    { arquivo: "fotos/logo.svg", descricao: "Logotipo, fundo transparente, bom" },
    { arquivo: "fotos/a.jpg", descricao: "Oficina, horizontal, boa" },
    { arquivo: "fotos/b.jpg", descricao: "Equipe, horizontal, boa" },
    { arquivo: "fotos/c.jpg", descricao: "Bateria sendo trocada, horizontal, boa" },
  ],
  como_funciona: "Agendamento pelo WhatsApp; serviço no mesmo dia.",
  provas: ["Nota 4,9 no Google, com 212 avaliações"],
  sobre: "Aberta em 2015 por João da Silva.",
  depoimentos: [{ autor: "Carla Souza", texto: "Resolveram no mesmo dia." }],
};

describe("o que pedir ao cliente", () => {
  it("reconhece o logotipo pelo nome do arquivo ou pelo começo da descrição", () => {
    expect([
      isLogo({ arquivo: "img/file-1.jpg", descricao: "Logotipo da empresa" }),
      isLogo({ arquivo: "fotos/logo.png", descricao: "Alfa" }),
      isLogo({ arquivo: "fotos/fachada.jpg", descricao: "Fachada com o logotipo na placa" }),
    ]).toEqual([true, true, false]);
  });

  it("no briefing ralo, o que muda o site vem primeiro: fotos, descrição dos produtos e a cidade", () => {
    const faltas = briefingGaps(ralo);
    expect(faltas.filter((f) => f.peso === "alto").map((f) => f.key)).toEqual(["fotos", "servicos", "cidade"]);
    expect(faltas.filter((f) => f.peso === "medio").map((f) => f.key)).toEqual(["logotipo", "precos", "area", "horario", "como_funciona", "cnpj", "provas", "sobre", "depoimentos"]);
    expect(faltas[0].efeito).toMatch(/só de cor e texto/);
  });

  it("o briefing completo não pede nada, e preencher um campo tira o item da lista", () => {
    expect(briefingGaps(completo)).toEqual([]);
    const semProva = { ...completo, provas: undefined };
    expect(briefingGaps(semProva).map((f) => f.key)).toEqual(["provas"]);
    expect(briefingGaps(withProofs(semProva, "CREA-SC 123456\n\n"))).toEqual([]);
    expect(withProofs(completo, "  ").provas).toBeUndefined();
  });

  it("a cidade vale no campo próprio ou no fim do endereço; uma ou duas fotos ainda pedem mais", () => {
    const comEndereco = { ...ralo, contato: { endereco: "Rua B, 20, Centro, Joinville, SC" } };
    expect(briefingGaps(comEndereco).some((f) => f.key === "cidade")).toBe(false);
    const umaFoto = { ...ralo, imagens: [...(ralo.imagens as object[]), { arquivo: "fotos/balde.jpg", descricao: "Balde, boa" }] };
    expect(briefingGaps(umaFoto).find((f) => f.key === "fotos")).toMatchObject({ peso: "medio", efeito: expect.stringMatching(/Só uma foto/) });
    expect(briefingGaps({ ...ralo, imagens: [] }).filter((f) => f.peso === "alto").map((f) => f.key)).toEqual(["fotos", "logotipo", "servicos", "cidade"]);
  });

  it("monta a mensagem para o cliente, numerada, com o nome da empresa", () => {
    const mensagem = gapsMessage(ralo, briefingGaps(ralo));
    expect(mensagem).toMatch(/^Olá! Para o site da Alfa Multimarcas ficar completo, precisamos de alguns materiais:\n\n1\. Fotos do negócio/);
    expect(mensagem).toMatch(/\n12\. Dois ou três depoimentos de clientes, com nome completo\.\n\nO que não tiver, é só avisar/);
  });

  it("acha os sites citados no texto, sem redes sociais nem mapas", () => {
    expect(citedSites(ralo)).toEqual(["https://alfa-exemplo.netlify.app/"]);
    expect(sitesInText("Site: www.cliente.com.br/catalogo. Mapa: https://maps.google.com/?q=x e wa.me/5547")).toEqual(["www.cliente.com.br/catalogo"]);
    expect([siteHost("https://www.Cliente.com.br/catalogo?x=1"), siteHost("www.cliente.com.br")]).toEqual(["cliente.com.br", "cliente.com.br"]);
    expect(citedSites(completo)).toEqual([]);
  });
});
