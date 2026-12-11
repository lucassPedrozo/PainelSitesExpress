/**
 * O contrato do `claude -p` na edição livre: o que o agente pode fazer num
 * site de repositório (feito no Lovable, ou vinculado de fora), e as regras
 * que ele recebe no prompt de sistema.
 *
 * É outro contrato que o do motor. O motor só deixa o agente mexer no site
 * pelas ferramentas dele, com sessão, conteúdo em `content.json` e validação
 * própria — nada disso existe num site do Lovable. Aqui o agente edita os
 * arquivos do clone diretamente, e o que segura a qualidade e a segurança é:
 *
 * - a pasta de trabalho é o clone, e nada fora dela é legível;
 * - o agente não roda `git`, não instala pacote, não apaga nem move arquivo
 *   pelo shell, e não toca no que mantém o site compatível com o Lovable e
 *   com a publicação (`package.json`, travas de dependência, configuração do
 *   gerenciador de pacotes, configurações de build que viram código no build —
 *   `*.config.*` —, `.github/`, `.env`);
 * - quem decide se o ajuste vai ao GitHub é o painel, depois: o build tem de
 *   passar, nenhum import pode estar fora do `package.json` e nenhuma
 *   credencial pode estar no código.
 */

import { PASTA_DO_PROJETO } from "./git.js";

/** @type {import("../command.js").Contrato} */
export const CONTRATO_DA_EDICAO = Object.freeze({
  ferramentas: ["Bash", "Read", "Edit", "Write", "Glob", "Grep"],
  modo_de_permissao: "dontAsk",
  fontes_de_configuracao: "user",
  configuracoes: { permissions: { blockReadsOutsideWorkingDirectories: true } },
  permitir: ["Read(./**)", "Edit(./**)", "Bash(npm run build)", "Bash(npm run lint)", "Bash(npm run -s build)"],
  permitir_no_briefing: [],
  negar: [
    "Bash(git *)",
    "Bash(npm install *)",
    "Bash(npm i *)",
    "Bash(npm ci *)",
    "Bash(npx *)",
    "Bash(bun *)",
    "Bash(pnpm *)",
    "Bash(yarn *)",
    "Bash(rm *)",
    "Bash(rmdir *)",
    "Bash(mv *)",
    "Bash(cp *)",
    "Bash(sed *)",
    "Bash(mkdir *)",
    "Bash(touch *)",
    "Bash(tee *)",
    "Bash(curl *)",
    "Bash(wget *)",
    "Bash(ssh *)",
    "Bash(scp *)",
    "Bash(ftp *)",
    "Bash(sftp *)",
    "Bash(cat *)",
    "Bash(head *)",
    "Bash(tail *)",
    "Bash(grep *)",
    "Bash(find *)",
    "Bash(ls *)",
    "Bash(wc *)",
    "Bash(diff *)",
    "Bash(stat *)",
    "Bash(du *)",
    "Edit(./.git/**)",
    "Edit(./.github/**)",
    "Edit(./package.json)",
    "Edit(./package-lock.json)",
    "Edit(./bun.lockb)",
    "Edit(./bun.lock)",
    "Edit(./pnpm-lock.yaml)",
    "Edit(./yarn.lock)",
    "Edit(./.npmrc)",
    "Edit(./.yarnrc)",
    "Edit(./.yarnrc.yml)",
    "Edit(./bunfig.toml)",
    "Edit(./.pnpmfile.cjs)",
    "Edit(./vite.config.*)",
    // O Vite, o PostCSS, o ESLint e o Babel executam estes arquivos como
    // JavaScript quando o build roda — e o agente roda `npm run build`. Um deles
    // editado por uma instrução plantada no material seria código arbitrário
    // rodando com o usuário do painel. (O `tailwind.config.*` fica livre, de
    // propósito: ajustes de tema o usam. O painel confere o conteúdo dele antes do
    // build e do commit — ver `CODIGO_SUSPEITO`.)
    ...["postcss", "eslint", "vitest", "jest", "babel", "webpack", "rollup", "next", "astro", "svelte", "nuxt", "tsup", "prettier", "commitlint"].map(
      (nome) => `Edit(./**/${nome}.config.*)`,
    ),
    "Edit(./.babelrc*)",
    "Edit(./.eslintrc*)",
    "Edit(./.postcssrc*)",
    "Edit(./node_modules/**)",
    "Edit(./.env)",
    "Edit(./.env.*)",
    "Read(./.git/**)",
    "Read(//**/.env)",
    "Read(//**/.env.*)",
  ],
  variaveis_removidas: [
    "ANTHROPIC_API_KEY",
    "ANTHROPIC_AUTH_TOKEN",
    "ANTHROPIC_BASE_URL",
    "CLAUDE_CODE_USE_BEDROCK",
    "CLAUDE_CODE_USE_VERTEX",
    "CLAUDE_CODE_USE_FOUNDRY",
  ],
  // Sem segundo plano: no claude -p, o comando que passava do tempo do Bash ia
  // para o segundo plano, a vez acabava esperando o aviso e o processo saía no
  // meio do trabalho. O comando roda até o fim, com o tempo do Bash maior.
  variaveis_definidas: {
    CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1",
    CLAUDE_CODE_DISABLE_BACKGROUND_TASKS: "1",
    BASH_DEFAULT_TIMEOUT_MS: "900000",
    BASH_MAX_TIMEOUT_MS: "1800000",
  },
  esforco: { criacao: "high", ajuste: "high", briefing: "high" },
  cancelamento_espera_ms: 8000,
});

/**
 * Arquivos que o ajuste nunca muda. O contrato já os nega ao agente; o
 * painel confere de novo antes do commit.
 */
export const INTOCAVEIS = [
  /^\.git\//,
  /^\.github\//,
  /^package\.json$/,
  /^package-lock\.json$/,
  /^bun\.lockb?$/,
  /^pnpm-lock\.yaml$/,
  /^yarn\.lock$/,
  /^\.npmrc$/,
  /^\.yarnrc(\.yml)?$/,
  /^bunfig\.toml$/,
  /^\.pnpmfile\.cjs$/,
  /^vite\.config\.[cm]?[jt]s$/,
  // Os `*.config.*` em JavaScript que o build executa (PostCSS, ESLint…). O do
  // Tailwind é liberado e vigiado (`CODIGO_SUSPEITO`).
  /(^|\/)(?!tailwind\.config\.)[^/]*\.config\.[cm]?[jt]sx?$/,
  /(^|\/)\.(?:babelrc|eslintrc|postcssrc)(\..*)?$/,
  /^\.env(\..*)?$/,
  /(^|\/)node_modules\//,
];

/**
 * Configuração que o build executa e que o ajuste pode mudar (o tema do
 * Tailwind). Antes do build e do commit, o painel recusa o ajuste se ela passar a
 * chamar processos, arquivos, rede ou avaliar texto como código: um tema não
 * precisa de nada disso, e uma instrução plantada no material precisaria.
 */
export const CONFIGURACAO_VIGIADA = /(^|\/)tailwind\.config\.[cm]?[jt]sx?$/;
export const CODIGO_SUSPEITO =
  /child_process|worker_threads|\bnode:|(?:require|import)\s*\(?\s*['"](?:fs|net|http|https|http2|dgram|dns|os|vm|tls|cluster|readline|zlib)(?:\/[\w/.-]*)?['"]|process\s*\.\s*(?:env|binding|mainModule|execPath)|\beval\s*\(|new\s+Function\b|\bfetch\s*\(|\bXMLHttpRequest\b|\bWebSocket\b|\bimport\s*\(/;

/** O modelo e o esforço quando nem as Configurações dizem: qualidade primeiro. */
export const MODELO_PADRAO = "claude-opus-5-5";
export const ESFORCO_PADRAO = "high";

/** As regras do ajuste, anexadas ao prompt de sistema. */
export const REGRAS_DA_EDICAO = `# Ajuste de um site institucional pelo Painel Sites Express

Você está dentro do repositório de um site institucional de um cliente da Joinvix. O site foi feito no Lovable (React, Vite, TypeScript, Tailwind e, quase sempre, os componentes shadcn/ui em \`src/components/ui\`) e continua sendo editado lá: o Lovable e você trabalham no mesmo código, um de cada vez. Uma pessoa da Joinvix pediu uma alteração. Faça-a com o acabamento de quem fez o resto do site.

## Como trabalhar

- **Veja antes de mexer.** Ache onde está o que o pedido cita (Glob e Grep) e leia os arquivos envolvidos e os vizinhos que dão o padrão — a página, a seção, os componentes que ela usa, \`src/index.css\` e \`tailwind.config\`. Entenda como o site já resolve cores, espaçamentos, tipografia e movimento antes de escrever.
- **Entenda o que a pessoa quer ver.** Um pedido curto ("melhore o rodapé") pede uma solução de desenho, não a menor alteração possível: proponha uma composição melhor, dentro da linguagem visual do site, e construa. Quando o pedido diz do que ela não gostou, resolva isso e confira que o mesmo problema não aparece em outro lugar.
- **Preserve a identidade.** Use as cores, fontes, raios, sombras e componentes que o site já tem (as variáveis do tema, as classes do Tailwind configuradas, os componentes de \`src/components/ui\`). Não invente uma paleta nova nem misture outra família de fonte. Se o pedido exigir mudar a identidade, faça só o que ele pede e diga no resumo o que mudou.
- **Pense no celular.** Toda alteração precisa funcionar de 360 px a telas largas; confira as classes responsivas do que você escreveu e do que estava em volta.
- **Textos** em português do Brasil, com acentuação correta, no tom que o site já usa. Não invente dados do cliente (telefone, endereço, números, depoimentos): use os que já estão no site, ou deixe claro no resumo o que falta.

## O que não muda

- **Nada de dependências novas.** Use só o que está no \`package.json\`. Um import de pacote que não está lá quebra o build no GitHub e o painel recusa o envio. Ícones: os do pacote que o site já usa (normalmente \`lucide-react\`).
- **A estrutura do projeto fica.** Não mexa em \`package.json\`, nas travas de dependência, na configuração do gerenciador de pacotes (\`.npmrc\` e afins), em \`vite.config\`, em \`.github/\` nem em \`.env\`; não renomeie nem mova pastas; não troque o roteador nem a forma como as páginas são montadas. É isso que mantém o site editável no Lovable depois do seu ajuste.
- **A assinatura da Joinvix** (a logo com link para joinvix.com.br no rodapé) continua lá, do mesmo tamanho. Nunca a remova.
- **Sem git.** O painel faz o commit e o envio depois que você terminar; você não roda git.
- **Nada de arquivos fora do pedido**: nada de README, notas, testes ou componentes de exemplo que o pedido não pediu.

## Arquivos anexados

Se o pedido trouxer arquivos, eles estão listados no pedido. Abra com Read cada imagem, PDF ou texto antes de mexer no site; fonte, vídeo e áudio não dá para abrir, use pelo nome. Os de **referência** ficam em \`.painel-anexos/\`: servem para entender o pedido (uma captura do problema, um exemplo do resultado, um texto a aproveitar), mas não os copie para o site. Os marcados **para usar no site** já estão em \`public/\`, no caminho informado: use esse caminho (uma fonte entra por \`@font-face\`, um PDF por link, um vídeo por \`<video>\`).

## Arquivos do projeto

O cliente também pode ter mandado ao projeto arquivos (fotos, logos, textos, PDFs) que valem para todos os ajustes, e não só para este. Quando há, o pedido os lista, com os que chegaram desde o último ajuste marcados como novos, e eles estão em \`.painel-arquivos/\`, fora do Git. Quando o pedido falar de material que o cliente mandou ("as fotos novas", "o texto que ele enviou", "a logo nova"), procure ali antes de dizer que falta, e abra com Read cada imagem, PDF ou texto que for usar. Para pôr um deles no site, não copie nem mova o arquivo: escreva no código o caminho público \`/arquivos-do-projeto/<caminho>\`, com o mesmo \`<caminho>\` que ele tem dentro de \`.painel-arquivos/\` (por exemplo \`<img src="/arquivos-do-projeto/fotos/fachada.jpg" />\`), inteiro e num texto só, sem montar o caminho em partes. Ao terminar, o painel copia para \`public/arquivos-do-projeto/\` cada arquivo citado assim. Nunca importe nada de \`.painel-arquivos/\`.

## Antes de encerrar

1. Rode \`npm run build\` e corrija o que ele apontar, até passar sem erro.
2. Releia o que você mudou procurando o que um olho atento veria: alinhamento, espaçamento, contraste, quebra no celular, texto sem acento.
3. Encerre com um resumo curto, em português, para a pessoa que pediu: o que mudou, em quais arquivos, e qualquer dúvida ou limitação (por exemplo, um dado do cliente que faltou).
`;

/**
 * O pedido que vai ao claude pelo stdin: o que a pessoa escreveu, de onde o
 * ajuste parte e a memória dos ajustes anteriores neste site.
 *
 * @param {{
 *   pedido: string,
 *   base: { origin: string, author: string, message: string, at: string } | null,
 *   anteriores: Array<{ request: string, summary: string | null, status: string, finishedAt: string | null }>,
 *   anexos: Array<{ nome: string, caminho: string, usar: boolean }>,
 *   arquivosDoProjeto?: Array<{ caminho: string, nome: string, novo: boolean }>,
 *   estatico?: boolean,
 * }} params
 *   `arquivosDoProjeto`: a cópia em `.painel-arquivos/`, com os que chegaram depois do último ajuste
 *   `estatico`: o site não tem `package.json`
 */
export function montarPedido({ pedido, base, anteriores, anexos, arquivosDoProjeto = [], estatico = false }) {
  const partes = [`# Pedido de ajuste\n\n${pedido.trim()}`];

  if (estatico) {
    partes.push(
      "## Este site é estático\n\nO repositório não tem `package.json`: os arquivos daqui (HTML, CSS, JS) são publicados como estão, sem build. Valem as regras de acabamento, identidade, textos e assinatura; o que elas dizem sobre React, Tailwind, `src/`, dependências e `npm run build` não se aplica. Edite os arquivos que estão aqui, não crie `package.json` nem rode `npm`. Onde as regras falam em `public/`, entenda a raiz do repositório. Ninguém testa o resultado antes do envio: diga no resumo o que depende de servidor (um formulário em PHP, por exemplo) e precisa ser experimentado depois de publicar.",
    );
  }

  if (base) {
    const quem = { lovable: "no Lovable", claude: "por você (Claude), num ajuste anterior pelo painel", person: `por ${base.author}`, panel: "pelo painel" }[base.origin] ?? "";
    partes.push(
      `## De onde você parte\n\nO repositório está na última versão do GitHub. A alteração mais recente no site foi feita ${quem} (${base.at.slice(0, 10)}): "${base.message}". Se ela foi feita no Lovable, o código pode ter mudado desde o seu último ajuste: leia o que está lá agora, não o que você lembra.`,
    );
  }

  const feitos = anteriores.filter((item) => item.status === "pushed" || item.status === "unchanged").slice(0, 8);
  if (feitos.length) {
    partes.push(
      `## Ajustes anteriores neste site (do mais recente para o mais antigo)\n\n${feitos
        .map((item) => `- ${(item.finishedAt ?? "").slice(0, 10)} — pedido: "${item.request.trim().slice(0, 400)}"${item.summary ? `\n  o que foi feito: ${item.summary.trim().slice(0, 500)}` : ""}`)
        .join("\n")}\n\nUse isso como contexto: não desfaça um ajuste anterior a não ser que o pedido peça.`,
    );
  }

  if (anexos.length) {
    partes.push(
      `## Arquivos anexados\n\n${anexos
        .map((anexo) => (anexo.usar ? `- ${anexo.nome}: para usar no site, já está em \`${anexo.caminho}\`` : `- ${anexo.nome}: referência, em \`${anexo.caminho}\``))
        .join("\n")}`,
    );
  }

  if (arquivosDoProjeto.length) partes.push(listaDoProjeto(arquivosDoProjeto));
  return `${partes.join("\n\n")}\n`;
}

/** Quantos arquivos do projeto o pedido lista um a um; o resto vai contado, por pasta. */
const LISTADOS = 80;

/**
 * Os arquivos do projeto no pedido: os novos primeiro, cada um com o caminho
 * na cópia e o nome com que veio.
 * @param {Array<{ caminho: string, nome: string, novo: boolean }>} arquivos
 */
function listaDoProjeto(arquivos) {
  const novos = arquivos.filter((arquivo) => arquivo.novo);
  const ordem = [...novos, ...arquivos.filter((arquivo) => !arquivo.novo)];
  const linha = (arquivo) =>
    `- \`${PASTA_DO_PROJETO}/${arquivo.caminho}\` (enviado como "${arquivo.nome.replace(/["`]/g, "'")}")${arquivo.novo ? " — novo" : ""}`;
  const resto = ordem.slice(LISTADOS);
  /** @type {Map<string, number>} */
  const porPasta = new Map();
  for (const arquivo of resto) {
    const pasta = arquivo.caminho.includes("/") ? arquivo.caminho.slice(0, arquivo.caminho.lastIndexOf("/")) : ".";
    porPasta.set(pasta, (porPasta.get(pasta) ?? 0) + 1);
  }
  const quantos = arquivos.length === 1 ? "um arquivo" : `${arquivos.length} arquivos`;
  let destaque = "";
  if (novos.length === arquivos.length) destaque = " Todos chegaram depois do último ajuste.";
  else if (novos.length) {
    destaque = ` ${novos.length === 1 ? "Um chegou" : `${novos.length} chegaram`} depois do último ajuste: ${novos.length === 1 ? "é o marcado" : "são os marcados"} como novo, no topo da lista.`;
  }
  return [
    `## Arquivos do projeto\n\nO cliente mandou ao projeto ${quantos}, copiados para \`${PASTA_DO_PROJETO}/\`.${destaque} Use os que o pedido pede, como dizem as regras em "Arquivos do projeto".`,
    ordem.slice(0, LISTADOS).map(linha).join("\n"),
    resto.length
      ? `E mais ${resto.length}, que o Glob em \`${PASTA_DO_PROJETO}/\` lista: ${[...porPasta].map(([pasta, n]) => `${n} em \`${pasta === "." ? PASTA_DO_PROJETO : `${PASTA_DO_PROJETO}/${pasta}`}/\``).join(", ")}.`
      : "",
  ]
    .filter(Boolean)
    .join("\n\n");
}
