import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import {
  buildDevAreaWorkflowFile,
  buildWorkflowFiles,
  DEV_AREA_TEMPLATE_VERSION,
  WORKFLOW_TEMPLATE_VERSION,
} from "./workflow-template.js";

/**
 * O painel só regrava o workflow de um repositório quando a versão do template
 * muda. Mexer num workflow ou num script dele sem subir a versão deixa os
 * sites que já existem com o conteúdo antigo, sem aviso — foi assim que a
 * faixa da assinatura Joinvix continuou branca num site já publicado.
 *
 * Este teste prende o conteúdo à versão: mudou o conteúdo, suba
 * WORKFLOW_TEMPLATE_VERSION e DEV_AREA_TEMPLATE_VERSION (e o marcador dos
 * .yml) e grave aqui o par novo.
 *
 * 13/6: a assinatura passou a valer também com link para joinvix.com (sem o
 * ".br"). Só a versão do deploy subiu, por decisão de Lucas em 2026-10-15:
 * subir a da área de aprovação faria o painel regravar sozinho o workflow de
 * todos os repositórios com área, um commit e um build em cada. As prévias
 * pegam o script novo quando a área de um site for configurada de novo.
 *
 * 14/6: o workflow de build deixou de guardar o site construído como artefato
 * (ninguém o usava, e a cota cheia do Actions deixava o commit vermelho com o
 * build aprovado). O da área de aprovação nunca guardou: a versão dele fica.
 *
 * 15/6: a assinatura passou a valer também como imagem sem link (um arquivo
 * do site com "joinvix" no nome, ou a Joinvix no alt). Um site com a logo
 * assim no rodapé recebia a faixa por cima, e ficava com duas. Pela mesma
 * decisão do 13/6, só a versão do deploy subiu: a área de aprovação de um site
 * pega o script novo quando ela é publicada de novo pelo painel.
 */
const GRAVADO = { versao: "15/6", conteudo: "561b500bf93f2474" };

const conteudoAtual = () => {
  const arquivos = [
    ...buildWorkflowFiles({ branch: "main", autoDeploy: false }),
    buildDevAreaWorkflowFile({ branch: "main", basePath: "/x/", serverDir: "/x/", publicUrl: "https://exemplo.test/x/" }),
  ];
  const texto = arquivos
    .map((arquivo) => arquivo.content.replace(/\r\n/g, "\n").replace(/^# joinvix-deploy-template: .*$/m, ""))
    .join("\n---\n");
  return createHash("sha256").update(texto).digest("hex").slice(0, 16);
};

test("conteúdo dos workflows mudou: a versão do template sobe junto", () => {
  const versao = `${WORKFLOW_TEMPLATE_VERSION}/${DEV_AREA_TEMPLATE_VERSION}`;
  assert.deepEqual(
    { versao, conteudo: conteudoAtual() },
    GRAVADO,
    "Os workflows mudaram. Suba as duas versões do template e atualize GRAVADO neste teste.",
  );
});
