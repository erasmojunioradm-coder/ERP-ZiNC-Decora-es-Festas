# CONTEXTO — ERP ZiNC Decorações & Festas (ETAPA 0)

## Empresa atendida (sistema exclusivo)
- **Nome de exibição inicial:** ZiNC Decorações & Festas.
- **Escopo:** loja de artigos de decoração e festas com Caixa PDV (estilo supermercado) para orçamentos, vendas no balcão, locação de peças e kits de decoração (pegue e monte ou com montagem/frete) e encomendas/produção sob medida (arcos de balões, painéis e personalizados).
- **Regra de isolamento:** sistema 100% independente. Proibido criar multiempresa, seletor de empresa, painel consolidado ou funções de buffet gastronômico.
- **Identidade visual:** violeta (`#7C3AED`) com rosa (`#EC4899`) de apoio.

## Stack obrigatória
- Monorepo `pnpm`: `apps/desktop` (Electron), `apps/web` (React + TypeScript + Vite + Tailwind + lucide-react + TanStack Query + React Router + react-hook-form + Zod), `apps/server` (Node + TypeScript + Fastify + Prisma), `packages/shared`.
- Banco de dados SQLite em modo WAL via Prisma; apenas `apps/server` acessa o banco.
- Instaladores `.exe` (NSIS) e `.deb` gerados via GitHub Actions.
- Modos de execução: **SERVIDOR** e **CLIENTE** (conectado ao servidor pela rede/VPN).
