import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { renameWithRetry, writeFileAtomic } from "../atomic-write.js";
import { cleanRelativePath } from "../local/storage.js";
import { flush, read } from "../store/db.js";
import { isLocalProjectId } from "../store/local-projects.js";
import { caminhoDoRepositorio, caminhoParaORepositorio, copiarSemRisco, varrerArquivos } from "./arquivos.js";
import { decidir, hashDe, jsonEstavel } from "./decisao.js";
import { aplicarSecao, montarSecoes, SECOES } from "./secoes.js";

/**
 * A sincronização dos projetos do painel entre PCs, por um repositório
 * privado no GitHub.
 *
 * O repositório guarda, por projeto, o registro (`projeto.json`, em seções) e
 * os arquivos (`arquivos/`). Cada PC mantém um clone em `data/sync/repo` — só
 * um cache, que o painel refaz do GitHub a cada passo — e uma "base": o que
 * viu de cada item na última sincronização. Com a base, a regra de `decisao.js`
 * resolve criar, editar e excluir sem lápide: o que mudou só aqui sobe, o que
 * mudou só lá desce, e o que mudou nos dois lados fica com a versão do
 * repositório (a de cá é guardada em `conflitos/`).
 *
 * Um passo é: alinhar o clone ao GitHub, decidir tudo, aplicar aqui, aplicar no
 * clone, e enviar um commit. Se o GitHub andou durante o passo (envio recusado),
 * o passo se repete — o que já foi aplicado aqui não se desfaz.
 */

const FORMATO = 1;
const MAX_PASSOS = 3;
const MAX_CONFLITOS_GUARDADOS = 30;
/** Tirar mais que isto (e mais da metade) dos projetos daqui num passo só é sinal de repositório errado. */
const MAX_EXCLUSOES_DE_UMA_VEZ = 3;
const AUTOR = { nome: "Painel Sites Express", email: "painel@localhost" };

/**
 * @typedef {{
 *   garantir: (opcoes: { criar: boolean }) => Promise<{ nome: string, branch: string }>,
 * }} Repositorio
 *
 * @typedef {{
 *   ok: boolean, iniciadoEm: string, terminadoEm: string, por: string | null,
 *   projetosRecebidos: number, projetosEnviados: number, projetosExcluidos: number,
 *   arquivosRecebidos: number, arquivosEnviados: number, arquivosExcluidos: number,
 *   conflitos: number, ignorados: Array<{ caminho: string, motivo: string }>, erro?: string,
 * }} Resultado
 */

/** @returns {Omit<Resultado, "ok" | "iniciadoEm" | "terminadoEm" | "por">} */
const resumoVazio = () => ({
  projetosRecebidos: 0,
  projetosEnviados: 0,
  projetosExcluidos: 0,
  arquivosRecebidos: 0,
  arquivosEnviados: 0,
  arquivosExcluidos: 0,
  conflitos: 0,
  ignorados: [],
});

/** Aplica um delta à base de um projeto: `null` apaga a entrada. */
function mesclar(alvo, delta) {
  for (const tipo of /** @type {const} */ (["secoes", "arquivos"])) {
    for (const [chave, valor] of Object.entries(delta[tipo])) {
      if (valor === null) delete alvo[tipo][chave];
      else alvo[tipo][chave] = valor;
    }
  }
}

const baseVazia = () => ({ versao: FORMATO, projetos: {}, cache: {}, ultima: null });

/**
 * @param {{
 *   dir: string,
 *   projetosDir: string,
 *   git: ReturnType<typeof import("../engines/claude/edicao/git.js").criarGit>,
 *   repositorio: Repositorio,
 *   log?: Pick<Console, "log" | "error">,
 *   agora?: () => Date,
 * }} params
 *   `dir`: a pasta da sincronização (clone, base e conflitos); `projetosDir`: onde moram os arquivos dos projetos.
 */
export function criarSincronizador({ dir, projetosDir, git, repositorio, log = console, agora = () => new Date() }) {
  const clone = path.join(dir, "repo");
  const arquivoDaBase = path.join(dir, "base.json");
  const pastaDeConflitos = path.join(dir, "conflitos");
  const staging = path.join(projetosDir, ".envios");

  /** @type {Promise<Resultado> | null} */
  let emAndamento = null;
  /** @type {Resultado | null} */
  let ultima = null;
  /** @type {NodeJS.Timeout | null} */
  let adiado = null;
  /** @type {NodeJS.Timeout | null} */
  let relogio = null;
  /** @type {NodeJS.Timeout | null} */
  let primeiraVez = null;

  async function lerBase() {
    try {
      const texto = JSON.parse(await fs.readFile(arquivoDaBase, "utf8"));
      return { ...baseVazia(), ...texto };
    } catch (erro) {
      if (erro?.code === "ENOENT") return baseVazia();
      // Base ilegível: recomeçar dela é seguro (tudo vira "novo dos dois lados" e
      // o que difere cai em conflito, que guarda a versão daqui).
      log.error(`[sync] base ilegível, recomeçando dela: ${erro.message}`);
      return baseVazia();
    }
  }

  async function salvarBase(base) {
    await fs.mkdir(dir, { recursive: true });
    await writeFileAtomic(arquivoDaBase, JSON.stringify(base));
  }

  /** Guarda a versão daqui que perdeu num conflito, para ninguém perder trabalho sem rastro. */
  async function guardarConflito(id, nome, escrever) {
    const pasta = path.join(pastaDeConflitos, id);
    await fs.mkdir(pasta, { recursive: true });
    const carimbo = agora().toISOString().replace(/[:.]/g, "-");
    await escrever(path.join(pasta, `${carimbo}-${nome.replace(/[\\/]/g, "__")}`));
    const guardados = (await fs.readdir(pasta)).sort();
    for (const antigo of guardados.slice(0, Math.max(0, guardados.length - MAX_CONFLITOS_GUARDADOS))) {
      await fs.rm(path.join(pasta, antigo), { force: true });
    }
  }

  /** O repositório como está agora: por projeto, as seções e os arquivos. */
  async function lerRemoto(base, resumo) {
    const raiz = path.join(clone, "projetos");
    /** @type {Map<string, { secoes: Record<string, any>, arquivos: Map<string, any>, invalido?: string }>} */
    const remotos = new Map();
    let pastas = [];
    try {
      pastas = await fs.readdir(raiz, { withFileTypes: true });
    } catch (erro) {
      if (erro?.code !== "ENOENT") throw erro;
    }

    for (const pasta of pastas) {
      if (!pasta.isDirectory() || !isLocalProjectId(pasta.name)) continue;
      const id = pasta.name;
      const registro = { secoes: {}, arquivos: new Map() };

      try {
        const bruto = await fs.readFile(path.join(raiz, id, "projeto.json"), "utf8");
        const json = JSON.parse(bruto);
        if (json?.formato > FORMATO) throw new Error("foi gravado por uma versão mais nova do painel");
        if (json?.id !== id) throw new Error("o id dentro do arquivo não é o da pasta");
        registro.secoes = json.secoes && typeof json.secoes === "object" ? json.secoes : {};
      } catch (erro) {
        if (erro?.code !== "ENOENT") {
          // Ilegível não é o mesmo que ausente: tratar como ausente excluiria o projeto aqui.
          remotos.set(id, { ...registro, invalido: `projeto.json inválido (${erro.message})` });
          continue;
        }
      }

      const { arquivos } = await varrerArquivos(path.join(raiz, id, "arquivos"), base.cache, { chavePrefixo: `remoto:${id}/` });
      for (const [noRepositorio, info] of arquivos) {
        try {
          registro.arquivos.set(cleanRelativePath(caminhoDoRepositorio(noRepositorio)), info);
        } catch {
          resumo.ignorados.push({ caminho: `${id}/${noRepositorio}`, motivo: "nome que este sistema não aceita" });
        }
      }
      remotos.set(id, registro);
    }
    return remotos;
  }

  const pastaDoProjeto = (id) => path.join(projetosDir, id);
  const arquivoLocal = (id, relativo) => path.join(pastaDoProjeto(id), ...relativo.split("/"));
  const arquivoNoClone = (id, relativo) => path.join(clone, "projetos", id, "arquivos", ...caminhoParaORepositorio(relativo).split("/"));

  /**
   * Um passo. Devolve `true` quando o GitHub andou durante ele (envio recusado)
   * e vale repetir.
   *
   * @param {{ por: string | null, repo: { nome: string, branch: string }, resumo: ReturnType<typeof resumoVazio> }} ctx
   */
  async function passo({ por, repo, resumo }) {
    const base = await lerBase();
    await git.alinhar({ dir: clone, repo: repo.nome, branch: repo.branch });
    const remotos = await lerRemoto(base, resumo);
    const data = await read();

    /* ---------- planejar: tudo decidido antes de mexer em qualquer coisa ---------- */
    const ids = [...new Set([...data.localProjects.map((p) => p.id), ...remotos.keys()])];
    const planos = [];
    for (const id of ids) {
      const remoto = remotos.get(id);
      if (remoto?.invalido) {
        resumo.ignorados.push({ caminho: `projetos/${id}`, motivo: remoto.invalido });
        continue;
      }
      const aqui = montarSecoes(data, id);
      const baseDoProjeto = base.projetos[id] ?? { secoes: {}, arquivos: {} };
      /** @type {Record<string, any>} */
      const secoes = {};
      for (const nome of SECOES) {
        const vAqui = aqui[nome];
        const vRemoto = remoto?.secoes?.[nome] ?? null;
        const hAqui = hashDe(vAqui);
        const hRemoto = hashDe(vRemoto);
        const b = baseDoProjeto.secoes[nome] ?? { aqui: null, remoto: null };
        secoes[nome] = { decisao: decidir(hAqui, hRemoto, b.aqui, b.remoto), vAqui, vRemoto, hAqui, hRemoto };
      }
      const p = secoes.projeto;
      const existia = p.vAqui != null || p.vRemoto != null;
      const existeDepois = p.decisao === "enviar" ? p.vAqui != null : p.decisao === "igual" ? p.vAqui != null : p.vRemoto != null;
      if (!existia && !baseDoProjeto.secoes.projeto) continue;
      planos.push({ id, remoto, secoes, baseDoProjeto, existeDepois, arquivos: /** @type {any[]} */ ([]) });
    }

    const excluidosAqui = planos.filter((p) => !p.existeDepois && p.secoes.projeto.vAqui != null);
    if (excluidosAqui.length > MAX_EXCLUSOES_DE_UMA_VEZ && excluidosAqui.length > data.localProjects.length / 2) {
      throw new Error(
        `A sincronização apagaria ${excluidosAqui.length} dos ${data.localProjects.length} projetos daqui porque sumiram do repositório. Isso parece o repositório errado ou vazio; nada foi alterado.`,
      );
    }

    for (const plano of planos) {
      if (!plano.existeDepois) continue;
      const { arquivos: locais, grandes } = await varrerArquivos(pastaDoProjeto(plano.id), base.cache, { chavePrefixo: `aqui:${plano.id}/` });
      for (const grande of grandes) {
        resumo.ignorados.push({ caminho: `${plano.id}/${grande.caminho}`, motivo: "passa de 99 MB, o limite do GitHub" });
      }
      const doRemoto = plano.remoto?.arquivos ?? new Map();
      const baseDeArquivos = plano.baseDoProjeto.arquivos;
      const caminhos = new Set([...locais.keys(), ...doRemoto.keys(), ...Object.keys(baseDeArquivos)]);
      for (const caminho of caminhos) {
        const l = locais.get(caminho);
        const r = doRemoto.get(caminho);
        const b = baseDeArquivos[caminho] ?? { aqui: null, remoto: null };
        // Um arquivo grande demais para subir não é "apagado aqui": fica como está.
        if (!l && grandes.some((g) => g.caminho === caminho)) continue;
        plano.arquivos.push({
          caminho,
          decisao: decidir(l?.sha ?? null, r?.sha ?? null, b.aqui, b.remoto),
          aqui: l ?? null,
          remoto: r ?? null,
        });
      }
    }

    /* ---------- aplicar ---------- */
    /** O que só vale na base depois que o envio dá certo. */
    const aposOEnvio = [];
    let mudouAqui = false;
    let mudouNoClone = false;

    for (const plano of planos) {
      const { id, secoes } = plano;
      const projeto = secoes.projeto;

      if (!plano.existeDepois) {
        if (projeto.decisao === "enviar") {
          // Excluído aqui: sai do repositório (o que estava lá).
          if (projeto.vRemoto != null || plano.remoto?.arquivos.size) {
            await fs.rm(path.join(clone, "projetos", id), { recursive: true, force: true });
            mudouNoClone = true;
            resumo.projetosExcluidos += 1;
          }
          aposOEnvio.push(() => delete base.projetos[id]);
        } else if (projeto.vAqui != null) {
          // Excluído no outro PC: sai daqui.
          if (projeto.decisao === "conflito") {
            await guardarConflito(id, "projeto.json", (destino) => fs.writeFile(destino, jsonEstavel(plano.secoes, 2)));
            resumo.conflitos += 1;
          }
          aplicarSecao(data, id, "projeto", null);
          await fs.rm(pastaDoProjeto(id), { recursive: true, force: true, maxRetries: 3 });
          mudouAqui = true;
          resumo.projetosExcluidos += 1;
          delete base.projetos[id];
        } else {
          delete base.projetos[id];
        }
        continue;
      }

      const novo = projeto.vAqui == null && projeto.vRemoto != null;
      const nasceuAqui = projeto.vAqui != null && projeto.vRemoto == null;
      /** O que a base passa a saber agora (`null` apaga a entrada). */
      const imediato = { secoes: {}, arquivos: {} };
      /** O que ela só sabe depois que o envio der certo. */
      const depois = { secoes: {}, arquivos: {} };
      const remotoFinal = { ...(plano.remoto?.secoes ?? {}) };
      let reescrever = !plano.remoto || !Object.keys(plano.remoto.secoes).length;

      for (const nome of SECOES) {
        const s = secoes[nome];
        if (s.decisao === "enviar") {
          if (s.vAqui == null) delete remotoFinal[nome];
          else remotoFinal[nome] = s.vAqui;
          reescrever = true;
          depois.secoes[nome] = { aqui: s.hAqui, remoto: s.hAqui };
        } else if (s.decisao === "igual") {
          imediato.secoes[nome] = { aqui: s.hAqui, remoto: s.hRemoto };
        } else {
          // receber ou conflito: a versão do repositório vale. Se algo mexeu na seção
          // aqui entre o planejamento e agora, fica para o próximo passo.
          if (hashDe(montarSecoes(data, id)[nome]) !== s.hAqui) continue;
          if (s.decisao === "conflito") {
            await guardarConflito(id, `${nome}.json`, (destino) => fs.writeFile(destino, jsonEstavel(s.vAqui ?? null, 2)));
            resumo.conflitos += 1;
          }
          aplicarSecao(data, id, nome, s.vRemoto);
          mudouAqui = true;
          imediato.secoes[nome] = { aqui: hashDe(montarSecoes(data, id)[nome]), remoto: s.hRemoto };
        }
      }
      if (novo) resumo.projetosRecebidos += 1;
      if (nasceuAqui) resumo.projetosEnviados += 1;

      if (reescrever) {
        const destino = path.join(clone, "projetos", id, "projeto.json");
        await fs.mkdir(path.dirname(destino), { recursive: true });
        await fs.writeFile(destino, `${jsonEstavel({ formato: FORMATO, id, secoes: remotoFinal }, 2)}\n`);
        mudouNoClone = true;
      }

      for (const { caminho, decisao, aqui: l, remoto: r } of plano.arquivos) {
        if (decisao === "igual") {
          imediato.arquivos[caminho] = l && r ? { aqui: l.sha, remoto: r.sha } : null;
        } else if (decisao === "enviar") {
          const noClone = arquivoNoClone(id, caminho);
          if (l) {
            await copiarSemRisco(l.absoluto, noClone, renameWithRetry, staging);
            resumo.arquivosEnviados += 1;
          } else {
            await fs.rm(noClone, { force: true });
            resumo.arquivosExcluidos += 1;
          }
          mudouNoClone = true;
          depois.arquivos[caminho] = l ? { aqui: l.sha, remoto: l.sha } : null;
        } else {
          // receber ou conflito: a versão do repositório vale.
          if (decisao === "conflito" && l) {
            await guardarConflito(id, caminho, (destino) => fs.copyFile(l.absoluto, destino));
            resumo.conflitos += 1;
          }
          const destino = arquivoLocal(id, caminho);
          if (r) {
            await copiarSemRisco(r.absoluto, destino, renameWithRetry, staging);
            resumo.arquivosRecebidos += 1;
            imediato.arquivos[caminho] = { aqui: r.sha, remoto: r.sha };
          } else {
            await fs.rm(destino, { force: true });
            resumo.arquivosExcluidos += 1;
            imediato.arquivos[caminho] = null;
          }
        }
      }

      const doProjeto = (base.projetos[id] ??= { secoes: {}, arquivos: {} });
      mesclar(doProjeto, imediato);
      aposOEnvio.push(() => mesclar((base.projetos[id] ??= { secoes: {}, arquivos: {} }), depois));
    }

    if (mudouAqui) await flush();

    /* ---------- enviar ---------- */
    let repetir = false;
    if (mudouNoClone) {
      const alterados = await git.alterados(clone);
      if (alterados.length) {
        await git.commitar({ dir: clone, mensagem: `Sincronização de ${por ?? "painel"} em ${os.hostname()}`, autor: AUTOR });
        const enviado = await git.enviar({ dir: clone, branch: repo.branch });
        if (!enviado) repetir = true;
      }
    }
    if (!repetir) for (const fn of aposOEnvio) fn();

    // O que sumiu dos dois lados não precisa mais estar na base.
    for (const [id, itens] of Object.entries(base.projetos)) {
      for (const [c, v] of Object.entries(itens.arquivos)) if (!v.aqui && !v.remoto) delete itens.arquivos[c];
      if (!Object.keys(itens.secoes).length && !Object.keys(itens.arquivos).length) delete base.projetos[id];
    }
    // O cache só guarda o que ainda existe.
    base.cache = Object.fromEntries(Object.entries(base.cache).filter(([chave]) => cacheVale(chave, base, remotos)));
    await salvarBase(base);
    return repetir;
  }

  /** Uma entrada do cache vale enquanto o projeto dela existe. */
  const cacheVale = (chave, base, remotos) => {
    const id = chave.slice(chave.indexOf(":") + 1).split("/")[0];
    return Boolean(base.projetos[id]) || remotos.has(id);
  };

  /** O resultado da última sincronização fica na base: o painel o mostra depois de reiniciar. */
  async function guardarUltima() {
    try {
      const base = await lerBase();
      base.ultima = ultima;
      await salvarBase(base);
    } catch (erro) {
      log.error(`[sync] não foi possível gravar o resultado: ${erro.message}`);
    }
  }

  /**
   * @param {{ por?: string | null, criar?: boolean }} [opcoes]
   *   `criar`: cria o repositório de dados se ele não existir (só numa ação de uma pessoa).
   * @returns {Promise<Resultado>}
   */
  function sincronizar({ por = null, criar = false } = {}) {
    emAndamento ??= (async () => {
      const resumo = resumoVazio();
      const iniciadoEm = agora().toISOString();
      try {
        const repo = await repositorio.garantir({ criar });
        for (let n = 1; n <= MAX_PASSOS; n += 1) {
          const repetir = await passo({ por, repo, resumo });
          if (!repetir) break;
          if (n === MAX_PASSOS) throw new Error("O GitHub mudou a cada tentativa; tente sincronizar de novo daqui a pouco.");
        }
        ultima = { ok: true, iniciadoEm, terminadoEm: agora().toISOString(), por, ...resumo };
      } catch (erro) {
        ultima = { ok: false, iniciadoEm, terminadoEm: agora().toISOString(), por, ...resumo, erro: erro?.message ?? String(erro) };
        await guardarUltima();
        throw erro;
      }
      await guardarUltima();
      const houve = resumo.projetosRecebidos + resumo.projetosEnviados + resumo.projetosExcluidos + resumo.arquivosRecebidos + resumo.arquivosEnviados + resumo.arquivosExcluidos;
      if (houve || resumo.conflitos) log.log(`[sync] ${JSON.stringify({ ...resumo, ignorados: resumo.ignorados.length })}`);
      return ultima;
    })().finally(() => {
      emAndamento = null;
    });
    return emAndamento;
  }

  /** O último erro que foi ao log: o mesmo erro a cada ciclo seria só ruído. */
  let erroJaAvisado = null;
  /** Uma sincronização sem ninguém esperando: a falha vai ao log, uma vez por motivo. */
  async function emSegundoPlano() {
    try {
      await sincronizar({ por: "automático" });
      erroJaAvisado = null;
    } catch (erro) {
      if (erro?.message !== erroJaAvisado) log.error(`[sync] ${erro?.message}`);
      erroJaAvisado = erro?.message ?? null;
    }
  }

  /** Sincroniza daqui a pouco, juntando vários pedidos num só. */
  function agendar(ms = 45_000) {
    if (adiado) clearTimeout(adiado);
    adiado = setTimeout(() => {
      adiado = null;
      void emSegundoPlano();
    }, ms);
    adiado.unref?.();
  }

  /** Liga a sincronização periódica; `minutos` 0 deixa só a manual. */
  function iniciar({ minutos, primeiraEmMs = 20_000 }) {
    parar();
    if (!(minutos > 0)) return;
    primeiraVez = setTimeout(() => void emSegundoPlano(), primeiraEmMs);
    primeiraVez.unref?.();
    relogio = setInterval(() => void emSegundoPlano(), minutos * 60_000);
    relogio.unref?.();
  }

  function parar() {
    if (relogio) clearInterval(relogio);
    if (adiado) clearTimeout(adiado);
    if (primeiraVez) clearTimeout(primeiraVez);
    relogio = adiado = primeiraVez = null;
  }

  async function estado() {
    if (!ultima) {
      const base = await lerBase();
      ultima = base.ultima;
    }
    return { rodando: emAndamento !== null, ultima };
  }

  return { sincronizar, agendar, iniciar, parar, estado };
}

