# Prompts de correção — ERP ZiNC Decorações & Festas

Este arquivo contém uma sequência de prompts para a sua IA agir como engenheiro de software sênior e corrigir os problemas encontrados na revisão do projeto. Cada prompt é independente: cole um de cada vez, na ordem, e só passe para o próximo depois de conferir o resultado.

## Como usar

1. **Faça um backup antes** (commit no Git ou cópia da pasta do projeto). Os prompts alteram bastante código.
2. Cole o **Prompt 0** primeiro. Ele define o papel e as regras. Se a conversa ficar muito longa e a IA começar a esquecer as regras, cole o Prompt 0 de novo.
3. Cole os prompts **1 a 17** em ordem. A ordem importa: o Prompt 2 (IP e CORS) é base para os de login e assinatura, e o Prompt 9 (banco) afeta os que criam colunas novas.
4. Ao fim de cada prompt, a IA deve mostrar a saída de `pnpm typecheck`, `pnpm lint` e `pnpm test`. **Se algum comando falhar, não avance**: peça para corrigir antes.
5. Se quiser, cole aqui a resposta da IA de cada prompt para eu conferir se ela realmente resolveu o problema.

Observações importantes:

- Os testes do servidor (`apps/server/src/__tests__`) **não foram executados na revisão** (o ambiente de revisão não conseguiu rodar o Prisma). O Prompt 1 serve para descobrir o estado real deles antes de mexer em qualquer coisa.
- Vários prompts criam **colunas novas no banco**. Neste projeto o banco é criado por SQL escrito à mão em `apps/server/src/db.ts`, então toda coluna nova precisa ser adicionada em três lugares (isso está nas regras do Prompt 0).
- Alguns itens da revisão foram marcados como "provável" ou "confirme". Por isso todos os prompts mandam a IA **confirmar que o problema existe antes de alterar**.

## Ordem de execução

| Prompt | Assunto | Itens do relatório |
|---|---|---|
| 0 | Papel e regras (colar primeiro) | — |
| 1 | Linha de base: rodar tudo e registrar o estado | — |
| 2 | IP real, CORS e proteção contra CSRF | 1, 2 |
| 3 | Primeira configuração protegida | 5 |
| 4 | Login, bloqueio de conta e PIN | 6, 7 |
| 5 | Usuários, perfis e vazamento de hashes | 8, 9 |
| 6 | Sessões, senha, perfil e limpeza de dados antigos | 11, 12 |
| 7 | Recuperação de senha | 13 |
| 8 | Assinatura pública de contrato | 3, 4, 16 (parte do token) |
| 9 | Banco de dados: uma única fonte de verdade | 18 |
| 10 | PDV: estoque atômico e venda sem duplicar | 10 |
| 11 | Endpoints públicos, chave de criptografia, logs e auditoria | 14, 15, 16 |
| 12 | Rede sem criptografia | 17 |
| 13 | Electron: PDFs e WhatsApp | 19 |
| 14 | Electron: IPC, sandbox, instância única e servidor embutido | 20, 21 |
| 15 | Botão de dados de teste e modo de desenvolvimento | 22 |
| 16 | Instalador, dependências e CI | 23, 24, 25, 26 |
| 17 | Auditoria das áreas não revisadas | — |
| 18 | Fechamento: documentação e verificação final | — |

---

## Prompt 0 — Papel e regras (cole primeiro)

```text
A partir de agora você atua como engenheiro de software sênior, com foco em segurança de aplicações e em sistemas transacionais (PDV, estoque, financeiro). Você vai corrigir problemas já identificados em uma revisão do projeto ERP ZiNC Decorações & Festas.

Sobre o projeto: monorepo pnpm com apps/server (Fastify 5 + Prisma 6 + SQLite em modo WAL), apps/web (React 19 + Vite), apps/desktop (Electron 35) e packages/shared. Dinheiro é sempre em centavos (Int). Textos para o usuário ficam em português do Brasil. É um sistema para uma única loja, sem multiempresa.

COMO TRABALHAR
1. Antes de alterar qualquer coisa, LEIA o código citado e CONFIRME que o problema descrito realmente existe. Se não existir ou já estiver tratado, diga isso e não altere.
2. Faça a menor mudança correta. Não reescreva arquivos inteiros nem mude o que não foi pedido.
3. Nunca enfraqueça, apague ou desative testes ou verificações para "fazer passar". Se um teste existente depende do comportamento inseguro, atualize o teste e explique o motivo.
4. Para cada correção de servidor, crie ou ajuste testes em apps/server/src/__tests__ que falhariam antes da correção e passam depois.
5. Não quebre contratos de API usados pelo web. Se mudar uma rota ou a resposta dela, ajuste o web na mesma tarefa.
6. REGRA DO BANCO: neste projeto o banco é criado por SQL manual em apps/server/src/db.ts. Toda coluna ou tabela nova precisa ser adicionada em TRÊS lugares: (a) apps/server/prisma/schema.prisma, (b) o CREATE TABLE correspondente em db.ts, (c) um ALTER TABLE condicional em db.ts (verificando PRAGMA table_info) para bancos já existentes. Depois rode pnpm prisma:generate. Aumente CURRENT_SCHEMA_VERSION se for esse o padrão do projeto.
7. Se alterar dependências, lembre que apps/server/scripts/build.mjs lista pacotes como external e apps/desktop/scripts/prepare-resources.mjs lista os pacotes copiados para o instalador. Mantenha as duas listas coerentes.
8. Se uma instrução conflitar com algo que o sistema já faz, explique o conflito e proponha a alternativa mais segura ANTES de alterar. Se houver uma decisão de negócio que não é sua, pergunte em vez de decidir.
9. Não invente: não cite arquivos, funções, versões ou resultados que você não verificou.

VERIFICAÇÃO (ao final de cada tarefa)
Rode e mostre o resultado resumido de: pnpm typecheck, pnpm lint, pnpm test e pnpm check:isolation. Se algum falhar, corrija antes de dizer que terminou.

FORMATO DA RESPOSTA (ao final de cada tarefa)
1. O que você confirmou que existia (com arquivo e trecho).
2. O que mudou (lista de arquivos e o motivo de cada mudança).
3. Testes criados ou alterados.
4. Saída resumida dos comandos de verificação.
5. O que ficou pendente e decisões que eu preciso tomar.

Confirme que entendeu e aguarde a primeira tarefa.
```

---

## Prompt 1 — Linha de base

```text
TAREFA 1 — LINHA DE BASE (não altere código nesta tarefa)

Objetivo: descobrir o estado real do projeto antes das correções.

1. Rode, nesta ordem, e me mostre o resultado de cada um: pnpm install, pnpm prisma:generate, pnpm typecheck, pnpm lint, pnpm test, pnpm check:isolation.
2. Se algum teste de apps/server falhar, liste cada falha com o nome do teste e a causa provável. Não corrija agora.
3. Liste quantos testes existem em apps/server/src/__tests__ e quais arquivos de rota não têm nenhum teste correspondente.
4. Confirme se existe pnpm-lock.yaml e bun.lock na raiz.

Entregue um resumo curto do estado atual. Esse resumo será a referência para comparar depois de cada correção.
```

---

## Prompt 2 — IP real, CORS e proteção contra CSRF (itens 1 e 2)

```text
TAREFA 2 — IP REAL, CORS E CSRF

Problemas a confirmar e corrigir:

A) apps/server/src/app.ts cria o Fastify com trustProxy: true. O servidor escuta direto na rede (0.0.0.0), sem proxy na frente, então qualquer cliente pode enviar X-Forwarded-For e escolher o request.ip. Isso permite contornar limites de tentativas (assinatura pública de contrato, diagnóstico) e falsificar o IP gravado na auditoria e na assinatura de contratos.
   - Troque para trustProxy desligado por padrão. Permita ligar só por variável de ambiente (por exemplo ZINC_TRUST_PROXY=1), documentada no README.
   - Em apps/server/src/security/auth-middleware.ts, isHttpsRequest confia em X-Forwarded-Proto e verifyCookieOrigin confia em X-Forwarded-Host. Faça ambos usarem apenas request.protocol e request.hostname (o Fastify já aplica a política de proxy confiável).
   - Em apps/server/src/app.ts, o CORS usa x-forwarded-host; corrija do mesmo jeito.

B) isAllowedCorsOrigin (apps/server/src/app.ts) valida o TEXTO do domínio com startsWith('10.'), startsWith('192.168.') e uma regex para 172.16 a 172.31. Por isso https://10.evil.com, https://192.168.atacante.com.br e https://172.16.malicioso.net são aceitos, e o CORS responde com credentials: true. Também aceita qualquer origem cujo host seja igual ao cabeçalho Host da requisição (abre espaço para DNS rebinding).
   - Reescreva a função: use new URL(origin) e net.isIP(hostname). Para IPv4, compare numericamente com as faixas 127.0.0.0/8, 10.0.0.0/8, 172.16.0.0/12 e 192.168.0.0/16. Para IPv6 aceite só ::1.
   - Para nomes (não IP), aceite apenas: localhost, nomes terminados em .local, e os nomes listados em uma variável de ambiente (por exemplo ZINC_ALLOWED_ORIGINS, separada por vírgula) e o hostname de APP_URL.
   - Remova a regra "host da origem igual ao Host da requisição".
   - Mantenha funcionando: o front servido pelo próprio servidor (mesma origem), o Vite em desenvolvimento (localhost:3000) e o Electron. Verifique como o Electron envia o cabeçalho Origin (páginas file:// enviam "null") e se o ramo origin.startsWith('file://') faz sentido.

C) verifyCookieOrigin aceita o cabeçalho X-Requested-With: ZiNC-Web como prova suficiente para requisições não-GET autenticadas por cookie. Um cabeçalho customizado não é prova de origem. Corrija: para POST, PUT, PATCH e DELETE com cookie, exija o cabeçalho Origin e que ele esteja na mesma lista de origens permitidas (ou seja igual ao host do próprio servidor). Pode manter X-Requested-With como exigência ADICIONAL, nunca como substituto. Requisições com Authorization: Bearer não precisam dessa checagem.

Testes a criar (apps/server/src/__tests__/security-hardening.test.ts ou arquivo novo):
- origens 10.evil.com, 192.168.atacante.com.br e 172.16.malicioso.net são bloqueadas; 192.168.1.20, 10.0.0.5, 172.20.1.1, 127.0.0.1 e localhost são permitidas.
- POST com cookie e Origin de site externo recebe 403, mesmo com X-Requested-With.
- POST com cookie e Origin do próprio servidor funciona.
- com trustProxy desligado, o request.ip ignora X-Forwarded-For.

Critério de aceite: nenhum fluxo existente do web quebra (login, PDV, contratos) e os testes novos passam.
```

---

## Prompt 3 — Primeira configuração protegida (item 5)

```text
TAREFA 3 — PRIMEIRA CONFIGURAÇÃO (SETUP) PROTEGIDA

Problema: POST /api/v1/setup/complete (apps/server/src/routes/auth.ts) não exige autenticação nem origem local. Como o servidor escuta em 0.0.0.0, quem acessar a porta 4320 antes do dono conclui o assistente e se torna o Dono.

Correção:
1. Enquanto a configuração inicial não foi concluída, aceite POST /api/v1/setup/complete apenas de conexões de loopback (127.0.0.1, ::1, ::ffff:127.0.0.1), OU quando a requisição trouxer um token de instalação válido (cabeçalho X-Zinc-Setup-Token).
2. O token de instalação é gerado no primeiro start do servidor, guardado no diretório de dados (arquivo com permissão restrita) e mostrado no log do servidor. Ele deixa de valer assim que o setup é concluído. Use comparação em tempo constante (timingSafeEqual).
3. Adicione limite de tentativas para essa rota (por IP, com limpeza de entradas antigas).
4. No web (FirstSetupWizardPage.tsx), trate a resposta 403 com uma mensagem clara em português explicando que o primeiro acesso deve ser feito no próprio computador do servidor (ou informar o token).
5. O fluxo normal do Electron em modo Servidor (que acessa por 127.0.0.1) não pode ser afetado.

Testes:
- setup a partir de IP remoto sem token: 403.
- setup a partir de IP remoto com token correto: funciona.
- setup a partir de loopback: funciona.
- depois de concluído, qualquer tentativa retorna 409.
Observação: fastify.inject usa 127.0.0.1 por padrão; use a opção remoteAddress nos testes de IP remoto.
```

---

## Prompt 4 — Login, bloqueio de conta e PIN (itens 6 e 7)

```text
TAREFA 4 — LOGIN, BLOQUEIO DE CONTA E PIN

Arquivo principal: apps/server/src/routes/auth.ts (POST /api/v1/auth/login e POST /api/v1/auth/pin-switch). Pré-requisito: a Tarefa 2 já deve estar concluída (IP confiável).

Problemas a confirmar e corrigir:

A) Corrida no contador de falhas: o login lê failedLoginCount, soma 1 e grava depois. Tentativas simultâneas leem o mesmo valor e contornam o limite. Troque por incremento atômico do Prisma ({ increment: 1 }) e decida o bloqueio a partir do valor retornado pela própria atualização.

B) Enumeração de usuários: e-mail inexistente responde rápido (sem Argon2), e-mail existente demora; além disso uma conta bloqueada responde 423, o que revela que ela existe. Para igualar o tempo, calcule um hash Argon2 fictício (gerado uma vez ao iniciar) e verifique contra ele quando o usuário não existir ou estiver inativo. Avalie a mensagem de bloqueio: mantenha a mensagem útil para o usuário legítimo, mas explique no resumo o que isso revela e a decisão que tomou.

C) Auditoria em massa: cada tentativa com e-mail inexistente grava um AuditLog, permitindo encher a tabela. Limite isso (por exemplo, no máximo N registros por IP por minuto, ou agregue).

D) Bloqueio por terceiros: qualquer pessoa pode travar a conta do Dono errando a senha várias vezes. Mitigue: adicione limite por IP além do limite por conta; use bloqueio progressivo curto em vez de 15 minutos fixos; e garanta um jeito de o Dono desbloquear pelo computador do servidor (por exemplo uma rota ou comando que só funciona em loopback). Explique a solução escolhida.

E) PIN (pin-switch): hoje qualquer sessão autenticada pode virar qualquer operador, inclusive o Dono, com um PIN de 4 a 6 dígitos. O bloqueio é por alvo e compartilha failedLoginCount e lockedUntil com o login por senha, então errar PIN de propósito também bloqueia o login por senha do Dono. Corrija:
   - contadores separados para PIN (por exemplo pinFailedCount e pinLockedUntil; siga a REGRA DO BANCO do Prompt 0);
   - PIN novo com no mínimo 6 dígitos (PINs antigos de 4 dígitos continuam válidos, mas não podem ser usados para trocar para contas privilegiadas);
   - pin-switch NÃO pode trocar para um usuário Dono nem para um usuário com acesso à área administrativa;
   - limite de tentativas de PIN por sessão de origem (por exemplo 10 por hora), além do limite por alvo;
   - o PIN nunca deve conceder as permissões administrativas do alvo.

F) Verifique também verifySupervisorCredential e a rota POST /api/v1/pos/verify-supervisor em apps/server/src/routes/pos.ts (autorização de gerente por PIN/senha no PDV). Confirme se ela tem limite de tentativas e aplique o mesmo padrão de contador e bloqueio.

Testes:
- 20 tentativas de login simultâneas com senha errada resultam em bloqueio no máximo na tentativa limite (sem passar do contador).
- tempo de resposta de e-mail inexistente e de senha errada é da mesma ordem de grandeza (teste tolerante).
- pin-switch para o Dono e para perfil administrativo é recusado.
- errar PIN não bloqueia o login por senha.
- tentativas de PIN acima do limite por sessão são recusadas.
```

---

## Prompt 5 — Usuários, perfis e vazamento de hashes (itens 8 e 9)

```text
TAREFA 5 — USUÁRIOS, PERFIS E VAZAMENTO DE HASHES

Arquivos: apps/server/src/routes/employees-users.ts e apps/server/src/routes/roles-audit.ts.

Problema 1 — escalada de privilégio: quem tem a permissão admin:users consegue criar ou editar um usuário com qualquer perfil (só o perfil DONO é barrado) e definir a senha dele, ou redefinir a senha de qualquer usuário não-Dono, inclusive de perfis com mais poderes. As permissões individuais (PUT /users/:id/permissions) já têm a regra "não pode conceder o que não possui", mas os perfis não.
Correção:
- Crie uma função única, por exemplo assertActorCanManageUser(actor, targetPermissions) e assertActorCanAssignRole(actor, role). Regra: um ator que não é Dono só pode atribuir um perfil cujas permissões sejam um subconjunto das permissões efetivas dele, e só pode editar, redefinir senha, trocar perfil ou desativar um usuário cujas permissões efetivas também sejam um subconjunto das dele.
- Aplique em: POST /api/v1/users, PUT /api/v1/users/:id, PUT /api/v1/users/:id/permissions, POST /api/v1/users/:id/reset-password e qualquer outra rota de ação sobre usuários nesse arquivo.
- Revise roles-audit.ts: confirme se quem pode editar perfis consegue adicionar a um perfil permissões que não possui (e assim se promover). Aplique a mesma regra de subconjunto.

Problema 2 — vazamento de hashes: PUT /api/v1/users/:id devolve reply.send({ user: updated }) com o objeto inteiro do Prisma, incluindo passwordHash, pinHash, failedLoginCount etc.
Correção:
- Serialize apenas campos públicos (como o POST /users já faz).
- Procure o mesmo padrão em TODAS as rotas do servidor: respostas que enviam objetos do Prisma sem selecionar campos (por exemplo send({ user: ... }), send(record), send({ company: ... }) etc.). Campos que nunca podem sair: passwordHash, pinHash, tokenHash, signTokenHash, signCodeHash, apiKeyEncrypted e semelhantes. Liste o que encontrou e corrija.
- Crie uma proteção automática: um teste (ou um hook onSend ativo só em teste) que faça as requisições principais e falhe se o corpo da resposta contiver essas chaves.

Testes:
- usuário com admin:users (não Dono) não consegue atribuir perfil com permissões que ele não tem, nem redefinir senha de usuário mais privilegiado.
- o Dono continua conseguindo tudo.
- nenhuma resposta de /users contém passwordHash nem pinHash.
```

---

## Prompt 6 — Sessões, senha, perfil e limpeza de dados antigos (itens 11 e 12)

```text
TAREFA 6 — SESSÕES, SENHA, PERFIL E LIMPEZA

A) apps/server/src/security/auth-middleware.ts atualiza session.lastSeenAt em TODA requisição autenticada (muita escrita no SQLite, que atrapalha vários caixas ao mesmo tempo). Atualize no máximo a cada 1 a 5 minutos por sessão (compare com o lastSeenAt já carregado, sem nova consulta).

B) apps/server/src/routes/auth.ts:
   - change-password não revoga as outras sessões do usuário. Revogue todas as sessões, exceto a atual, depois da troca.
   - PATCH /api/v1/auth/profile apaga cpf e phone quando o campo não vem no corpo (phone: data.phone || null; cpf vira null). Em PATCH, campo ausente (undefined) deve manter o valor atual; só null ou string vazia explícita limpa o campo. Ajuste também o web, se ele depender do comportamento antigo.
   - Definir ou trocar o PIN em PATCH /auth/profile não exige a senha atual. Exija currentPassword para criar ou alterar PIN (e para clearPin).

C) Limpeza de dados que crescem sem limite. Hoje nada apaga: sessões expiradas ou revogadas, tokens de recuperação de senha usados ou vencidos, DiagnosticError e AuditLog. Crie uma rotina de manutenção que rode ao iniciar o servidor e a cada poucas horas (use setInterval com .unref() e pare no close do servidor):
   - sessões expiradas ou revogadas há mais de 7 dias;
   - PasswordResetToken usados ou vencidos há mais de 7 dias;
   - DiagnosticError com mais de 90 dias;
   - AuditLog: NÃO apague por padrão. Torne a retenção configurável (por exemplo uma Setting com default de 730 dias) e me diga qual valor você escolheu e por quê.
   Faça a apagação em lotes pequenos para não travar o SQLite.

D) Mapas em memória que nunca são podados: clientErrorIpBuckets (apps/server/src/routes/diagnostics.ts) e publicRateLimitMap (apps/server/src/routes/contracts.ts). Crie um utilitário de limitador de taxa reutilizável com limpeza periódica das entradas vencidas e um teto de tamanho, e use nos dois lugares (e nos limitadores novos das tarefas anteriores).

Testes:
- troca de senha revoga as outras sessões e mantém a atual.
- PATCH de perfil sem cpf e phone não os apaga.
- PIN sem senha atual é recusado.
- a rotina de limpeza remove o que deve e preserva o que não deve.
- o limitador remove entradas vencidas.
```

---

## Prompt 7 — Recuperação de senha (item 13)

```text
TAREFA 7 — RECUPERAÇÃO DE SENHA

Arquivo: apps/server/src/routes/auth.ts (forgot-password e reset-password).

Problemas a confirmar:
1. Com a configuração mail.configured igual a "true", forgot-password cria o token e responde que as instruções foram preparadas, mas NÃO existe nenhum código de envio de e-mail no projeto (sem nodemailer nem SMTP). O usuário nunca recebe nada. Confirme com uma busca no repositório.
2. forgot-password não tem limite de pedidos e cria tokens sem parar.
3. reset-password calcula o hash Argon2 da nova senha ANTES de validar o token. Requisições anônimas em sequência gastam CPU e memória (64 MB por hash) sem precisar de um token válido.

Correção:
- Para o item 1, a opção mais segura agora: impedir que mail.configured seja ligado enquanto o envio não existir (a rota de configurações que grava essa Setting deve recusar "true" com uma mensagem clara) e manter o fluxo existente de código emitido pelo Dono. NÃO implemente SMTP sem eu pedir. Se achar que o envio de e-mail é necessário, me pergunte primeiro e descreva o que seria preciso (dependência, configuração, onde guardar credenciais criptografadas).
- Aplique limite de pedidos por IP e por e-mail em forgot-password, mantendo a mesma resposta para e-mail existente e inexistente.
- Em reset-password, valide o token primeiro (busca por hash, uso, validade) e só então calcule o Argon2. Aplique limite de tentativas por IP.
- Ao redefinir a senha, mantenha o comportamento atual de revogar sessões e zerar o contador de falhas.

Testes:
- reset com token inválido não chama o hash de senha (use um espião ou meça).
- limites de forgot-password e reset-password respondem 429 após o teto.
- não é possível ligar mail.configured.
```

---

## Prompt 8 — Assinatura pública de contrato (itens 3, 4 e parte do 16)

```text
TAREFA 8 — ASSINATURA PÚBLICA DE CONTRATO

Arquivo: apps/server/src/routes/contracts.ts (rotas /api/v1/public/contracts/:token, /sign e /pdf; rota send-for-signature por volta da linha 2095; checkPublicSignRateLimit; activateContractTx). Pré-requisito: Tarefas 2 e 6 concluídas.

Problemas a confirmar e corrigir:

A) Força bruta no código de confirmação: o código tem 6 dígitos (randomInt(100000, 999999)) e o limite é de 25 tentativas por 10 minutos por chave ip:token. Não existe contador de tentativas por contrato.
   - Crie um contador de tentativas por contrato (coluna nova, por exemplo signAttempts; siga a REGRA DO BANCO). Incremente de forma atômica a cada código errado. Ao atingir 5 erros, invalide o código (signCodeHash nulo) e exija que a loja gere novo link e código pela rota send-for-signature (que zera o contador).
   - Aumente o código para 8 caracteres de um alfabeto sem ambiguidades (sem 0, O, 1, I; veja CODE_ALPHABET em apps/server/src/security/crypto.ts). Ajuste: o schema publicSignSchema, a resposta de send-for-signature, a tela pública (apps/web/src/pages/contracts/PublicContractSignPage.tsx, incluindo campos com inputMode numérico ou validação só de dígitos) e as telas da loja que mostram o código.
   - Mantenha o limitador por IP e adicione um limitador por token (independente do IP).

B) Corrida na assinatura: o status AWAITING_SIGNATURE é conferido fora da transação e o update dentro dela não repete a condição. Duas requisições simultâneas passam pela checagem e rodam activateContractTx duas vezes (risco de financeiro e locação duplicados). Dentro da transação, use updateMany com where { id, status: 'AWAITING_SIGNATURE', signedAt: null } e aborte com 409 se count for diferente de 1, ANTES de chamar activateContractTx.

C) Token em logs: a URL /api/v1/public/contracts/<token> é gravada em zinc-server.log (o hook onResponse em app.ts usa request.url, e sanitizeDiagnosticText em packages/shared/src/diagnostics.ts não mascara). Registre o padrão da rota (request.routeOptions.url) em vez da URL crua, e mascare tokens de URL no sanitizeDiagnosticText. Confira também o que o "Copiar erro para a IA" do web pode incluir.

Testes:
- após 5 códigos errados, o código certo também é recusado até gerar novo link.
- duas chamadas de assinatura em paralelo: só uma tem sucesso, o contrato é ativado uma única vez (um único conjunto de lançamentos financeiros).
- o log não contém o token da URL.
```

---

## Prompt 9 — Banco de dados: uma única fonte de verdade (item 18)

```text
TAREFA 9 — BANCO DE DADOS: UMA ÚNICA FONTE DE VERDADE

Situação: o schema.prisma tem 80 modelos, mas apps/server/prisma/migrations tem só 4 migrations (0001 a 0004), enquanto CURRENT_SCHEMA_VERSION em apps/server/src/db.ts diz '0012_etapa13_payments_fiscal'. A estrutura real é criada por SQL manual em db.ts (CREATE TABLE IF NOT EXISTS e só 19 ALTER TABLE). O script prisma:migrate criaria apenas as 4 primeiras etapas. O instalador também não leva o CLI do Prisma, então migrate deploy não roda na máquina da loja. Em bancos já existentes, uma coluna nova só aparece se alguém lembrar de escrever o ALTER; senão ocorre "no such column" em produção.

Objetivo: tornar a evolução do banco segura. Mantenha o db.ts como mecanismo (é o que funciona no instalador), mas torne-o robusto:

1. Leia db.ts e me explique em poucas linhas como ele está organizado hoje. Confirme o diagnóstico acima antes de mudar.
2. Crie um mecanismo de migrações versionadas dentro de db.ts: uma lista ordenada de migrações (id + função), uma tabela que registra quais já rodaram, execução em ordem dentro de transação quando possível, e falha clara (o servidor não inicia) se uma migração falhar.
3. ANTES de aplicar migrações pendentes em um banco existente, copie o arquivo do banco (e o -wal/-shm, se houver) para a pasta de backups do diretório de dados, com data e versão no nome.
4. Crie um teste que: (a) inicializa um banco novo e compara, para cada modelo do schema.prisma, todas as colunas escalares com PRAGMA table_info; (b) inicializa um banco no estado antigo (por exemplo só com as tabelas da etapa inicial) e confirma que, após a inicialização, o resultado é igual ao do banco novo. O teste deve falhar se alguém alterar o schema.prisma e esquecer o db.ts.
5. Deixe de anunciar o fluxo de prisma migrate como caminho de produção: remova ou ajuste o script prisma:migrate e a pasta prisma/migrations (ou documente, no README, que ela é apenas histórica) para não haver duas fontes de verdade. Faça CURRENT_SCHEMA_VERSION refletir a última migração real.
6. Não perca dados: nenhuma migração pode apagar tabelas ou colunas com dados. O DROP TABLE "CompanyProfile" existente deve ser revisado: confirme que só roda quando a tabela legada existe e está vazia ou já foi migrada.

Se achar que a melhor solução é outra (por exemplo, gerar uma migration baseline com prisma migrate diff e embutir o SQL), explique os prós e contras e me pergunte antes de seguir.
```

---

## Prompt 10 — PDV: estoque atômico e venda sem duplicar (item 10)

```text
TAREFA 10 — PDV: ESTOQUE ATÔMICO E VENDA SEM DUPLICAR

Arquivo: apps/server/src/routes/pos.ts, rota POST /api/v1/pos/sales (a baixa de estoque fica por volta da linha 2320, no passo "Baixar estoque de produtos vendidos e produtos dentro de kits").

Problemas a confirmar:
1. A baixa lê currentStockQty, calcula Math.max(0, estoque - quantidade) e grava. Duas vendas simultâneas perdem uma baixa. O mesmo vale para productVariant.stockQty e para salesCount.
2. Math.max(0, ...) esconde venda maior que o estoque. O StockMovement registra quantityDelta de -quantidade, mas balanceAfter truncado em zero, deixando o histórico inconsistente.
3. A checagem de estoque (por volta da linha 1620) é feita por linha do carrinho. O mesmo produto ou variação em duas linhas passa nas duas.
4. Componentes de produto dentro de kits são baixados só com truncamento em zero. Verifique se existe validação de estoque antes; se não existir, crie.
5. Não há chave de idempotência: duplo clique ou nova tentativa após queda de rede cria duas vendas e dois recebimentos.
6. Padrões parecidos de leitura-e-escrita nas rotas de cancelamento e devolução (por volta das linhas 2959 e 3195, que devolvem estoque) e no crédito do cliente.

Correção:
- Some as quantidades por produto e por variação antes de validar o estoque disponível.
- Baixe com atualização condicional atômica, por exemplo updateMany({ where: { id, currentStockQty: { gte: qtd } }, data: { currentStockQty: { decrement: qtd }, salesCount: { increment: qtd } } }) e aborte a venda inteira com 409 e mensagem clara em português se count for 0. Faça o mesmo para variações e para componentes de kit.
- Verifique se o projeto tem uma configuração que permite estoque negativo. Se tiver, respeite-a. Se não tiver, bloqueie a venda acima do estoque e me avise da decisão.
- Registre StockMovement com o saldo real após a baixa (use o valor retornado, sem truncar).
- Idempotência: adicione a PosSale uma coluna clientRequestId única e opcional (siga a REGRA DO BANCO, incluindo índice único). O web (CaixaPdvPage.tsx) deve gerar um UUID por tentativa de finalização e reenviar o MESMO valor em novas tentativas. Se o servidor receber um clientRequestId já existente, devolve a venda já criada (sem duplicar baixa, caixa nem financeiro).
- Aplique atualização atômica (increment/decrement ou updateMany condicional) também nas devoluções, cancelamentos e no creditBalanceCents.
- Rode uma busca no servidor por outros padrões "ler saldo, calcular em JavaScript, gravar" (currentStockQty:, stockQty:, balanceCents, paidCents) em inventory.ts, purchases.ts, rentals.ts, finance.ts e custom-orders.ts. Liste o que encontrou. Corrija os de estoque e saldo; os demais podem ficar para a Tarefa 17.
- Verifique também como o código da venda (saleCode) é gerado; se for por contagem + 1, confirme se pode duplicar sob concorrência.

Testes:
- duas vendas simultâneas do último item: só uma conclui, a outra recebe 409.
- o mesmo produto em duas linhas excedendo o estoque é recusado.
- venda de kit com componente sem estoque é recusada.
- reenvio com o mesmo clientRequestId devolve a mesma venda e não baixa o estoque de novo.
- soma dos quantityDelta de StockMovement bate com o saldo final.
```

---

## Prompt 11 — Endpoints públicos, chave de criptografia, logs e auditoria (itens 14, 15 e 16)

```text
TAREFA 11 — ENDPOINTS PÚBLICOS, CHAVE DE CRIPTOGRAFIA, LOGS E AUDITORIA

A) Informação pública demais:
   - GET /api/v1/system/status (apps/server/src/app.ts) responde sem login com dataDir, versão do Node e plataforma. Antes de mudar, procure no web e no desktop quem usa essa rota. Exija autenticação ou reduza a resposta ao mínimo necessário.
   - GET /api/v1/setup/status expõe isDevPreview. Mantenha só o que o assistente precisa.

B) apps/server/src/security/crypto.ts, resolveLocalEncryptionKey:
   - A chave .zinc-secrets.key fica na mesma pasta do banco e dos backups. Se o arquivo existir mas o conteúdo não for um hexadecimal válido de 64 caracteres, o código gera uma chave nova e SOBRESCREVE o arquivo; todos os segredos já gravados (maquininhas, fiscal) viram ilegíveis e decryptIntegrationSecret devolve null em silêncio. Corrija: se o arquivo existir e for inválido, lance um erro claro e não sobrescreva.
   - Crie o arquivo novo com a flag 'wx' (falha se já existir) para evitar corrida.
   - Guarde a chave em memória depois de lida (hoje lê o disco a cada uso).
   - Faça decryptIntegrationSecret distinguir "sem valor" de "falha ao descriptografar" (registre o erro em vez de devolver null calado).
   - Documente no README: a chave deve ser guardada separada dos backups, e o modo de arquivo 0o600 não protege no Windows.

C) Auditoria e logs:
   - apps/server/src/security/audit.ts: SENSITIVE_KEYS compara nomes exatos e com diferença de maiúsculas e minúsculas (por exemplo 'token', 'secret'). Campos como accessToken, apiKey, resetCode, clientSecret e confirmationCode passam sem proteção. Troque por uma função que divida o nome da chave em palavras (camelCase, snake_case, kebab-case) e proteja se alguma palavra for password, pin, token, secret, key, credential, cvv, cvc, authorization ou cookie, ou se a chave contiver combinações como apiKey, accessToken, resetCode, confirmationCode ou cardNumber. Cuidado para não proteger campos normais (por exemplo "mapping" não deve ser tratado como "pin").
   - Use o mesmo critério em packages/shared/src/diagnostics.ts (SENSITIVE_KEY_NAMES) para que os dois fiquem coerentes.

Testes:
- /system/status sem login não retorna dataDir.
- arquivo de chave inválido faz o servidor falhar com mensagem clara e não é sobrescrito.
- sanitizeAuditData protege accessToken, apiKey, resetCode, clientSecret e mantém name, code de produto e mapping.
```

---

## Prompt 12 — Rede sem criptografia (item 17)

```text
TAREFA 12 — REDE SEM CRIPTOGRAFIA

Situação: apps/server/src/index.ts escuta em 0.0.0.0 e o tráfego é HTTP puro. Em modo CLIENTE, senhas, PIN e o cookie de sessão trafegam em claro pela rede da loja ou pela VPN. O cookie só ganha a flag Secure se houver HTTPS.

NÃO implemente HTTPS com certificado nesta tarefa sem me perguntar. Faça apenas:
1. Torne o endereço de escuta configurável por ZINC_HOST. O padrão de desenvolvimento e de uso só local deve ser 127.0.0.1; o modo Servidor do Electron deve poder ligar 0.0.0.0 (para os modos Cliente funcionarem). Descubra como o Electron inicia o servidor (apps/desktop/src/main.ts, startEmbeddedServer) e passe o valor por variável de ambiente.
2. Na tela de escolha de modo (apps/desktop/src/mode-chooser.html), ao escolher Servidor, mostre um aviso em português claro: a conexão entre computadores não é criptografada, use apenas em rede confiável ou VPN. Se o computador for usado só como caixa único, ofereça manter o servidor só local.
3. Na tela do modo Cliente, avise quando o endereço informado usa http:// com IP que não é loopback.
4. Documente no README o risco e a recomendação de VPN (a documentação do projeto menciona VPN).
5. Depois, me descreva em poucas linhas as opções para HTTPS local (certificado autoassinado, proxy reverso, etc.) com prós e contras, para eu decidir.

Critério de aceite: sem mudar nada, o uso atual (Servidor + Clientes na mesma rede) continua funcionando.
```

---

## Prompt 13 — Electron: PDFs e WhatsApp (item 19)

```text
TAREFA 13 — ELECTRON: PDFs E LINKS EXTERNOS

Problema a confirmar: apps/desktop/src/main.ts define mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' })). O web abre PDFs e links com window.open(...) e com target="_blank" em vários lugares:
- apps/web/src/components/pos/PosReceiptAndSaleDetailModal.tsx
- apps/web/src/components/pos/PosCashControlModal.tsx
- apps/web/src/pages/pos/CaixaPdvPage.tsx (por volta da linha 1806, com URL.createObjectURL)
- apps/web/src/components/contracts/ContractDetailModal.tsx
- apps/web/src/components/custom-orders/CustomOrderDetailModal.tsx
- apps/web/src/components/rentals/QuoteDetailAndConvertModal.tsx
- apps/web/src/pages/rentals/OrcamentosPage.tsx e CentralComercialPage.tsx
- links wa.me (WhatsApp)
No Electron, tudo isso é bloqueado em silêncio: cupom, relatório Z, contratos, orçamentos e links do WhatsApp provavelmente não abrem no aplicativo instalado. O arquivo apps/desktop/src/electron-shim.d.ts declara openExternal, mas o preload.ts não expõe.

Correção:
1. Crie um módulo puro, por exemplo apps/desktop/src/window-policy.ts, com uma função que classifica a URL pedida e devolve: abrir em janela interna, abrir no navegador do sistema ou negar. Regras: URLs blob: de mesma origem e URLs http(s) da mesma origem do servidor atual (PDFs gerados pela API) abrem em uma janela filha SEM o preload, com sandbox ligado, contextIsolation ligado e nodeIntegration desligado; URLs https:// externas (por exemplo wa.me e api.whatsapp.com) abrem com shell.openExternal e o handler devolve deny; qualquer outro esquema (file:, javascript:, data: etc.) é negado.
2. Use essa função em setWindowOpenHandler e também nos eventos will-navigate e will-redirect.
3. Garanta que a janela filha de PDF compartilhe a sessão (cookie) quando for uma URL da API que exige login.
4. Escreva testes de unidade da função de classificação em apps/desktop/src/ (o vitest da raiz já inclui apps/**/src/**/*.test.ts).
5. Verifique no web se há outras formas de abrir links (por exemplo window.location ou <a download>) e se funcionam no Electron.

Observação: não consigo testar o aplicativo empacotado daqui; ao final, me entregue um roteiro curto de teste manual no Windows e no Linux (abrir cupom, relatório Z, contrato e link do WhatsApp).
```

---

## Prompt 14 — Electron: IPC, sandbox, instância única e servidor embutido (itens 20 e 21)

```text
TAREFA 14 — ELECTRON: IPC, SANDBOX, INSTÂNCIA ÚNICA E SERVIDOR EMBUTIDO

Arquivos: apps/desktop/src/main.ts, apps/desktop/src/preload.ts, apps/desktop/src/mode-chooser.html, apps/desktop/scripts/build.mjs.

A) IPC sem validar o remetente: os handlers de registerIpcHandlers (zinc:set-client-mode, zinc:set-server-mode, zinc:reset-mode, zinc:get-config, zinc:get-diagnostic-context, zinc:test-client-connection, zinc:report-error) não verificam quem chamou. Em modo Cliente a janela carrega a página do servidor remoto, em HTTP puro. Um servidor falso ou um ataque no meio do caminho poderia chamar setClientMode e redirecionar o aplicativo para outro endereço.
   - Crie um helper assertTrustedSender(event, nivel) que lê event.senderFrame?.url. Canais que alteram a configuração (set-client-mode, set-server-mode, reset-mode, test-client-connection) só podem ser chamados pela tela local de escolha de modo (file:// do mode-chooser.html). Canais de leitura e de relato de erro podem aceitar também a origem do servidor atual (allowedNavigationOrigin).
   - ANTES de restringir, procure no web (apps/web/src) quem usa window.zincDesktop e quais canais; se o web precisar de resetMode ou setServerMode, mantenha apenas o mínimo e me explique.

B) sandbox: false no BrowserWindow. Ligue sandbox: true. O preload só usa contextBridge e ipcRenderer e process.platform; confirme que continua funcionando (o preload é empacotado em preload.cjs; verifique apps/desktop/scripts/build.mjs).

C) Instância única: não existe app.requestSingleInstanceLock(). Adicione; ao abrir uma segunda instância, foque a janela existente.

D) Servidor embutido: se o processo filho do servidor cair, o código só registra log e a tela fica quebrada, sem aviso nem reinício. Implemente: aviso ao usuário (dialog) e tentativa automática de reinício (limitada, por exemplo 3 vezes em 5 minutos), com opção manual de reiniciar.
   - waitForLocalServer aceita qualquer coisa que responda /health na porta. Confira health.service === 'zinc-server'. Se a porta estiver ocupada por outro programa, mostre uma mensagem clara em vez de conectar nele.
   - O servidor filho herda process.env inteiro. Monte o env explicitamente (inclua o necessário no Windows e no Linux, como PATH, SystemRoot, APPDATA, HOME, TEMP) e REMOVA variáveis que não devem ser herdadas (APP_URL, GEMINI_API_KEY, NODE_OPTIONS).

Testes: helper de confiança do remetente em teste de unidade (função pura que recebe a URL); o restante, roteiro de teste manual.
```

---

## Prompt 15 — Botão de dados de teste e modo de desenvolvimento (item 22)

```text
TAREFA 15 — BOTÃO DE DADOS DE TESTE E MODO DE DESENVOLVIMENTO

Problema a confirmar:
- apps/web/src/pages/FirstSetupWizardPage.tsx define showDevQuickFill como verdadeiro quando isDevPreview, import.meta.env.DEV, OU hostname localhost/127.0.0.1. No instalador, o modo Servidor abre o app em http://127.0.0.1:4320, então o dono vê o botão "Preencher dados de teste (1 clique)" em produção (e o botão preenche CPF/CNPJ de teste).
- apps/server/src/routes/auth.ts calcula isDevPreview a partir de ZINC_PACKAGED, NODE_ENV e APP_URL, mas ZINC_PACKAGED nunca é definido em apps/desktop/src/main.ts. Como o servidor filho herda process.env, uma variável APP_URL perdida no computador do usuário liga o modo de desenvolvimento.

Correção:
1. Mostre o botão apenas quando import.meta.env.DEV for verdadeiro. Remova as outras condições (hostname e isDevPreview).
2. Defina ZINC_PACKAGED=1 no env do servidor filho em main.ts (combine com a Tarefa 14, item D) e garanta que isDevPreview seja falso quando ZINC_PACKAGED=1, independentemente de APP_URL.
3. Procure outros atalhos de desenvolvimento acessíveis em produção (dados de teste, contas de exemplo, rotas de debug, console.log com dados sensíveis) e liste o que encontrar. Corrija o que for claramente de desenvolvimento.

Teste: teste do web (apps/web/src/__tests__) verificando que o botão não aparece quando import.meta.env.DEV é falso.
```

---

## Prompt 16 — Instalador, dependências e CI (itens 23 a 26)

```text
TAREFA 16 — INSTALADOR, DEPENDÊNCIAS E CI

A) Arquivos do instalador ausentes. apps/desktop/electron-builder.yml referencia build/icon.ico, build/icon.png e build/installer.nsh (nsis.include), mas a pasta apps/desktop/build/ não existe no projeto (o .gitignore tem a exceção !apps/desktop/build/, então ela deveria existir). Confirme. O include de um installer.nsh inexistente normalmente faz o build do .exe falhar.
   - Se a pasta realmente não existe, crie: icon.png (512x512), icon.ico (com tamanhos de 16 a 256) e um installer.nsh mínimo e válido, OU remova a linha include se não houver necessidade. Se não houver arte do logotipo no projeto, gere um ícone provisório usando as cores da marca (violeta #7C3AED e rosa #EC4899), diga claramente que é provisório e como eu o substituo. O instalador.nsh pode tratar o firewall da porta 4320 apenas se isso for simples e seguro; senão deixe comentado como pendência em PENDENCIAS.md.

B) apps/desktop/scripts/prepare-resources.mjs engole erros: o catch {} de copyDepTree esconde dependência que não foi copiada, e só segue "dependencies" diretas. O instalador pode sair sem um módulo e o servidor quebrar só na loja.
   - Registre todas as falhas. No final, verifique que existem em resources/server/node_modules: fastify, @fastify/cors, @fastify/cookie, argon2 (com os binários nativos), @prisma/client, zod e .prisma/client com o motor para Windows e para debian-openssl-3.0.x. Se faltar algo, faça o script sair com código 1 e mensagem clara.
   - Considere também optionalDependencies e peerDependencies quando necessário.
   - Mantenha coerente com a lista external de apps/server/scripts/build.mjs.

C) Teste de fumaça do pacote: no workflow, depois de gerar os recursos, suba o servidor empacotado (node apps/desktop/resources/server/index.js com ZINC_PORT e ZINC_DATA_DIR temporários), espere /health responder com service igual a zinc-server e encerre. Faça o workflow falhar se não responder.

D) Gerenciador de pacotes e dependências:
   - Hoje existe bun.lock, mas o CI usa pnpm com --no-frozen-lockfile e não há pnpm-lock.yaml. Escolha pnpm: gere e commite o pnpm-lock.yaml, remova bun.lock, adicione "packageManager" no package.json da raiz e passe o CI a usar --frozen-lockfile.
   - O package.json da raiz tem o campo "workspaces" sem apps/desktop e já existe pnpm-workspace.yaml; remova "workspaces" para não haver duas definições.
   - Mova para devDependencies o que é ferramenta de desenvolvimento (eslint, @eslint/js, typescript-eslint, globals, prettier, vite, @vitejs/plugin-react, @tailwindcss/vite, vitest, prisma, etc.), conferindo antes o que o build realmente precisa em produção.
   - Existem sobras do template do AI Studio: express, @google/genai, dotenv, @types/express e GEMINI_API_KEY no .env.example. Confirme por busca no repositório que nada usa e remova (mantenha APP_URL se ainda for usado, e documente).
   - packages/shared importa fflate e vitest sem declarar no próprio package.json. Declare onde são importados.
   - Rode pnpm install, typecheck, lint, test e o build do web e do servidor para provar que nada quebrou.

E) CI (.github/workflows):
   - build-installers.yml roda a cada push na main sem exigir que os testes passem. Faça-o depender do CI (workflow_call ou etapa de verificação antes).
   - Adicione permissions mínimas (contents: read) nos dois workflows.
   - Fixe as actions por versão exata; só fixe por hash de commit se você conseguir verificar o hash, e NÃO invente hashes.
   - Assinatura de código do instalador do Windows exige um certificado que eu não tenho: não implemente; registre em PENDENCIAS.md.
```

---

## Prompt 17 — Auditoria das áreas não revisadas

```text
TAREFA 17 — AUDITORIA DAS ÁREAS NÃO REVISADAS

Estas áreas NÃO foram lidas linha a linha na revisão anterior: apps/server/src/routes/finance.ts, rentals.ts, rental-availability.ts, quotes.ts, custom-orders.ts, inventory.ts, purchases.ts, fixed-assets.ts, payments-fiscal.ts, catalog-*.ts, customers.ts, suppliers.ts, company.ts, o restante de contracts.ts e pos.ts, e o front-end (apps/web/src).

Atue como auditor de segurança e de integridade de dados. PASSO 1 (sem alterar código): leia essas áreas aplicando esta lista e entregue um arquivo REVISAO-INTERNA.md com os achados (arquivo, trecho, severidade alta/média/baixa, descrição, correção sugerida). Não invente achados: cite o trecho real.

Lista de verificação:
1. Toda rota tem autenticação e a permissão correta para a ação (leitura x escrita x ação sensível)? Há rota que só exige login, mas deveria exigir permissão?
2. Transições de estado (liquidar parcela, estornar, cancelar, aprovar inventário, receber compra, confirmar Pix, cancelar nota fiscal, avançar status de locação) verificam o estado atual DENTRO da transação com updateMany condicional? Dá para executar duas vezes (liquidação em dobro, estorno em dobro, recebimento de compra em dobro)?
3. Padrões "ler, calcular em JavaScript, gravar" em saldo, estoque e contadores (use increment e decrement).
4. Reserva e disponibilidade de locação: a checagem de disponibilidade e a criação da reserva acontecem de forma atômica? Dá para reservar a mesma peça duas vezes em requisições simultâneas?
5. Dinheiro: sempre inteiro em centavos? Arredondamento de percentuais e comissões (bps) consistente? Valores negativos, zero ou enormes são recusados (z.number().int().min().max())?
6. Respostas que devolvem objetos do Prisma sem filtrar campos (hashes, tokens, credenciais criptografadas).
7. Entradas: limites de tamanho de texto e de listas, paginação com teto, importações (CSV, XML de NF-e) com limite de linhas e de tamanho, XML sem expansão de entidades externas.
8. IDOR: rotas por :id verificam se o usuário pode ver aquele registro?
9. Endpoints que geram PDF ou arquivo: nomes de arquivo sanitizados, tamanho limitado.
10. No web: dados sensíveis em logs de console, estado ou URLs; uso de dangerouslySetInnerHTML (não deve existir); validações só no cliente.

PASSO 2: depois de me entregar o REVISAO-INTERNA.md, PARE e aguarde. Eu direi quais itens corrigir. Não altere código no Passo 1.
```

---

## Prompt 18 — Fechamento: documentação e verificação final

```text
TAREFA 18 — FECHAMENTO

1. Atualize a documentação do projeto seguindo o padrão existente: crie docs/registro/14-endurecimento-seguranca.md descrevendo o que foi corrigido (por tarefa), adicione a entrada no REGISTRO.md, atualize SUPOSICOES.md com as decisões tomadas (retenção de auditoria, regras de PIN, política de estoque negativo, política de bloqueio de conta, ZINC_TRUST_PROXY, ZINC_HOST, ZINC_ALLOWED_ORIGINS) e atualize PENDENCIAS.md com o que depende de ambiente real (testes do instalador no Windows e no Linux, assinatura de código, HTTPS, envio de e-mail).
2. Atualize o README com as variáveis de ambiente novas e o aviso sobre rede sem criptografia.
3. Rode pnpm install --frozen-lockfile, pnpm prisma:generate, pnpm typecheck, pnpm lint, pnpm test, pnpm check:isolation, o build do web e o build do servidor. Mostre o resultado de cada um.
4. Faça um teste de regressão manual escrito (roteiro) para eu executar: primeiro acesso, login, troca por PIN, venda no PDV com dois caixas, cancelamento, devolução, assinatura de contrato por link, geração de PDF no desktop, abertura de link do WhatsApp, e uso de CLIENTE em outro computador.
5. Liste tudo o que NÃO foi corrigido ou foi corrigido parcialmente, com o motivo.
6. Rode uma busca final no repositório por: trustProxy, passwordHash, pinHash, signCodeHash, console.log com dados sensíveis, e confirme que nenhum resultado indevido restou.
```

---

## Checklist rápido para você

- [ ] Backup feito antes de começar.
- [ ] Prompt 0 colado e a IA confirmou.
- [ ] Prompt 1: testes do servidor rodam e você sabe o estado inicial.
- [ ] Prompts 2 a 8 (segurança do servidor) concluídos, com testes passando.
- [ ] Prompt 9 (banco) concluído antes de qualquer coluna nova nos prompts seguintes que dependam dele. Se preferir, faça o 9 logo depois do 1, pois os prompts 4, 8 e 10 criam colunas.
- [ ] Prompt 10 (PDV) concluído.
- [ ] Prompts 11 a 16 concluídos.
- [ ] Prompt 17: você leu o REVISAO-INTERNA.md e decidiu o que corrigir.
- [ ] Prompt 18: documentação e verificação final.
- [ ] Testes manuais no Windows e no Linux, com o instalador gerado pelo GitHub Actions.
