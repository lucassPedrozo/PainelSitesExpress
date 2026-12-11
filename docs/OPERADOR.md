# Guia do operador — instalar e gerir o Painel Sites Express

Para quem vai instalar o painel num computador da empresa e tocá-lo sozinho, em
qualquer rede (casa, Wi-Fi de terceiros, 4G). Não pede conhecimento do código; pede
saber abrir um terminal. Quem entrega o painel segue o [`EXPORTACAO.md`](EXPORTACAO.md); a
explicação técnica completa está em [`GUIA-TECNICO.md`](GUIA-TECNICO.md).

## 1. A ideia em duas linhas

O painel é um programa que roda **no seu computador** e você abre no navegador, em
`http://localhost:3333`. Como ele só atende a própria máquina, **não importa em que
rede você esteja**: o que precisa de internet (Drive, GitHub, Claude) sai do seu
computador como qualquer outro programa. Não há lista de IPs da Joinvix a respeitar,
e você não precisa mexer em nada de rede para trabalhar de casa ou de outro lugar.

Só vale ler a seção 6 se você quiser abrir o painel a *outras* máquinas.

## 2. O que você recebe

| Item | Como chega |
| --- | --- |
| A pasta do painel (`.zip`) | por quem a exportou |
| O arquivo `.env` | por canal seguro; **tem segredos**, não o envie a ninguém nem o suba a lugar nenhum |
| O `.json` da service account do Google | à parte; o `.env` aponta o nome dele em `GOOGLE_CREDENTIALS_PATH` |
| A pasta `joinvixable/` (o motor de geração) | dentro do `.zip` (se exportado com o motor) ou clonando o repositório privado |

## 3. O que instalar uma vez

1. **Node.js 22** — https://nodejs.org (confira com `node -v`).
2. **Git** — https://git-scm.com (o painel o usa para enviar os sites ao GitHub).
3. **Claude Code**, com login numa conta **`@joinvix.com.br`** — instale, rode `claude` no
   terminal e entre. O painel **recusa** executar por qualquer outra conta, e confere isso
   antes de cada execução. Cada operador usa a própria conta.
4. **Chrome ou Edge** — o motor os usa para fotografar os sites.

## 4. Instalar o painel

No terminal, dentro da pasta que você descompactou:

```bash
npm run setup
```

Instala tudo (leva alguns minutos). Depois:

1. Coloque o `.env` na raiz da pasta (ao lado do `package.json`).
2. Coloque o `.json` da Google na raiz, com o nome que o `.env` indica.
3. Confira a instalação:

   ```bash
   npm run doctor
   ```

   Ele diz, item por item, o que está certo e o que falta (`[FALTA]` impede o painel de
   funcionar; `[aviso]` é opcional ou recomendação) — sem gastar nada nem chamar nenhum
   serviço. Resolva o que ele pedir e rode de novo.
4. Compile a interface e suba o painel:

   ```bash
   npm run build
   npm start
   ```

5. Abra `http://localhost:3333` e entre com a chave do administrador (`PANEL_ACCESS_TOKEN`
   do seu `.env`).

**Atalho no Windows:** `powershell -ExecutionPolicy Bypass -File launcher/build.ps1`
gera o `Painel Sites Express.exe`, que sobe o painel com um duplo clique, mostra se ele
está no ar e guarda o log. Rode o `build.ps1` de novo se mover a pasta.

## 5. Usar no dia a dia

- **Subir:** `npm start` (ou o `.exe`). **Parar:** `Ctrl+C` (ou o botão do lançador).
- **Mudou o `.env`?** A maior parte vale na hora; o que exige reiniciar aparece com "ao
  reiniciar" em *Configurações*.
- **Configurações** (no cabeçalho) reúne tudo o que está no `.env`, com teste de cada
  integração. Segredos nunca voltam para a tela.
- **Gasto.** Duas travas no `.env` controlam o que custa: `CLAUDE_ENABLE_GENERATION=1`
  libera o Claude (consome a assinatura da *sua* conta) e `LOVABLE_ENABLE_GENERATION=1`
  libera o Lovable (debita crédito; o Lovable foi descontinuado). Com `0`, o painel monta
  e confere o pedido, mas não executa nada.
- **Backups.** O painel guarda uma cópia diária do banco em `server/data/backups/` (15 dias).
  Para mudar de computador sem a sincronização abaixo, copie `server/data/painel.json` e
  `server/data/projetos/`.
- **Atualizar o painel.** Receba o `.zip` novo, descompacte *por cima* e rode `npm run setup`
  e `npm run build`. O `.env` e a pasta `server/data/` ficam como estão.

### Projetos criados no painel, nos dois computadores

Os projetos criados no painel à mão (os "locais", sem pasta no Drive) moram no computador
onde foram criados. Para dois ou mais PCs verem os mesmos, o painel os sincroniza por um
**repositório privado** da organização no GitHub — o mesmo `GITHUB_TOKEN` e `GITHUB_ORG`
da publicação.

1. Em **todos** os PCs, ponha no `.env` o mesmo nome: `PANEL_SYNC_REPO=painel-dados`
   (só o nome, sem a organização) e reinicie o painel.
2. Na primeira vez, em um deles, clique na **nuvem** no cabeçalho (*Sincronizar*): se o
   repositório não existir, ele é criado, privado. O token precisa da permissão
   *Administration: Read and write*. Daí em diante, ele só envia e recebe.
3. O painel sincroniza sozinho a cada 10 minutos (`PANEL_SYNC_MINUTES`; `0` deixa só o
   botão) e logo depois de criar, excluir ou enviar arquivos. A nuvem avisa se falhou.

O que vai: o registro do projeto (nome, tipo, quem criou), os arquivos dele, o apelido,
as etiquetas, os dados corrigidos à mão e os sites gerados com o endereço de cada um.
O que **não** vai: a pasta de trabalho do motor Claude (`server/data/joinvixable/` — o site
pronto já está no GitHub e pode ser ajustado de qualquer PC, mas gerar de novo só onde
está a pasta), o andamento de cópia e extração, o histórico de ajustes e de publicação, e
arquivos acima de 99 MB (o GitHub recusa; o painel avisa quais). Nada disso apaga nada.

Se os dois PCs mudarem **a mesma coisa** antes de sincronizar, vale a versão que chegou
primeiro ao GitHub; a do outro PC fica guardada em `server/data/sync/conflitos/`. Excluir
um projeto num PC o exclui nos outros. Recusa-se a sincronizar se isso fosse apagar quase
todos os projetos daqui (repositório errado ou esvaziado): nada é alterado e o erro aparece.

### Chaves de outras pessoas

Quem mais usar o painel deve ter a própria chave, não a sua: botão de chaves no
cabeçalho → criar, escolher o que cada pessoa pode fazer (organizar, gerar, publicar,
configurar, administrar). A chave aparece **uma vez**; perdeu, revoga e cria outra. Revogar
derruba as sessões abertas na hora.

### Se o computador for perdido ou o acesso vazar

1. Troque a chave do administrador: `npm run chave -- --gravar` e reinicie o painel.
2. Revogue o token do GitHub (github.com → Settings → Developer settings) e gere outro.
3. Troque a senha do FTP da área de aprovação.
4. No Claude: `claude` → `/logout` na máquina que ficou com você, ou revogue a sessão na conta.

## 6. Abrir o painel a outras máquinas (só se precisar)

**Primeiro pergunte-se se precisa.** Trabalhar de outra rede com o painel instalado no
seu computador *não* exige isto. Só é necessário se outra pessoa/máquina for usar o
*seu* painel.

Tudo se configura no `.env` (ou em *Configurações → Rede e acesso*, só com a chave do
administrador). Do mais seguro ao menos:

### A. Rede privada (Tailscale) — recomendado para acesso remoto

O Tailscale cria uma VPN entre os computadores da empresa; o painel nunca fica exposto à
internet e o tráfego vai criptografado.

```ini
SERVER_HOST=0.0.0.0
PANEL_ALLOW_EXTERNAL=1
PANEL_ALLOWED_IPS=100.64.0.0/10
PANEL_ACCESS_TOKEN=<chave de 24+ caracteres: npm run chave>
```

Acesse por `http://<nome-da-máquina>:3333` ou pelo IP `100.x.y.z` que o Tailscale mostra.
(`PANEL_ALLOWED_IPS` restringe a quem está na VPN; o Tailscale usa a faixa `100.64.0.0/10`.)

### B. Túnel com HTTPS (Cloudflare Tunnel e similares)

O painel fica em `127.0.0.1` e o túnel o publica num endereço `https://…`.

```ini
SERVER_HOST=127.0.0.1
PANEL_ALLOW_EXTERNAL=1
PANEL_TRUST_PROXY=127.0.0.1
LAN_ALLOWED_HOSTS=painel.seudominio.com.br
PANEL_ALLOWED_IPS=<os IPs de onde você acessa, se forem fixos>
PANEL_ACCESS_TOKEN=<24+ caracteres>
```

Confirme que o túnel envia `X-Forwarded-For` (Cloudflare envia): sem isso o painel não
distingue os visitantes e o bloqueio por tentativas fica sem efeito. Teste errando a chave
de propósito algumas vezes: depois da quinta, deve responder 429 (bloqueio temporário).

### C. Direto na internet (evite)

`PANEL_ALLOW_EXTERNAL=1` com `SERVER_HOST=0.0.0.0` e porta aberta no roteador: a chave
e a sessão trafegam em **HTTP puro**, legíveis por qualquer ponto do caminho. O painel
sobe, mas avisa. Só com `PANEL_ALLOWED_IPS` restrito e por pouco tempo.

### O que o painel exige quando aberto para fora

- Chave do administrador com **24+ caracteres** — senão ele **não sobe**.
- Atrás de proxy (`PANEL_TRUST_PROXY`), a chave é obrigatória sempre.
- O bloqueio por tentativas erradas é por IP real; cinco erros seguidos bloqueiam aquele IP
  por tempo crescente. Chave longa e aleatória é a defesa de verdade: use `npm run chave`.
- Só a chave do administrador altera rede, chave e programas que o painel executa.
- Por *Configurações* a tela mostra `Aceitar acesso de fora da rede local` etc.; mudanças
  de rede só valem depois de reiniciar o painel.

### Firewall do Windows

Para outras máquinas alcançarem a porta, libere-a restringindo a origem (nunca "qualquer"):

```powershell
New-NetFirewallRule -DisplayName "Painel Sites Express" -Direction Inbound -Action Allow -Protocol TCP -LocalPort 3333 -Profile Any -RemoteAddress 100.64.0.0/10
```

(Ajuste o `-RemoteAddress` para a faixa que você usa: `LocalSubnet` para a rede local.)

## 7. Quando algo não funciona

Comece sempre por `npm run doctor`. Depois:

| Sintoma | O que fazer |
| --- | --- |
| O painel não sobe e diz `PANEL_ALLOW_EXTERNAL=1 exige PANEL_ACCESS_TOKEN…` | A chave tem menos de 24 caracteres: `npm run chave -- --gravar`. |
| Diz `SERVER_HOST deve apontar para loopback…` | Use `127.0.0.1`, ou ligue `PANEL_ALLOW_EXTERNAL=1` para outro IP. |
| `Porta 3333 já está em uso` | O painel já está aberto (veja a bandeja do Windows) ou outro programa usa a porta. O login do Lovable espera a 3333. |
| "Acesso permitido somente pela rede local." (403) | Você abriu o painel de um endereço público sem ligar `PANEL_ALLOW_EXTERNAL`. |
| "Este endereço não está na lista de IPs autorizados." | O seu IP não está em `PANEL_ALLOWED_IPS` (veja o IP em https://ifconfig.me). |
| "Endereço de acesso não reconhecido." | O domínio pelo qual você abriu não está em `LAN_ALLOWED_HOSTS`. |
| "Requisição encaminhada por um proxy que não é de confiança." | Há um proxy/túnel na frente e `PANEL_TRUST_PROXY` não tem o IP dele. |
| "Muitas tentativas de acesso" (429) | Chave errada várias vezes; aguarde alguns minutos. |
| "O Claude Code está logado na conta …" | Rode `claude`, `/logout`, e entre com a conta `@joinvix.com.br`. |
| "Falha de autenticação do Claude Code" | Rode `claude` no terminal e refaça o login. |
| O GitHub recusa o token | O token expirou ou não tem as permissões (veja `.env.example`); gere outro e cole em *Configurações*. |
| O Drive não lista pastas | A pasta raiz precisa estar compartilhada, como leitor, com o e-mail da service account (`client_email` do `.json`). |
| Capturas de tela do motor falham | Instale o Chrome/Edge ou aponte `CLAUDE_BROWSER_PATH`. |
| Sites do cliente não publicam (FTP) | O FTP é feito pelo GitHub Actions, não pelo seu computador; confira o servidor FTP e a senha, não a sua rede. |
| Integrações com firewall por IP (WordPress/BetterLinks) | Se o servidor do encurtador só aceita os IPs da Joinvix, a sua rede nova é recusada ali; peça a liberação do IP ou use outra via. |

## 8. Regras de ouro

- O `.env` e o `.json` da Google **nunca** vão para e-mail, chat, Drive aberto ou Git.
- Uma chave por pessoa; ninguém usa a do administrador além de você.
- Não ligue o acesso externo "só para testar" e esqueça: desligue com `PANEL_ALLOW_EXTERNAL=0`.
- Dúvida sobre segurança? `docs/AUDITORIA-SEGURANCA.md` lista o que foi verificado e o que ainda é risco.
