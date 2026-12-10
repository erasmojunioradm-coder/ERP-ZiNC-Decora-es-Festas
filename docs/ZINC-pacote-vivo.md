# Pacote Vivo — ERP ZiNC Decorações & Festas

- **Versão atual:** `0.1.0`
- **Etapa concluída:** ETAPA 3 — Cadastro da empresa, login, recuperação de senha, perfis e auditoria
- **Versão do esquema do banco:** `0002_etapa3_auth_company` (SQLite WAL)
- **Porta padrão do servidor:** `4320` (`ZINC_PORT`)
- **Pasta de dados isolada:** `ZINC_DATA_DIR` (padrão `AppData\ZINC-Decoracoes` no Windows e `~/.local/share/ZINC-Decoracoes` no Linux)

## Estado dos Módulos
| Etapa | Módulo | Status |
|---|---|---|
| 0 | Contexto mestre e escopo exclusivo da Loja | Concluído |
| 1 | Fundação do monorepo, Fastify + Prisma SQLite, React base, Electron Servidor/Cliente e workflows GitHub Actions | Concluído (aguardando validação real de `.exe`/`.deb` no GitHub) |
| 2 | Design System violeta/rosa, `menu-registry`, Ctrl+K, "Hoje na Loja", "Onde fica cada função?", componentes e gráficos 2D | Concluído |
| 3 | Assistente de primeiro acesso, login Argon2id, bloqueio por tentativas, recuperação de senha, empresa única, perfis RBAC (8 perfis + exceções), PIN PDV e auditoria | Concluído |
| 4–20 | Próximas etapas do sistema | Pendente |
