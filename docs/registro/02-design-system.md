# ETAPA 2 — Design System e Experiência Bonita

## O que foi entregue
1. **Tokens e Acessibilidade (`apps/web/src/index.css` e `ThemeContext.tsx`):**
   - Paleta exclusiva **violeta (`#7C3AED`)** com **rosa (`#EC4899`)** de apoio.
   - Modo claro e escuro com `@custom-variant dark`, controle de tamanho de letra (`A−` / `A+`), alto contraste e respeito a `prefers-reduced-motion` (e alternância manual), salvos em `localStorage`.
   - Fontes `Plus Jakarta Sans` e `JetBrains Mono` empacotadas offline via `@fontsource/*`, sem CDN.
2. **Registro Único de Menus (`apps/web/src/config/menu-registry.ts`):**
   - Fonte única para barra lateral (`Sidebar.tsx`), busca global `Ctrl+K` (`GlobalSearchModal.tsx`), página **"Onde fica cada função?"** (`/ajuda/onde-fica`) e roteamento principal (`App.tsx`).
   - Grupos organizados por rotina da Loja: *Início*, *Caixa PDV*, *Clientes e Comercial*, *Acervo e Estoque*, *Encomendas e Operação*, *Financeiro*, *Agenda e Relatórios* e *Administração*.
3. **Componentes Reutilizáveis (`apps/web/src/components/ui/`):**
   - `PageHeader`, `StatCard`, `SectionCard`, `DataTable` (busca, filtro, ordenação, paginação, colunas configuráveis e exportação CSV), `FormField`, `MoneyInput`, `DatePicker`, `RangePicker`, `Wizard`, `Tabs`, `ProductTile`, `EmptyState` (SVG próprio), `ConfirmDialog`, `Toast` (`ToastProvider`/`useToast`), `Skeleton`, `StatusBadge`, `Stepper`, `Timeline`, `QuickActionTile`, `InlineHelp` e `KeyboardHint`.
4. **Kit de Gráficos 2D (`apps/web/src/charts/`):**
   - Carregado sob demanda (`React.lazy`) apenas nas telas de painéis/relatórios e `/design-system`: `BarChart2D`, `StackedColumnChart2D`, `DonutChart2D` (rosca e pizza), `LineChart2D`, `AreaChart2D`, `HorizontalRankingChart2D`, `GoalGaugeChart2D` e `SparklineChart2D`.
   - Dicas ao passar o mouse, rótulos/valores visíveis, botão **"Ver como tabela"** e botão **"Baixar imagem"** (PNG offline).
5. **Páginas principais implementadas:**
   - `/` — **Hoje na Loja** (atalhos rápidos, favoritos fixados e indicadores da loja)
   - `/ajuda/onde-fica` — **Onde fica cada função?** (índice pesquisável e tour guiado por perfil)
   - `/relatorios/painel` — **Painel de Indicadores** (gráficos 2D carregados sob demanda)
   - `/design-system` — **Design System ZiNC** (conferência visual completa)
   - `/configuracoes/sistema` — **Sistema, Rede e Diagnóstico** (recursos da Etapa 1 integrados ao novo visual)
