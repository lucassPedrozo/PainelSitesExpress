# Guia de exportação — levar o painel para outro computador

Para quem **entrega** o painel a outra pessoa (você, antes das férias, por exemplo). O
passo a passo de quem **recebe** e instala está em [`OPERADOR.md`](OPERADOR.md); a
explicação técnica, em [`GUIA-TECNICO.md`](GUIA-TECNICO.md).

Resumo: você gera um `.zip` com o código e um `.env` pronto para o operador; ele instala,
confere com `npm run doctor` e sobe o painel **no computador dele**. O painel só atende a
própria máquina por padrão, então ele funciona em qualquer rede, sem lista de IPs.

## 1. Antes de exportar

1. **O que está nesta pasta é o que vai.** O `.zip` leva os arquivos do Git *e* os novos
   que não estão no `.gitignore`, na versão que está no disco — inclusive o que ainda não
   foi commitado. Commite (ou descarte) o que não deve ir.
2. **Confira que a pasta está saudável:**

   ```bash
   npm run check            # lint, tipos, testes e build
   npm run segredos -- --arvore
   ```

3. **Decida de quem serão as credenciais.** O `.env` leva o token do GitHub (preso à conta
   de uma pessoa), a senha do FTP da área de aprovação, o token do BetterLinks e as chaves
   de Gemini e Pixabay. O melhor é o operador criar o **próprio** token do GitHub (cada
   ação fica no nome certo e cada um revoga o seu). Se for entregar os seus, lembre de
   trocá-los na volta (seção 7).
4. **A conta do Claude é dele.** O painel só executa o Claude por uma conta
   `@joinvix.com.br` logada **naquela máquina**, e consome a assinatura de quem está logado.
   Nada disso viaja no pacote.

## 2. Escolher o pacote

```bash
npm run exportar -- --motor --env            # o usual
npm run exportar -- --motor --env --dados    # idem, com o estado atual do painel
```

| Opção | O que acrescenta |
| --- | --- |
| *(nenhuma)* | O código do painel. |
| `--motor` | A pasta `joinvixable/` (prompts, seções, template e pipeline). Sem ela o painel sobe, mas o motor Claude aparece como "não instalado". Só use se for dar o motor a essa pessoa. |
| `--env` | Um `.env` para o operador, **fora** do `.zip` (seção 4). |
| `--dados` | Uma cópia do estado: `painel.json` (etapas, etiquetas, apelidos, responsáveis, chaves de acesso em hash) e os arquivos dos projetos criados no painel. |
| `--saida <pasta>` | Onde gravar. Padrão: `exportacao/` (já ignorada pelo Git). |

Sai em `exportacao/painel-sites-express-AAAA-MM-DD.zip` (e `env-do-operador.txt`, com
`--env`). **Nunca** entram no `.zip`: `.env`, a chave do Google, `server/data/` (exceto o
que `--dados` escolhe), logs, `node_modules/`, o histórico do Git e o `.exe` do lançador
(o operador o recompila com `launcher/build.ps1`).

## 3. O que entregar, e como

| Item | Como entregar |
| --- | --- |
| `painel-sites-express-….zip` | Qualquer meio da empresa: não tem segredos. |
| `env-do-operador.txt` | **Canal seguro** (nunca e-mail aberto, chat público, repositório). Tem segredos de verdade. Peça para ele renomear para `.env` e **apague o arquivo enviado** de onde passou. |
| O `.json` da service account do Google | À parte, também por canal seguro. O nome do arquivo está em `GOOGLE_CREDENTIALS_PATH`. |
| Nada mais | Node 22, Git, Claude Code (login `@joinvix.com.br`) e Chrome/Edge ele instala (OPERADOR, seção 3). |

## 4. O `.env` do operador

`--env` parte do **seu** `.env` e muda só o que precisa mudar:

- `SERVER_HOST=127.0.0.1`, `PANEL_ALLOW_EXTERNAL=0` e sem `PANEL_ALLOWED_IPS`,
  `PANEL_TRUST_PROXY` e `LAN_ALLOWED_HOSTS`: **a rede fica fechada**, só a própria máquina.
- `PANEL_ACCESS_TOKEN` **novo**: a chave de administrador dele. A sua não viaja.

Todo o resto (Drive, GitHub, FTP, Gemini…) vem igual ao seu. O relatório do comando lista
os **nomes** das chaves, nunca os valores. Abra o arquivo antes de enviar e ajuste o que
quiser, por exemplo:

- o `GITHUB_TOKEN`, se ele for usar o dele (token *fine-grained*, prefixo `github_pat_`);
- `PANEL_SYNC_REPO`, se for compartilhar os projetos criados no painel (seção 5);
- `CLAUDE_ENABLE_GENERATION`: com `0`, o painel monta e confere o pedido mas **não gasta**
  nada. Deixe `1` só se ele deve gerar sites.

Se for abrir o painel a outras máquinas (Tailscale, túnel), isso é uma decisão à parte, com
chave de 24+ caracteres: OPERADOR, seção 6.

## 5. Os dados: três jeitos

Cada computador tem o **seu** banco (`server/data/painel.json`) e os **seus** arquivos de
projeto. Escolha como o operador começa e como vocês dois enxergam os mesmos projetos:

1. **Começar do zero.** Sem `--dados`: o painel dele nasce vazio. Os sites já publicados
   continuam sendo lidos do Drive e do GitHub; o que se perde é só o que mora no banco
   (etapas marcadas à mão, etiquetas, apelidos).
2. **Uma cópia única.** Com `--dados`: ele começa com o seu estado de hoje. Depois disso
   os dois bancos **divergem**: o que cada um marcar não aparece no outro. Serve para quem
   assume o trabalho no seu lugar.
3. **Projetos criados no painel, compartilhados.** Os projetos "locais" (sem pasta no
   Drive) passam a ser sincronizados por um **repositório privado** da organização: um
   cria, o outro vê. Ponha o mesmo `PANEL_SYNC_REPO=` no `.env` dos dois e clique na
   nuvem do cabeçalho (OPERADOR, seção 5). Combine com `--dados` para ele já começar com
   o estado atual: o painel entende que o que já é igual nos dois lados não mudou.

O que **nenhum** dos três leva: a pasta de trabalho do motor Claude (`server/data/joinvixable/`,
gigabytes), as sessões abertas e o login do Lovable (são da máquina e da pessoa). Se ele
precisar gerar de novo um site que você gerou, copie a pasta daquele projeto à mão.

## 6. Conferir no computador dele

Ele segue OPERADOR, seções 3 e 4. Em resumo, na pasta descompactada:

```bash
npm run setup      # instala tudo
# colocar o .env e o .json da Google na raiz
npm run doctor     # diz item por item o que falta, sem gastar nada
npm run build
npm start          # abre em http://localhost:3333
```

Entra com a chave nova do `.env` dele. Peça que confirme: a lista de projetos carrega
(Drive e GitHub ok), a conta do Claude aparece como a dele e, se usar a sincronização, a
nuvem do cabeçalho conclui sem erro. Para atualizar depois: um `.zip` novo por cima, e
`npm run setup` e `npm run build` de novo; o `.env` e `server/data/` ficam como estão.

## 7. Quando você voltar

- **Troque o que foi emprestado:** se entregou o seu `GITHUB_TOKEN`, a senha do FTP, o
  token do BetterLinks ou as chaves de Gemini/Pixabay, gere novos e revogue os antigos;
  e peça que ele apague o `.env` e a pasta do painel (ou troque a chave de administrador dele).
- **Traga o que ele criou:** com a sincronização ligada, basta sincronizar. Sem ela, peça o
  `server/data/painel.json` e `server/data/projetos/` dele e confira antes de sobrescrever
  os seus: **substituir um pelo outro apaga o que só existir no que for sobrescrito**.
- **Se o computador dele for perdido ou o acesso vazar:** OPERADOR, seção 5 ("Se o
  computador for perdido…").

## 8. Problemas comuns

| Sintoma | O que fazer |
| --- | --- |
| `npm run doctor` aponta `[FALTA]` | Resolva o item (ele diz como) e rode de novo; `[aviso]` não impede de usar. |
| O painel não sobe e fala em chave | Com acesso externo a chave precisa de 24+ caracteres; `npm run chave` gera uma. |
| "Conta do Claude não é @joinvix.com.br" | Rodar `claude` no terminal dele e entrar com a conta da empresa. |
| Sincronização falha por permissão | O token precisa de acesso à organização e, na primeira vez, de *Administration: Read and write* para criar o repositório. |
| Quer só o código, sem nada da sua máquina | `npm run exportar` sem opções. |
