# Pacote Vivo — ERP ZiNC Decorações & Festas

- **Versão atual:** `0.1.0`
- **Etapa concluída:** ETAPA 13 — Pix, Maquininhas (SumUp e outras) e Emissão Fiscal (NFC-e / NF-e / NFS-e)
- **Versão do esquema do banco:** `0012_etapa13_payments_fiscal` (SQLite WAL)
- **Porta padrão do servidor:** `4320` (`ZINC_PORT`)
- **Pasta de dados isolada:** `ZINC_DATA_DIR` (padrão `AppData\ZINC-Decoracoes` no Windows e `~/.local/share/ZINC-Decoracoes` no Linux)

## Estado dos Módulos
| Etapa | Módulo | Status |
|---|---|---|
| 0 | Contexto mestre e escopo exclusivo da Loja | Concluído |
| 1 | Fundação do monorepo, Fastify + Prisma SQLite, React base, Electron Servidor/Cliente e workflows GitHub Actions | Concluído (aguardando validação real de `.exe`/`.deb` no GitHub) |
| 2 | Design System violeta/rosa, `menu-registry`, Ctrl+K, "Hoje na Loja", "Onde fica cada função?", componentes e gráficos 2D | Concluído |
| 3 | Assistente de primeiro acesso, login Argon2id, bloqueio por tentativas, recuperação de senha, empresa única, perfis RBAC (8 perfis + exceções), PIN PDV e auditoria | Concluído |
| 4 | Diagnóstico de erros (`requestId`, log rotativo sanitizado, `ErrorBoundary`, captura global Web/Desktop, "Copiar erro para a IA", `diagnostics:view` e painel de diagnóstico) | Concluído |
| 5 | Clientes PF/PJ com validação e duplicidade na mesma empresa, histórico base, Fornecedores, Equipe/Montadores e comissões diferenciadas, Anexos genéricos (foto/PDF), Assistente de importação CSV/Excel e busca rápida no Caixa PDV | Concluído |
| 6 | Produtos de venda (variações, múltiplos barcodes, promoções), Acervo de locação (unidades patrimoniais sequenciais com QR Code, manutenção e preços por cliente), Serviços da loja, Kits Pegue e Monte com checagem por data, Catálogo Visual, reajuste em massa, histórico de preços e etiquetas PDF 100% offline | Concluído |
| 7 | Financeiro base: plano de contas simples, centros de custo, contas bancárias/gavetas PDV/carteiras, transferências internas, implantação de saldos iniciais (contas + títulos + importação CSV/XLSX), contas a receber/pagar com rateio exato em centavos, despesa avulsa, multa e juros por atraso, baixa parcial/total, estorno auditado, comprovantes anexados e fluxo de caixa com gráficos 2D semanal/mensal/anual | Concluído |
| 8 | Inventário patrimonial próprio da loja (ficha, foto, depreciação demonstrativa com memória de cálculo, etiquetas QR, inventário físico, exportação contador/seguro e aprovação auditada), Estoque rigorosamente separado (mercadorias, acervo QR sem auto-liberação de alugados e consumíveis com conversão), Lotes/validade, Inventário cego/inicial, Compras com importação XML NF-e + contas a pagar e alertas na tela inicial | Concluído |
| 9 | Orçamentos de locação/venda/misto (WhatsApp e PDF offline com fotos), Hold provisório opcional, Motor de disponibilidade com preparo e kits, Conversão em 1 clique, Agenda Mensal/Semanal/Geral/Gantt com drag-and-drop anti-conflito, Fluxo completo de locação, Checklist com foto na saída e devolução, Avarias/Perdas/Multas com aprovação gerencial, Manutenção/Limpeza do acervo e Central Comercial Integrada | Concluído |
| 10 | Contratos exclusivos ZiNC (modelos editáveis, variáveis dinâmicas, biblioteca de cláusulas, aviso jurídico, PDF 1.4 offline com checklist e selo SHA-256, assinatura na tela / link remoto com código / upload físico, ativação integrada de locação + financeiro, aditivos com recálculo anti-conflito, histórico de versões e distrato) | Concluído |
| 11 | Caixa PDV estilo supermercado (abertura/sangria/suprimento/fechamento cego com relatórios X e Z, scanner com multiplicador e QR, atalhos F1–F11, venda/orçamento/locação no balcão, devolução rápida por QR, pagamentos combinados + Vale-Troca + Crediário, troca/devolução e comprovantes ESC/POS 58/80mm + gaveta e PDF A4/80mm) | Concluído |
| 12 | Encomendas e produção sob medida (arcos de balões, painéis sublimados, topos de bolo e kits temáticos com Kanban 5 etapas e arrastar-e-soltar, alertas de atraso/prazo hoje, baixa e estorno fracionado de consumíveis com lote, recálculo automático de custo/lucro/margem real, financeiro integrado 1.03/ENCOMENDAS, recebimento direto e na gaveta do Caixa PDV, emissão de contrato `CUSTOM_SALE`, fotos de referência em Anexos, integração Agenda/Hoje na Loja/Central Comercial/Clientes e PDFs offline de recibo e comprovante de entrega) | Concluído |
| 13 | Pix, Maquininhas (SumUp e adquirentes com taxas 1x–12x e repasse opcional), Conciliação de cartões na Cat. `2.08`, Pix BR Code + PDF offline e Emissão Fiscal NFC-e / NF-e / NFS-e (chave 44 dígitos, XML e DANFE Auxiliar PDF offline) | Concluído |
| 14–20 | Próximas etapas do sistema | Pendente |

