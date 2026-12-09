import type { ClaudeBriefing } from "@/lib/api";

/**
 * O que falta no briefing para o site sair no nível dos melhores do ramo, dito
 * como um pedido ao cliente.
 *
 * O motor não inventa fatos: o que o cliente não mandou fica de fora do site.
 * Em 2026-12-01 um site saiu só com o logotipo, cinco nomes de produto e os
 * telefones, e ficou genérico; a lista do que pedir existia, mas só no texto
 * do fim de cada execução, onde ninguém a lia. Aqui ela fica à vista antes de
 * gerar, com a mensagem pronta para mandar ao cliente.
 */

export type BriefingGap = {
  /** Estável, para a lista e para os testes. */
  key: string;
  /** O que pedir, na voz de quem escreve ao cliente. */
  pedir: string;
  /** O que muda no site, para quem está no painel. */
  efeito: string;
  /** `alto`: muda a cara do site. `medio`: completa e dá credibilidade. */
  peso: "alto" | "medio";
};

type Imagem = { arquivo?: unknown; descricao?: unknown };

const texto = (valor: unknown): string => (typeof valor === "string" ? valor.trim() : typeof valor === "number" ? String(valor) : "");
const lista = (valor: unknown): unknown[] => (Array.isArray(valor) ? valor : []);
const objeto = (valor: unknown): Record<string, unknown> =>
  valor && typeof valor === "object" && !Array.isArray(valor) ? (valor as Record<string, unknown>) : {};

/** A mesma regra do motor: o logotipo se reconhece pelo nome do arquivo ou pelo começo da descrição. */
export function isLogo(imagem: Imagem): boolean {
  return (
    /logo|marca/i.test(texto(imagem.arquivo)) ||
    /^\s*(?:[ao]\s+)?(?:logo(?:tipo|marca)?|marca|s[ií]mbolo|monograma|emblema|bras[aã]o)\b/i.test(texto(imagem.descricao))
  );
}

/** Os endereços de site escritos em um texto (com http ou www), sem redes sociais, mapas e atalhos. */
export function sitesInText(conteudo: string): string[] {
  const achados = conteudo.match(/(?:https?:\/\/|www\.)[^\s<>"'`]+[^\s<>"'`.,;:!?)\]]/gi) ?? [];
  const redes = /(?:instagram|facebook|fb|whatsapp|wa|tiktok|youtube|youtu|linkedin|google|goo|bit|linktr)\.[a-z.]+(?:\/|$)/i;
  return [...new Set(achados.filter((endereco) => !redes.test(endereco)))];
}

/** O domínio de um endereço, como as observações do pedido o citam. */
export const siteHost = (endereco: string): string =>
  endereco
    .replace(/^https?:\/\//i, "")
    .replace(/^www\./i, "")
    .split(/[/?#]/)[0]
    .toLowerCase();

/** Os endereços de site que o briefing cita em texto corrido: podem ser o site atual do cliente. */
export function citedSites(briefing: ClaudeBriefing): string[] {
  const empresa = objeto(briefing.empresa);
  const campos = [briefing.preferencias_visuais, briefing.observacoes, briefing.sobre, briefing.mundo_visual, briefing.evitar, empresa.descricao, empresa.site];
  return sitesInText(campos.map(texto).join("\n"));
}

export function briefingGaps(briefing: ClaudeBriefing): BriefingGap[] {
  const empresa = objeto(briefing.empresa);
  const contato = objeto(briefing.contato);
  const imagens = lista(briefing.imagens).map((imagem) => objeto(imagem) as Imagem);
  const fotos = imagens.filter((imagem) => !isLogo(imagem));
  const logo = imagens.find(isLogo);
  const servicos = lista(briefing.servicos).map(objeto);
  const faltas: BriefingGap[] = [];
  const falta = (key: string, peso: BriefingGap["peso"], pedir: string, efeito: string) => faltas.push({ key, peso, pedir, efeito });

  if (!fotos.length) {
    falta(
      "fotos",
      "alto",
      "Fotos do negócio: dos produtos, do lugar, da equipe ou do serviço sendo feito. De 5 a 10, na horizontal, com boa luz; podem ser de celular.",
      "Sem fotos do cliente, o site é feito só de cor e texto (ou de fotos de banco, se estiverem ligadas).",
    );
  } else if (fotos.length < 3) {
    falta("fotos", "medio", "Mais algumas fotos do negócio (produtos, lugar, equipe ou serviço), na horizontal e com boa luz.", `Só ${fotos.length === 1 ? "uma foto" : "duas fotos"} do cliente: não dá para a capa e para as seções.`);
  }
  if (!logo) {
    falta("logotipo", "alto", "O logotipo em arquivo de boa qualidade: PNG com fundo transparente, SVG ou PDF.", "Sem logotipo, o site usa um emblema com as iniciais.");
  } else if (/\bjpe?g\b|fundo branco|fundo de cor|n[aã]o transparente|m[eé]dia|fraca|baixa/i.test(`${texto(logo.arquivo)} ${texto(logo.descricao)}`)) {
    falta("logotipo", "medio", "O logotipo em arquivo melhor: PNG com fundo transparente, SVG ou PDF, inteiro e em boa resolução.", "O arquivo atual tem fundo opaco ou qualidade média: só fica bem pequeno e sobre fundo da mesma cor.");
  }
  if (servicos.length && servicos.every((servico) => !texto(servico.descricao))) {
    falta("servicos", "alto", "Uma frase sobre cada produto ou serviço: o que é, o tamanho ou o peso, o que inclui.", "O site só tem os nomes para mostrar: a seção vira uma lista curta.");
  }
  const endereco = texto(contato.endereco);
  const temCidade = Boolean(texto(empresa.cidade)) || /,\s*[A-Z]{2}\b|[-–/]\s*[A-Z]{2}\b/.test(endereco);
  if (!temCidade) falta("cidade", "alto", "A cidade e o estado, e o endereço completo, se houver ponto de atendimento.", "Um site que não diz de onde é a empresa perde a confiança do visitante.");
  if (servicos.length && servicos.every((servico) => !texto(servico.preco))) {
    falta("precos", "medio", "Os preços, ou o catálogo ou a tabela, se puderem ser publicados.", "Com preço, a lista vira um catálogo de verdade; sem ele, o visitante precisa perguntar.");
  }
  if (!texto(empresa.area_atendida)) falta("area", "medio", "Os bairros ou as cidades que vocês atendem.", "O visitante descobre na primeira tela se é atendido.");
  if (!texto(contato.horario)) falta("horario", "medio", "Os dias e os horários de atendimento.", "O horário entra na abertura e no rodapé.");
  if (!texto(briefing.como_funciona)) {
    falta("como_funciona", "medio", "Como o cliente pede e recebe: pedido mínimo, prazo, entrega, formas de pagamento.", "Sem isso, o site não pode explicar como comprar ou contratar.");
  }
  if (!texto(empresa.cnpj)) falta("cnpj", "medio", "O CNPJ e a razão social.", "Vão ao rodapé: são a prova que o visitante confere primeiro.");
  if (!lista(briefing.provas).length) {
    falta("provas", "medio", "O que comprova o trabalho: registro profissional, certificações, clientes atendidos, a nota no Google.", "Sem prova conferível, o site convence só pela aparência.");
  }
  if (!texto(briefing.sobre)) falta("sobre", "medio", "A história do negócio em poucas linhas: quando começou e quem está à frente.", "Sem ela, o site não tem a seção de quem somos.");
  if (!lista(briefing.depoimentos).length) falta("depoimentos", "medio", "Dois ou três depoimentos de clientes, com nome completo.", "Depoimento sem nome completo não entra no site.");
  return faltas.sort((a, b) => Number(b.peso === "alto") - Number(a.peso === "alto"));
}

/** A mensagem para mandar ao cliente, pronta para colar no WhatsApp ou no e-mail. */
export function gapsMessage(briefing: ClaudeBriefing, faltas: BriefingGap[]): string {
  const nome = texto(objeto(briefing.empresa).nome);
  return [
    `Olá! Para o site${nome ? ` da ${nome}` : ""} ficar completo, precisamos de alguns materiais:`,
    "",
    ...faltas.map((item, indice) => `${indice + 1}. ${item.pedir}`),
    "",
    "O que não tiver, é só avisar: o site sai com o que houver. Pode enviar por aqui mesmo. Obrigado!",
  ].join("\n");
}
