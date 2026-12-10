# Registro de Isolamento — ZiNC Decorações & Festas

- **Regra fundamental:** Esta instalação atende exclusivamente à empresa **ZiNC Decorações & Festas**.
- **Banco de dados:** Um único banco SQLite isolado na pasta de dados do computador (`ZINC-Decoracoes`).
- **Modelos iniciais (`schema.prisma`):**
  - `SystemMeta`: metadados técnicos e versão do esquema (`schemaVersion`).
  - `CompanyProfile`: registro único da empresa (`id = "zinc-loja-unica"`), sem suporte a múltiplas empresas.
- **Verificação automática:** O script `scripts/check-isolation.mjs` e o workflow `ci.yml` impedem a entrada de termos multiempresa (`companySwitcher`, `tenantSelector`, `tenant_id`) e de termos de buffet gastronômico.
