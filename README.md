# ERP ZiNC Decorações & Festas

Sistema independente e exclusivo da **ZiNC Decorações & Festas** para gestão da loja: Caixa PDV (vendas no balcão, orçamentos e locações), acervo de peças e kits de decoração, encomendas sob medida e financeiro.

---

## 1. Como rodar no modo desenvolvimento (AI Studio ou navegador)

No terminal do projeto (ou usando o preview automático do Google AI Studio):

```bash
pnpm install
pnpm prisma:generate
pnpm dev
```

*(Caso seu computador não tenha o `pnpm`, você também pode usar `npm run prisma:generate` e `npm run dev`.)*

Depois, abra no navegador:

- Interface Web: `http://localhost:3000`
- Saúde do Servidor Fastify: `http://localhost:4320/health`

Para rodar as verificações de código e testes:

```bash
pnpm typecheck
pnpm test
pnpm check:isolation
```

---

## 2. Como enviar o código para o GitHub e gerar os instaladores `.exe` e `.deb`

O Google AI Studio roda na nuvem em navegador e não gera instaladores nativos de Windows (`.exe`) e Linux/Pop!_OS (`.deb`) sozinho. Para gerar os instaladores com segurança:

1. Crie um repositório **privado** no GitHub exclusivo para este sistema (exemplo: `erp-zinc-decoracoes`).
2. Envie (push) todo o código deste projeto para o repositório no GitHub.
3. No site do GitHub, clique na aba **Actions**:
   - O fluxo **CI - Verificação e Testes** roda automaticamente a cada envio e mostra um bloco **"Resumo para copiar e colar na IA"** caso algum erro apareça.
   - O fluxo **Gerar Instaladores (.exe e .deb)** gera automaticamente os arquivos de instalação para Windows (`windows-latest`) e Linux/Pop!_OS (`ubuntu-latest`). Você também pode executá-lo manualmente clicando em **Run workflow**.
4. Quando o workflow terminar com sinal verde, role até o final da página da execução em **Artifacts** e baixe:
   - `instalador-zinc-win` (contém o arquivo `.exe` do Windows)
   - `instalador-zinc-linux` (contém o arquivo `.deb` para Pop!_OS / Ubuntu)

---

## 3. Como instalar nos computadores da Loja

### No Windows 10 / Windows 11 (`.exe`)

1. Descompacte o arquivo baixado de `instalador-zinc-win` e dê dois cliques no arquivo `.exe`.
2. Siga o assistente de instalação em português.
3. Durante a instalação, o assistente perguntará se deseja liberar a porta **4320** no Firewall do Windows. Clique em **Sim** no computador que será o **SERVIDOR** (para que os outros caixas consigam se conectar pela rede local).
4. Ao abrir o aplicativo pela primeira vez, escolha se este computador é o **SERVIDOR** ou um **CLIENTE** (`IP:porta` do servidor, por exemplo `192.168.1.50:4320`).

### No Pop!_OS / Ubuntu (`.deb`)

1. Descompacte o arquivo `.deb` baixado de `instalador-zinc-linux`.
2. Abra o terminal na pasta do arquivo e execute:

```bash
sudo apt install ./ERP-ZINC-Decoracoes-*.deb
```

3. Se o firewall (`ufw`) estiver ativo no computador **SERVIDOR**, libere a porta 4320 na rede local:

```bash
sudo ufw allow 4320/tcp
sudo ufw status
```

---

## 4. Onde ficam os dados da Loja (isolamento total)

Cada instalação guarda seus dados de forma isolada na pasta do usuário (preservada mesmo se o programa for desinstalado ou atualizado):

- **Windows:** `%APPDATA%\ZINC-Decoracoes` (`db/`, `attachments/`, `logs/`, `backups/`)
- **Linux / Pop!_OS:** `~/.local/share/ZINC-Decoracoes` (`db/`, `attachments/`, `logs/`, `backups/`)

É possível alterar a porta e a pasta de dados usando as variáveis de ambiente `ZINC_PORT` (padrão `4320`) e `ZINC_DATA_DIR`.

Variáveis de rede e segurança do servidor:
- `ZINC_HOST`: endereço de escuta do servidor (`127.0.0.1` por padrão no desenvolvimento e em uso local; o aplicativo Desktop em modo **SERVIDOR** define `0.0.0.0` automaticamente para receber conexões dos terminais **CLIENTE**, ou `127.0.0.1` se a opção de caixa único estiver marcada).
- `ZINC_TRUST_PROXY=1`: habilita confiança em cabeçalhos de proxy (`X-Forwarded-For`, `X-Forwarded-Proto`, `X-Forwarded-Host`). Deixe desligado (`0` / não definido) quando o servidor rodar direto na rede local sem proxy reverso na frente.
- `ZINC_ALLOWED_ORIGINS`: lista separada por vírgula de origens ou hostnames adicionais liberados no CORS e CSRF além de `localhost`, `*.local` e IPs privados/loopback.

Aviso sobre tráfego na rede local (HTTP sem criptografia):
- Entre computadores **SERVIDOR** e **CLIENTE**, o tráfego interno padrão usa HTTP puro. Senhas, PINs e cookies de sessão trafegam em claro pela rede da loja; em redes sem fio compartilhadas, abertas ou fora da loja física, **utilize sempre uma VPN criptografada** (como WireGuard ou Tailscale) ou um proxy reverso HTTPS local antes de expor o acesso.

Chave de criptografia das integrações (`.zinc-secrets.key`):
- Quando `ZINC_CREDENTIALS_SECRET` não é definida, o servidor cria o arquivo `.zinc-secrets.key` na pasta raiz de dados (`ZINC_DATA_DIR`) para criptografar tokens fiscais e chaves de maquininhas em AES-256-GCM.
- **Guarde uma cópia dessa chave (ou do valor de `ZINC_CREDENTIALS_SECRET`) separada dos arquivos de `backups/`**: quem obtiver um backup do banco junto com `.zinc-secrets.key` consegue descriptografar as credenciais salvas.
- No Linux, o arquivo é gravado com permissão `0o600`; **no Windows, o modo `0o600` do Node.js não aplica restrição completa de ACL**, portanto proteja o acesso da conta de usuário do sistema operacional no computador Servidor.

---

## 5. Banco de dados e migrações

- A fonte única de verdade da estrutura SQLite em produção e nos instaladores é o executor versionado em `apps/server/src/db.ts` (tabela `_ZincSchemaMigration`), com backup automático do banco (`.db`, `-wal`, `-shm`) em `backups/` antes de qualquer migração pendente em bancos existentes.
- A pasta `apps/server/prisma/migrations/` é mantida apenas como registro histórico das etapas iniciais (Etapas 1 a 5); não utilize `prisma migrate` em produção.

---

## 6. Como conferir se o motor do Prisma ficou fora do `app.asar`

O SQLite usa binários nativos do Prisma para Windows e Linux (`binaryTargets = ["native", "windows", "debian-openssl-3.0.x"]` em `apps/server/prisma/schema.prisma`). Para evitar falhas de leitura dentro do arquivo compactado `app.asar`:

1. Após rodar `pnpm --filter @zinc/desktop build`, confira se existem os binários dentro da pasta:
   - `apps/desktop/resources/server/node_modules/.prisma/client/`
2. No aplicativo já instalado, dentro da pasta de instalação (`resources/server/node_modules/.prisma/client/`), os arquivos `query_engine-windows.dll.node` (no Windows) e `libquery_engine-debian-openssl-3.0.x.so.node` (no Linux) ficam fora do `app.asar`.
3. Além disso, `apps/desktop/electron-builder.yml` configura explicitamente `asarUnpack` para `**/.prisma/**`, `**/@prisma/**` e `**/prisma/**`.
