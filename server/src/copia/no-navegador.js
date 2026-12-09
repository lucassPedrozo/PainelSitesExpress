// @ts-nocheck -- roda dentro do navegador: `window`, `document` e `Image` não são do Node.

/**
 * O que o painel manda o Chrome executar dentro da página. Cada função é levada
 * como texto pelo Playwright: não enxerga nada de fora dela.
 */

/**
 * Rola até o fim e volta, com uma pausa em cada tela. O salto é instantâneo de
 * propósito: num site com `scroll-behavior: smooth`, a rolagem normal não chega ao
 * destino durante a pausa, parte da página nunca passa pela tela e o que carrega
 * ao aparecer fica sem carregar.
 */
export const rolarNoNavegador = async () => {
  const espera = (ms) => new Promise((pronto) => setTimeout(pronto, ms));
  const ir = (top) => window.scrollTo({ top, left: 0, behavior: "instant" });
  const passo = Math.max(300, Math.floor(window.innerHeight * 0.7));
  let posicao = 0;
  for (let volta = 0; volta < 150; volta += 1) {
    ir(posicao);
    await espera(350);
    posicao += passo;
    if (posicao >= document.documentElement.scrollHeight) break;
  }
  ir(document.documentElement.scrollHeight);
  await espera(400);
  ir(0);
  await espera(200);
};

/** Os endereços da página pronta: menus montados por script também contam. */
export const linksNoNavegador = () =>
  [...document.querySelectorAll("a[href], area[href], iframe[src]")].map((el) => el.href || el.src).filter(Boolean);

/** Compara as fotos no próprio navegador: nada de biblioteca de imagem no servidor. */
export const compararNoNavegador = async ({ a, b, ruido, tolerancia, largura }) => {
  const carregar = async (dados) => {
    const imagem = new Image();
    imagem.src = dados;
    await imagem.decode();
    return imagem;
  };
  const pixels = (imagem, w, h) => {
    const tela = document.createElement("canvas");
    tela.width = w;
    tela.height = h;
    const contexto = tela.getContext("2d", { willReadFrequently: true });
    contexto.drawImage(imagem, 0, 0);
    return contexto.getImageData(0, 0, w, h).data;
  };
  const [original, copia, outra] = await Promise.all([carregar(a), carregar(b), carregar(ruido)]);
  const w = Math.max(original.width, copia.width);
  const h = Math.max(original.height, copia.height);
  const pa = pixels(original, w, h);
  const pb = pixels(copia, w, h);
  const pr = pixels(outra, w, h);
  const difere = (x, y, i) => Math.abs(x[i] - y[i]) > tolerancia || Math.abs(x[i + 1] - y[i + 1]) > tolerancia || Math.abs(x[i + 2] - y[i + 2]) > tolerancia;

  const mapa = document.createElement("canvas");
  mapa.width = w;
  mapa.height = h;
  const contextoDoMapa = mapa.getContext("2d");
  const imagemDoMapa = contextoDoMapa.createImageData(w, h);
  let diferentes = 0;
  let variaveis = 0;
  for (let i = 0; i < pa.length; i += 4) {
    const mudaSozinho = difere(pa, pr, i);
    const diferente = !mudaSozinho && difere(pa, pb, i);
    if (mudaSozinho) variaveis += 1;
    if (diferente) diferentes += 1;
    // A diferença em vermelho, sobre a página apagada.
    imagemDoMapa.data[i] = diferente ? 230 : Math.round(pa[i] * 0.2 + 204);
    imagemDoMapa.data[i + 1] = diferente ? 30 : Math.round(pa[i + 1] * 0.2 + 204);
    imagemDoMapa.data[i + 2] = diferente ? 30 : Math.round(pa[i + 2] * 0.2 + 204);
    imagemDoMapa.data[i + 3] = 255;
  }
  contextoDoMapa.putImageData(imagemDoMapa, 0, 0);

  const miniatura = (fonte) => {
    const escala = Math.min(1, largura / w);
    const tela = document.createElement("canvas");
    tela.width = Math.round(w * escala);
    tela.height = Math.round(h * escala);
    const contexto = tela.getContext("2d");
    contexto.fillStyle = "#fff";
    contexto.fillRect(0, 0, tela.width, tela.height);
    contexto.imageSmoothingQuality = "high";
    contexto.drawImage(fonte, 0, 0, tela.width, tela.height);
    return tela.toDataURL("image/jpeg", 0.78);
  };

  const total = w * h;
  const comparaveis = Math.max(1, total - variaveis);
  return {
    igual: total ? 1 - diferentes / comparaveis : 1,
    variavel: total ? variaveis / total : 0,
    alturaOriginal: original.height,
    alturaCopia: copia.height,
    telaOriginal: miniatura(original),
    telaCopia: miniatura(copia),
    telaDiferenca: miniatura(mapa),
  };
};

/** Espera as fontes: sem isto, a foto pode sair com a fonte de reserva. */
export const fontesProntas = () => document.fonts?.ready.then(() => undefined);

/**
 * Espera as imagens da página, as de fundo inclusive: `networkidle` não basta, porque
 * o que acabou de chegar ainda não foi pintado. Sem isto, a logo no fim da galeria
 * ora saía na foto, ora não, e a comparação via uma diferença que não existe.
 */
export const imagensProntas = async () => {
  const enderecos = new Set();
  for (const el of document.querySelectorAll("body, body *")) {
    if (el.tagName === "IMG" && el.currentSrc) enderecos.add(el.currentSrc);
    const fundo = getComputedStyle(el).backgroundImage;
    if (fundo && fundo !== "none") {
      for (const m of fundo.matchAll(/url\("([^"]+)"\)/g)) if (!m[1].startsWith("data:")) enderecos.add(m[1]);
    }
  }
  const uma = (endereco) => {
    const imagem = new Image();
    imagem.src = endereco;
    return imagem.decode().catch(() => undefined);
  };
  const limite = new Promise((pronto) => setTimeout(pronto, 15000));
  await Promise.race([Promise.all([...enderecos].map(uma)), limite]);
  // Dois quadros: o que foi decodificado chega à tela.
  await new Promise((pronto) => requestAnimationFrame(() => requestAnimationFrame(pronto)));
};
