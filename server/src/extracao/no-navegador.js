// @ts-nocheck -- roda dentro do navegador: `window`, `document` e `getComputedStyle` não são do Node.

/**
 * O que o Chrome executa em cada página para tirar dela o conteúdo. A função é
 * levada como texto pelo Playwright: não enxerga nada de fora dela.
 *
 * Devolve a página em blocos, na ordem em que aparecem (título, parágrafo,
 * item de lista, botão, imagem, formulário…), cada um com a região de onde veio
 * (cabeçalho, menu, rodapé ou conteúdo). O texto escondido também vem — a
 * resposta do acordeão e a aba fechada são conteúdo —; as repetições o Node tira
 * depois.
 *
 * @param {{ comIdentidade: boolean }} opcoes `comIdentidade`: mede também as
 *   cores e as fontes (só na primeira página: é a mais demorada das leituras)
 */
export const conteudoNoNavegador = ({ comIdentidade }) => {
  const BLOCOS = new Set([
    "ADDRESS", "ARTICLE", "ASIDE", "BLOCKQUOTE", "CENTER", "DD", "DETAILS", "DIALOG", "DIV", "DL", "DT",
    "FIELDSET", "FIGCAPTION", "FIGURE", "FOOTER", "FORM", "H1", "H2", "H3", "H4", "H5", "H6", "HEADER",
    "HGROUP", "HR", "IFRAME", "IMG", "LI", "MAIN", "MENU", "NAV", "OL", "P", "PICTURE", "PRE", "SECTION",
    "SUMMARY", "TABLE", "UL", "VIDEO",
  ]);
  const SELETOR_DE_BLOCO = [...BLOCOS].map((tag) => tag.toLowerCase()).join(",");
  const PULAR = new Set([
    "SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE", "SVG", "CANVAS", "OBJECT", "EMBED", "HEAD", "META", "LINK",
    "SELECT", "OPTION", "TEXTAREA", "INPUT", "DATALIST", "AUDIO", "SOURCE", "TRACK", "MAP",
  ]);
  /** Aviso de cookies, cópia de slide do carrossel, texto só para leitor de tela. */
  const RUIDO = /(^|[\s_-])(cookies?|consent|gdpr|lgpd|cky|cmplz|moove|swiper-slide-duplicate|slick-cloned|screen-reader-text|sr-only|visually-hidden|skip-link)([\s_-]|$)/i;

  const ruido = (el) => RUIDO.test(`${el.getAttribute("class") ?? ""} ${el.id ?? ""}`);
  const absoluto = (endereco) => {
    try {
      return new URL(endereco, location.href).href;
    } catch {
      return "";
    }
  };
  const limpar = (texto) =>
    String(texto ?? "")
      .replace(/[ \t ​]+/g, " ")
      .replace(/ *\n */g, "\n")
      .replace(/\n{2,}/g, "\n")
      .trim();

  /** Cabeçalho e rodapé do site, e não o `<header>` de um artigo. */
  const foraDoConteudo = (el, seletor) => {
    const achado = el.closest(seletor);
    return Boolean(achado && !achado.parentElement?.closest("main, article"));
  };
  const regiaoDe = (el) => {
    // Os links do rodapé (política de privacidade, mapa do site) são do rodapé; o menu do topo vai à parte.
    if (foraDoConteudo(el, 'footer, [role="contentinfo"], .elementor-location-footer, .site-footer, #footer')) return "rodape";
    if (el.closest('nav, [role="navigation"]')) return "menu";
    if (foraDoConteudo(el, 'header, [role="banner"], .elementor-location-header, .site-header, #header, #masthead')) return "cabecalho";
    return "conteudo";
  };
  /** O destino de um link, sem os que não levam a lugar nenhum (`#`, `javascript:`). */
  const destino = (a) => {
    const bruto = (a?.getAttribute("href") ?? "").trim();
    if (!bruto || bruto.startsWith("#") || /^javascript:/i.test(bruto)) return "";
    return a.href || "";
  };

  const blocos = [];
  const emitir = (bloco, el) => {
    bloco.regiao = regiaoDe(el);
    blocos.push(bloco);
  };

  /* ---------------- Imagens ---------------- */

  /** O maior candidato de um `srcset`: o arquivo de onde as versões menores saíram. */
  const maiorDoSrcset = (srcset) => {
    let melhor = null;
    for (const parte of String(srcset ?? "").split(/,\s+(?=\S)/)) {
      const [url, descritor = "1x"] = parte.trim().split(/\s+/);
      if (!url || url.startsWith("data:")) continue;
      const valor = parseFloat(descritor) * (/w$/i.test(descritor) ? 1 : 1000);
      if (!melhor || valor > melhor.valor) melhor = { url, valor: Number.isFinite(valor) ? valor : 0 };
    }
    return melhor;
  };

  const cabecalhoDoSite = document.querySelector(
    'header:not(main header):not(article header), .elementor-location-header, .site-header, #masthead',
  );
  const primeiraDoCabecalho = cabecalhoDoSite?.querySelector("img") ?? null;
  const pareceLogo = (img) => {
    if (img === primeiraDoCabecalho) return true;
    let el = img;
    for (let nivel = 0; el && nivel < 4; nivel += 1, el = el.parentElement) {
      if (/(^|[\s_-])(logo|logotipo|logomarca|brand|marca)([\s_-]|$)/i.test(`${el.getAttribute("class") ?? ""} ${el.id ?? ""}`)) return true;
    }
    return /logo/i.test(`${img.alt ?? ""} ${img.getAttribute("src") ?? ""}`);
  };

  const imagemDe = (img) => {
    const fontes = [img.getAttribute("srcset"), img.dataset?.srcset, img.getAttribute("data-lazy-srcset")];
    const picture = img.parentElement?.tagName === "PICTURE" ? img.parentElement : null;
    if (picture) for (const source of picture.querySelectorAll("source")) fontes.push(source.getAttribute("srcset"));
    let melhor = null;
    for (const fonte of fontes) {
      const candidato = maiorDoSrcset(fonte);
      if (candidato && (!melhor || candidato.valor > melhor.valor)) melhor = candidato;
    }
    const atual = img.currentSrc || img.src || "";
    const preguicosa = img.dataset?.src || img.dataset?.lazySrc || img.getAttribute("data-lazy-src") || img.dataset?.original || "";
    const enderecos = [melhor?.url, atual.startsWith("data:") ? "" : atual, preguicosa]
      .filter((endereco) => endereco && !endereco.startsWith("data:"))
      .map(absoluto)
      .filter(Boolean);
    if (!enderecos.length) return null;
    const caixa = img.getBoundingClientRect();
    return {
      tipo: "imagem",
      enderecos: [...new Set(enderecos)],
      alt: limpar(img.alt || img.title || ""),
      largura: img.naturalWidth || Math.round(caixa.width),
      altura: img.naturalHeight || Math.round(caixa.height),
      exibida: [Math.round(caixa.width), Math.round(caixa.height)],
      logo: pareceLogo(img),
      fundo: false,
    };
  };
  const emitirImagens = (lista) => {
    for (const img of lista) {
      const imagem = imagemDe(img);
      if (imagem) emitir(imagem, img);
    }
  };

  /** Foto de fundo de uma faixa ou de um banner: só as grandes, o resto é textura. */
  const fundoDe = (el) => {
    const fundo = getComputedStyle(el).backgroundImage;
    if (!fundo || fundo === "none") return;
    const caixa = el.getBoundingClientRect();
    if (caixa.width < 200 || caixa.height < 100) return;
    for (const m of fundo.matchAll(/url\(["']?([^"')]+)["']?\)/g)) {
      if (m[1].startsWith("data:")) continue;
      const endereco = absoluto(m[1]);
      if (!endereco) continue;
      emitir(
        {
          tipo: "imagem",
          enderecos: [endereco],
          alt: "",
          largura: 0,
          altura: 0,
          exibida: [Math.round(caixa.width), Math.round(caixa.height)],
          logo: false,
          fundo: true,
        },
        el,
      );
    }
  };

  /* ---------------- Texto ---------------- */

  /** O texto corrido de um trecho sem blocos dentro, com os links em Markdown. */
  const textoDeNos = (nos, imagens) => {
    let saida = "";
    const visitar = (no) => {
      if (no.nodeType === 3) {
        saida += no.nodeValue;
        return;
      }
      if (no.nodeType !== 1 || PULAR.has(no.tagName) || ruido(no)) return;
      if (no.tagName === "BR") {
        saida += "\n";
        return;
      }
      if (no.tagName === "IMG") {
        imagens.push(no);
        return;
      }
      if (no.tagName === "A") {
        const antes = saida;
        saida = "";
        for (const filho of no.childNodes) visitar(filho);
        const dentro = saida.replace(/\s+/g, " ").trim();
        const href = destino(no);
        saida = antes;
        if (!dentro) return;
        saida += /^(https?:|mailto:|tel:)/i.test(href) ? ` [${dentro}](${href}) ` : ` ${dentro} `;
        return;
      }
      for (const filho of no.childNodes) visitar(filho);
    };
    for (const no of nos) visitar(no);
    return limpar(saida);
  };

  const ehBotao = (el) => {
    const alvo = el.tagName === "A" || el.tagName === "BUTTON" ? el : el.children.length === 1 ? el.children[0] : null;
    if (!alvo || (alvo.tagName !== "A" && alvo.tagName !== "BUTTON")) return null;
    if (!/(^|[\s_-])(button|btn|botao|cta)([\s_-]|$)/i.test(`${alvo.getAttribute("class") ?? ""} ${alvo.getAttribute("role") ?? ""}`) && alvo.tagName !== "BUTTON") {
      return null;
    }
    return alvo;
  };

  const formularioDe = (form) => {
    const campos = [];
    for (const campo of form.querySelectorAll("input, select, textarea")) {
      const tipo = String(campo.type || campo.tagName).toLowerCase();
      if (["hidden", "submit", "button", "reset", "image"].includes(tipo)) continue;
      const rotulo = limpar(campo.labels?.[0]?.innerText || campo.getAttribute("aria-label") || campo.placeholder || campo.name || "");
      if (rotulo) campos.push(`${rotulo}${campo.required ? " (obrigatório)" : ""}`);
    }
    const botao = form.querySelector('button, input[type="submit"]');
    return {
      tipo: "formulario",
      campos: [...new Set(campos)].slice(0, 30),
      botao: limpar(botao?.innerText || botao?.value || ""),
    };
  };

  const folha = (el) => !el.querySelector(SELETOR_DE_BLOCO);

  const emitirTexto = (el, nos, tipoPadrao) => {
    const imagens = [];
    const texto = textoDeNos(nos, imagens);
    if (texto) {
      const botao = tipoPadrao === "paragrafo" ? ehBotao(el) : null;
      if (botao) emitir({ tipo: "botao", texto: texto.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1"), href: destino(botao) }, el);
      else emitir({ tipo: tipoPadrao, texto }, el);
    }
    emitirImagens(imagens);
  };

  const andarFilhos = (el, tipoDoSolto = "paragrafo") => {
    let soltos = [];
    const descarregar = () => {
      if (soltos.length) emitirTexto(el, soltos, tipoDoSolto);
      soltos = [];
    };
    for (const no of el.childNodes) {
      if (no.nodeType === 1 && (BLOCOS.has(no.tagName) || no.querySelector(SELETOR_DE_BLOCO))) {
        descarregar();
        andar(no);
      } else soltos.push(no);
    }
    descarregar();
  };

  const tipoDoTexto = (el) => {
    if (el.tagName === "BLOCKQUOTE") return "citacao";
    if (el.tagName === "FIGCAPTION") return "legenda";
    return "paragrafo";
  };

  const andar = (el) => {
    const tag = el.tagName;
    if (PULAR.has(tag) || ruido(el)) return;
    if (tag === "IMG") return emitirImagens([el]);
    if (tag === "PICTURE") {
      const img = el.querySelector("img");
      if (img) emitirImagens([img]);
      return;
    }
    if (tag === "VIDEO") {
      const endereco = el.currentSrc || el.src || el.querySelector("source")?.src || "";
      if (endereco || el.poster) emitir({ tipo: "video", endereco: absoluto(endereco), poster: el.poster ? absoluto(el.poster) : "" }, el);
      return;
    }
    if (tag === "IFRAME") {
      const endereco = el.src || el.dataset?.src || el.getAttribute("data-lazy-src") || "";
      if (endereco && !endereco.startsWith("about:")) emitir({ tipo: "incorporado", endereco: absoluto(endereco), titulo: limpar(el.title) }, el);
      return;
    }
    if (tag === "FORM") return emitir(formularioDe(el), el);
    if (tag === "HR") return;
    if (tag === "TABLE") {
      const linhas = [...el.rows]
        .map((linha) => [...linha.cells].map((celula) => textoDeNos(celula.childNodes, []).replace(/\n/g, " ")))
        .filter((linha) => linha.some(Boolean));
      if (linhas.length) emitir({ tipo: "tabela", linhas: linhas.slice(0, 200) }, el);
      return;
    }
    fundoDe(el);
    if (/^H[1-6]$/.test(tag)) {
      const imagens = [];
      const texto = textoDeNos(el.childNodes, imagens).replace(/\n/g, " ");
      if (texto) emitir({ tipo: "titulo", nivel: Number(tag[1]), texto }, el);
      emitirImagens(imagens);
      return;
    }
    if (tag === "UL" || tag === "OL" || tag === "MENU") {
      for (const filho of el.children) {
        if (filho.tagName !== "LI") andar(filho);
        else if (ruido(filho)) continue;
        else if (folha(filho)) emitirTexto(filho, filho.childNodes, "item");
        else andarFilhos(filho, "item");
      }
      return;
    }
    if (tag === "DT") return emitirTexto(el, el.childNodes, "termo");
    if (folha(el)) return emitirTexto(el, el.childNodes, tipoDoTexto(el));
    andarFilhos(el, tipoDoTexto(el));
  };

  /* ---------------- O menu ---------------- */

  const menu = () => {
    const navs = [...document.querySelectorAll('nav, [role="navigation"]')];
    const nav = navs.find((item) => cabecalhoDoSite?.contains(item)) ?? navs[0];
    if (!nav) return [];
    const itensDe = (lista, nivel) =>
      [...lista.children]
        .filter((li) => li.tagName === "LI")
        .map((li) => {
          const a = li.querySelector(":scope > a, :scope > span > a, :scope > div > a") ?? li.querySelector("a");
          const sub = li.querySelector(":scope > ul, :scope > div > ul");
          return {
            texto: limpar(a?.textContent ?? "").replace(/\n/g, " "),
            href: destino(a),
            filhos: sub && nivel < 3 ? itensDe(sub, nivel + 1) : [],
          };
        })
        .filter((item) => item.texto);
    const lista = nav.querySelector("ul");
    if (lista) return itensDe(lista, 1).slice(0, 60);
    return [...nav.querySelectorAll("a")]
      .map((a) => ({ texto: limpar(a.textContent).replace(/\n/g, " "), href: destino(a), filhos: [] }))
      .filter((item) => item.texto)
      .slice(0, 60);
  };

  /* ---------------- Cores e fontes ---------------- */

  const identidade = () => {
    const paraHex = (cor) => {
      const m = /^rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)(?:[,\s/]+([\d.]+%?))?\s*\)$/.exec(cor);
      if (!m) return cor;
      const alfa = m[4] === undefined ? 1 : m[4].endsWith("%") ? parseFloat(m[4]) / 100 : parseFloat(m[4]);
      if (alfa < 0.5) return null;
      return `#${[m[1], m[2], m[3]].map((n) => Number(n).toString(16).padStart(2, "0")).join("")}`;
    };
    const somar = (mapa, cor, peso) => {
      const hex = cor && paraHex(cor);
      if (hex) mapa.set(hex, (mapa.get(hex) ?? 0) + peso);
    };
    const fundos = new Map();
    const textos = new Map();
    const tela = window.innerWidth * window.innerHeight;
    somar(fundos, getComputedStyle(document.body).backgroundColor, tela);
    for (const el of document.body.querySelectorAll("*")) {
      if (PULAR.has(el.tagName)) continue;
      const caixa = el.getBoundingClientRect();
      if (caixa.width < 2 || caixa.height < 2) continue;
      const estilo = getComputedStyle(el);
      if (estilo.visibility === "hidden" || estilo.display === "none" || Number(estilo.opacity) === 0) continue;
      if (estilo.backgroundColor !== "rgba(0, 0, 0, 0)") somar(fundos, estilo.backgroundColor, Math.min(caixa.width * caixa.height, tela));
      let letras = 0;
      for (const no of el.childNodes) if (no.nodeType === 3) letras += no.nodeValue.trim().length;
      if (letras) somar(textos, estilo.color, letras);
    }
    const maiores = (mapa, quantos) =>
      [...mapa.entries()].sort((a, b) => b[1] - a[1]).slice(0, quantos).map(([cor]) => cor);
    const fonte = (seletor) => {
      const el = document.querySelector(seletor);
      return el ? getComputedStyle(el).fontFamily : null;
    };
    // O botão de chamada, e não o do acordeão: primeiro as classes de botão, e só o que tem fundo próprio.
    const botao =
      [".elementor-button", ".wp-block-button__link", ".btn", ".button", 'a[class*="button" i]', "button"]
        .flatMap((seletor) => [...document.querySelectorAll(seletor)])
        .find((el) => {
          const fundo = getComputedStyle(el).backgroundColor;
          return fundo !== "rgba(0, 0, 0, 0)" && fundo !== "transparent" && el.getBoundingClientRect().width > 0;
        }) ?? null;
    return {
      fontes: {
        texto: fonte("main p, article p, p") ?? fonte("body"),
        titulos: fonte("h1") ?? fonte("h2"),
        botoes: botao ? getComputedStyle(botao).fontFamily : null,
      },
      fundos: maiores(fundos, 8),
      textos: maiores(textos, 6),
      botoes: botao ? { fundo: paraHex(getComputedStyle(botao).backgroundColor), texto: paraHex(getComputedStyle(botao).color) } : null,
    };
  };

  /** O logo desenhado em SVG dentro do cabeçalho: não há arquivo a baixar, então vai o próprio código. */
  const logoEmSvg = () => {
    if (primeiraDoCabecalho) return null;
    const svg = cabecalhoDoSite?.querySelector('[class*="logo" i] svg, a[rel="home"] svg, svg[class*="logo" i]');
    if (!svg) return null;
    const codigo = svg.outerHTML;
    return codigo.length <= 200_000 ? codigo : null;
  };

  andar(document.body);

  const meta = (seletor) => limpar(document.querySelector(seletor)?.getAttribute("content") ?? "");
  return {
    titulo: limpar(document.title),
    descricao: meta('meta[name="description"]') || meta('meta[property="og:description"]'),
    idioma: document.documentElement.lang || "",
    // Vazio fica vazio: resolvido, viraria o endereço da própria página.
    imagemDeCompartilhamento: meta('meta[property="og:image"]') ? absoluto(meta('meta[property="og:image"]')) : "",
    icones: [...document.querySelectorAll('link[rel~="icon"], link[rel="apple-touch-icon"], link[rel="apple-touch-icon-precomposed"]')]
      .map((link) => ({ endereco: link.href, tamanhos: link.getAttribute("sizes") ?? "" }))
      .filter((icone) => icone.endereco && !icone.endereco.startsWith("data:")),
    blocos,
    menu: menu(),
    links: [...document.querySelectorAll("a[href], area[href]")]
      .map((a) => ({ href: a.href, texto: limpar(a.innerText || a.getAttribute("aria-label") || a.title || "").replace(/\n/g, " ").slice(0, 120) }))
      .filter((link) => link.href),
    identidade: comIdentidade ? identidade() : null,
    logoSvg: logoEmSvg(),
  };
};
