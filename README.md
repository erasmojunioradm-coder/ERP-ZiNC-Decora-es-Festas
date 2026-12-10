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

---

## 5. Como conferir se o motor do Prisma ficou fora do `app.asar`

O SQLite usa binários nativos do Prisma para Windows e Linux (`binaryTargets = ["native", "windows", "debian-openssl-3.0.x"]` em `apps/server/prisma/schema.prisma`). Para evitar falhas de leitura dentro do arquivo compactado `app.asar`:

1. Após rodar `pnpm --filter @zinc/desktop build`, confira se existem os binários dentro da pasta:
   - `apps/desktop/resources/server/node_modules/.prisma/client/`
2. No aplicativo já instalado, dentro da pasta de instalação (`resources/server/node_modules/.prisma/client/`), os arquivos `query_engine-windows.dll.node` (no Windows) e `libquery_engine-debian-openssl-3.0.x.so.node` (no Linux) ficam fora do `app.asar`.
3. Além disso, `apps/desktop/electron-builder.yml` configura explicitamente `asarUnpack` para `**/.prisma/**`, `**/@prisma/**` e `**/prisma/**`.
