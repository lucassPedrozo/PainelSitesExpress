# Auditoria de segurança — 11/12/2026

Escopo: o painel inteiro (API, interface, motor Claude, publicação, configuração,
scripts e dependências), avaliado para o cenário **novo**: painel exportado para outro
operador, usado em redes diferentes e, opcionalmente, alcançável de fora da rede da
Joinvix. O modelo de ameaça passou a ser um atacante na internet sem chave, e um usuário
com chave de poucas permissões tentando escalar.

Método: leitura do código por três frentes independentes (rotas e autenticação; motor
Claude, cópia e extração; publicação, configuração e interface), `npm audit`, varredura de
segredos, e reprodução em instância isolada (dados temporários, porta própria) dos achados
que podiam ser provados. O painel em uso não foi tocado.

## Resumo

| Status | Quantos |
| --- | --- |
| Corrigido, com teste automatizado novo (#1–6, 9, 10) | 8 |
| Corrigido, sem teste novo (#7, 8, 11, 12, 13) ou coberto pela suíte existente (#14) | 6 |
| Risco aceito, documentado | 3 |
| **Aberto — pede decisão ou trabalho maior (A–L)** | 12 |

O mais grave estava **já em produção**: qualquer pessoa que alcançasse a porta (na LAN)
virava administrador digitando `/API/...` em maiúsculas. Está corrigido.

## Corrigido

| # | Achado | Gravidade | Como foi corrigido |
| --- | --- | --- | --- |
| 1 | **Desvio total da autenticação com `/API/...`.** O Express casa rotas sem diferenciar maiúsculas; a autenticação diferenciava. `GET /API/me` sem chave devolvia 200 com todas as permissões; `GET /API/access-keys` listava as chaves. Reproduzido. | Crítico | `case sensitive routing` ligado e a autenticação passou a comparar sem diferenciar maiúsculas (duas travas independentes). Teste de regressão: falha sem a correção, passa com ela. |
| 2 | **Política de rede presa a "IP da Joinvix".** Público, proxy e túnel eram recusados; quem "consertasse" tirando a checagem faria todo visitante parecer `127.0.0.1` (loopback), e o loopback tem privilégios (painel sem chave, administrar chaves). | Alto | Política configurável pelo `.env` (`PANEL_ALLOW_EXTERNAL`, `PANEL_ALLOWED_IPS`, `PANEL_TRUST_PROXY`, `LAN_ALLOWED_HOSTS`). O IP real vem de `X-Forwarded-For` lido da direita, só de proxy listado; um IP inventado pelo visitante não o promove a loopback. Chave obrigatória atrás de proxy e 24+ caracteres com acesso externo — o painel não sobe sem isso. |
| 3 | **Bloqueio de tentativas por IP do socket**: atrás de proxy, cinco erros de um atacante bloqueavam todos; e quem troca de IP escapava. | Alto | Usa o IP real. Testado: errar a chave de um IP não bloqueia outro. |
| 4 | **`configurar` equivalia a administrador**: quem tinha só essa permissão trocava `PANEL_ACCESS_TOKEN` (virando o admin), a rede e os programas que o painel executa (`CLAUDE_BIN`, `CLAUDE_BROWSER_PATH`). | Alto | Essas chaves só mudam pela chave mestra (`/api/settings` e `/api/deploy/config`). |
| 5 | **Cookie de sessão sem `Secure`** e sem HSTS. | Médio | `Secure` e HSTS automáticos quando a conexão é HTTPS (direta ou pelo proxy confiável). |
| 6 | **Inundação de sessões**: cada pedido com `Authorization` e sem cookie criava uma sessão de 7 dias e regravava o arquivo todo. | Médio | Teto de 20 sessões por chave; as mais antigas caem. |
| 7 | **Limites compartilhados por IP** (publicações, testes): atrás de proxy, um usuário esgotava a cota de todos. | Médio | Contados por chave (ou IP real, sem chave). |
| 8 | **`.env` regravado sem atomicidade**, por dois caminhos; uma queda truncava o arquivo e perdia todos os segredos. | Médio | Um só escritor: arquivo temporário, `fsync`, troca; modo 0600. |
| 9 | **Senha com aspas ou barra era regravada corrompida** (o `dotenv` não desfaz o escape que o painel fazia). Um teste existente fixava o comportamento errado e escondia o bug. | Médio (funcional) | Aspas escolhidas pelo conteúdo; teste de ida e volta pelo próprio `dotenv`. |
| 10 | **ReDoS que trava o painel inteiro**: CSS de site copiado (`url(` sem fechar) e XML de `.docx`/`.xlsx` hostis seguravam o Node por dezenas de segundos (meio MB bastava) — e com ele a API toda. | Alto | Varredura linear. 500 KB de CSS hostil: de ~23 s para 3 ms. Teste de regressão. |
| 11 | **Edição livre executava código plantado**: o agente podia reescrever `postcss.config.*`, `eslint.config.*` etc., que o build executa com os privilégios do usuário (instrução maliciosa num anexo ou no repositório). | Crítico (condicional) | Edição desses arquivos negada ao agente e ao commit (`INTOCAVEIS`). O `tailwind.config.*` continua livre (decisão de produto, fixada em teste), mas o painel recusa o ajuste se ele passar a chamar processo, arquivo, rede ou `eval`, antes do build e do commit. **Resíduo:** o `npm run build` que o próprio agente roda durante a sessão executaria um `tailwind.config` malicioso antes dessa conferência (item D abaixo). |
| 12 | **Vincular repositório de qualquer dono** quando a organização não estava configurada (o painel clona e roda o build do que estiver vinculado). | Médio | Exige a organização configurada. |
| 13 | **Lista de IPs bloqueados na cópia de sites** deixava passar `::127.0.0.1`, 6to4, Teredo, `fec0::/10`. | Baixo | Faixas adicionadas. |
| 14 | **Dependências com vulnerabilidade crítica/alta**, entre elas `proxy-addr` (falsificação de IP — justamente o que a confiança em proxy usa), `body-parser`, `qs`, `cross-spawn`, `brace-expansion`, `vite`. | Crítico | `npm audit fix` (sem `--force`) no servidor e na interface; 666 testes do servidor seguem passando. |

## Risco aceito

| Achado | Motivo |
| --- | --- |
| 6 avisos moderados no servidor (`googleapis` → `gaxios` → `rimraf` → `glob` → `minimatch`) | Sem versão corrigida publicada. Exige que um padrão de glob venha de um atacante; o painel nunca passa um. Reavaliar a cada `npm audit`. |
| Avisos críticos/altos restantes na interface (`vitest`/`tinypool`, ferramentas de desenvolvimento) | Só existem no ambiente de desenvolvimento; a interface em produção é um conjunto de arquivos estáticos compilados. A correção exige subir o `vitest` (mudança incompatível). |
| `style-src 'unsafe-inline'` no CSP | O Radix posiciona popovers por atributo `style`. |

## Aberto

Ordenado pelo que eu atacaria primeiro. **Nada aqui foi alterado**, ou porque muda um
comportamento de que a equipe depende, ou porque o ganho é incerto sem teste real.

| # | O que | Por quê está aberto / o que decidir |
| --- | --- | --- |
| A | **Workflows dos clientes: o `npm install` e o build rodam no mesmo job que depois recebe a senha do FTP** (`deploy-via-ftp.yml`, `dev-area-via-ftp.yml`). Um pacote npm comprometido pode, via `$GITHUB_ENV`, executar código no passo que tem a senha. Correção: dois jobs (build sem segredos, deploy só com o artefato). | Decisão de 19/10 deixou os workflows dos clientes como estão, e mexer neles muda a versão do modelo em todos os repositórios. Recomendo reabrir. |
| B | **`build.yml` roda em `pull_request` com `BUILD_ENV_FILE`**: um PR de colaborador exfiltra as variáveis de build. | Idem. Tirar o evento ou não passar o segredo nele. |
| C | **Site estático sem `package.json` publica a raiz do repositório inteira** (só `.git*` e `node_modules` saem). Um `.env` ou `.md` commitado vai ao ar. | Idem. Acrescentar exclusões. |
| D | **Agente `claude -p` e o shell**: o contrato nega comandos de leitura por lista de negação (`cat`, `head`, `grep`…). Outros (`sort`, `cut`, `file`, `echo $VAR`) podem ler fora das regras `Read(...)`, inclusive o `.env`. Também não há prazo total nem `--max-turns` por execução. | Suspeita, não provada: depende da versão do Claude Code. Ampliar `scripts/isca-do-claude.mjs` para testar mais comandos e, se algum passar, trocar a lista por permissão positiva. |
| E | **Chromium das capturas e o DNS**: a guarda de SSRF resolve o nome no Node e depois deixa o Chrome resolver de novo (DNS rebinding); WebSocket não passa pela guarda. | Suspeita. Corrigir com `--host-resolver-rules` ou proxy local de saída. Exige permissão `organizar`. |
| F | **`Read(./**)` do agente cobre todos os clientes**: uma instrução plantada no material de um cliente pode trazer dados de outro para um site público. | Restringir a leitura à pasta do cliente/projeto da execução. |
| G | **`WebFetch` com domínios tirados do texto livre do briefing** (aceita `169.254.169.254.nip.io`). | Validar como hostname público antes de liberar. |
| H | **`--setting-sources user`**: o `~/.claude/settings.json` do operador (hooks, `allow`, `apiKeyHelper`) entra nas execuções. | Usar um `CLAUDE_CONFIG_DIR` próprio do painel. Cada operador tem o seu perfil. |
| I | **Sem cota de disco**: uploads de projeto (500 MB por arquivo, sem total) e rascunhos de anexos. Quem tem `organizar`/`gerar` enche o disco. | Cota por projeto e limpeza por idade. |
| J | **Adoção de site de "ferramenta antiga"** copia `*.config.*` que o `vite build` executa. | Reescrever os configs a partir do template ao adotar. |
| K | **Sem prazo total** em cópia/extração (download que goteja segura a vaga) e `kill()` no Windows deixa o `vite` órfão. | Prazo total por tarefa e `taskkill /T`. |
| L | **Menores:** erros `4xx` devolvem a mensagem original (pode citar ids do Google); filtro de SVG fraco; `PIXABAY_API_KEY` no ambiente do agente; `.config` com `state-name` do FTP legível pela web; arquivos de estado sem modo 0600 (irrelevante no Windows). | Baixo risco; limpar quando passar por ali. |

## O que foi examinado e está correto

Chaves pessoais (32 bytes aleatórios, hash com sal, comparação em tempo constante); sessão
(192 bits, só o hash em disco, validade ociosa e máxima, amarrada à chave mestra por
impressão digital); checagem de `Origin` e `Host` (CSRF e DNS rebinding); permissões
por rota; escopo do Drive; caminhos de arquivo (`..`, ADS do Windows, symlink); leitor de
zip sem extração; conteúdo de terceiros servido como texto; `.env` sem injeção de linha;
segredos que não voltam ao navegador; criptografia dos secrets do GitHub (libsodium);
workflows sem `${{ }}` em `run:`, com permissões mínimas e actions fixadas por commit;
`spawn` sempre com argumentos em lista; ambiente do `claude -p` por lista de permissão;
checagem da conta `@joinvix.com.br`; nenhuma `dangerouslySetInnerHTML` e nenhum segredo em
`localStorage` na interface; nenhum segredo no histórico enviado ao repositório
(`npm run segredos`).

## Ao entregar a outro operador

- O `.env` leva **o token do GitHub de uma pessoa** (fine-grained, preso à conta dela), a
  senha do FTP, o token do BetterLinks e as chaves de Gemini/Pixabay. Quem exporta decide se
  entrega as suas ou se o operador cria as dele (melhor: cada ação fica no nome certo e cada
  um revoga as suas). `npm run exportar -- --env` já troca a chave do administrador por
  uma nova e fecha a rede.
- A conta do Claude Code deve ser **a dele** (`@joinvix.com.br`): o painel consome a
  assinatura de quem está logado na máquina.
- `server/data/` não vai no código. `--dados` leva `painel.json` e os projetos locais; as
  pastas do motor (`server/data/joinvixable`, GBs) vão à mão, se forem necessárias.
- Em integrações com firewall por IP **do lado de lá** (GitHub com *IP allow list* da
  organização, o WordPress do BetterLinks, o próprio Google Workspace), o IP da nova rede
  pode ser recusado. O painel não tem como contornar; peça a liberação ou use VPN da
  empresa. O FTP não conta: ele sai do GitHub Actions, não do computador.
