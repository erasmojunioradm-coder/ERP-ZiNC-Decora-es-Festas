import {formatBRL} from '@zinc/shared';
import {lazy, Suspense, useState} from 'react';
import {ShoppingCart, Sparkles} from 'lucide-react';
import {
  ConfirmDialog,
  DataTable,
  DatePicker,
  EmptyState,
  FormField,
  InlineHelp,
  KeyboardHint,
  MoneyInput,
  PageHeader,
  ProductTile,
  QuickActionTile,
  RangePicker,
  SectionCard,
  Skeleton,
  StatCard,
  StatusBadge,
  Stepper,
  Tabs,
  Timeline,
  useToast,
  Wizard,
  type DataTableColumn,
  type DateRangeValue,
} from '../components/ui/index.js';
import {useTheme} from '../context/ThemeContext.js';

const LazyChartsShowcase = lazy(() => import('../components/ChartsShowcaseSection.js'));

interface SampleCatalogRow {
  id: string;
  code: string;
  name: string;
  category: 'Locação' | 'Venda' | 'Encomenda';
  priceCents: number;
  status: 'Disponível' | 'Em manutenção';
}

const SAMPLE_TABLE_ROWS: SampleCatalogRow[] = [
  {
    id: '1',
    code: 'LOC-001',
    name: 'Painel Romano Dourado 2m',
    category: 'Locação',
    priceCents: 14000,
    status: 'Disponível',
  },
  {
    id: '2',
    code: 'VND-045',
    name: 'Pacote 50 Balões Látex Lilás',
    category: 'Venda',
    priceCents: 2490,
    status: 'Disponível',
  },
  {
    id: '3',
    code: 'ENC-012',
    name: 'Arco Orgânico Desconstruído 3m',
    category: 'Encomenda',
    priceCents: 38000,
    status: 'Disponível',
  },
  {
    id: '4',
    code: 'LOC-018',
    name: 'Trio Cilindros MDF Rosê',
    category: 'Locação',
    priceCents: 9500,
    status: 'Em manutenção',
  },
];

const TABLE_COLUMNS: DataTableColumn<SampleCatalogRow>[] = [
  {key: 'code', header: 'Código', accessor: (r) => r.code},
  {key: 'name', header: 'Item da Loja', accessor: (r) => r.name},
  {key: 'category', header: 'Tipo', accessor: (r) => r.category},
  {
    key: 'priceCents',
    header: 'Valor',
    align: 'right',
    accessor: (r) => r.priceCents,
    render: (r) => <span className="font-mono font-semibold">{formatBRL(r.priceCents)}</span>,
  },
  {
    key: 'status',
    header: 'Estado',
    accessor: (r) => r.status,
    render: (r) => (
      <StatusBadge
        tone={r.status === 'Disponível' ? 'success' : 'warning'}
        label={r.status}
      />
    ),
  },
];

export function DesignSystemPage() {
  const {showToast} = useToast();
  const {
    theme,
    toggleTheme,
    fontScale,
    increaseFont,
    decreaseFont,
    highContrast,
    toggleHighContrast,
    reducedMotion,
    toggleReducedMotion,
  } = useTheme();

  const [moneyCents, setMoneyCents] = useState(14990);
  const [dateVal, setDateVal] = useState('2026-12-15');
  const [rangeVal, setRangeVal] = useState<DateRangeValue>({
    start: '2026-12-01',
    end: '2026-12-15',
  });
  const [confirmOpen, setConfirmOpen] = useState(false);

  return (
    <div className="space-y-8">
      <PageHeader
        kicker="Conferência Visual · Etapa 2"
        title="Design System — ZiNC Decorações & Festas"
        subtitle="Tokens violeta e rosa, controles de acessibilidade, biblioteca de componentes e kit completo de gráficos 2D."
        actions={
          <button
            type="button"
            onClick={() =>
              showToast({
                title: 'Ação concluída com sucesso',
                description: 'Exemplo de notificação rápida (Toast) do sistema.',
                tone: 'success',
              })
            }
            className="min-h-[44px] rounded-xl bg-violet-600 px-4 py-2 text-sm font-semibold text-white hover:bg-violet-700 cursor-pointer"
          >
            Testar Toast
          </button>
        }
      />

      {/* Paleta e Acessibilidade */}
      <SectionCard
        title="Identidade Visual e Acessibilidade"
        description="Fontes empacotadas offline (Plus Jakarta Sans + JetBrains Mono), contraste AA e controles salvos no navegador."
      >
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          <div className="space-y-3">
            <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">
              Cores principais
            </p>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div className="rounded-xl border border-slate-200 p-3 dark:border-slate-800">
                <div className="h-10 rounded-lg bg-[#7C3AED]" />
                <p className="mt-2 text-xs font-semibold">Violeta ZiNC</p>
                <p className="font-mono text-[11px] text-slate-500">#7C3AED</p>
              </div>
              <div className="rounded-xl border border-slate-200 p-3 dark:border-slate-800">
                <div className="h-10 rounded-lg bg-[#EC4899]" />
                <p className="mt-2 text-xs font-semibold">Rosa Apoio</p>
                <p className="font-mono text-[11px] text-slate-500">#EC4899</p>
              </div>
              <div className="rounded-xl border border-slate-200 p-3 dark:border-slate-800">
                <div className="h-10 rounded-lg bg-[#10B981]" />
                <p className="mt-2 text-xs font-semibold">Disponível</p>
                <p className="font-mono text-[11px] text-slate-500">#10B981</p>
              </div>
              <div className="rounded-xl border border-slate-200 p-3 dark:border-slate-800">
                <div className="h-10 rounded-lg bg-[#F59E0B]" />
                <p className="mt-2 text-xs font-semibold">Atenção</p>
                <p className="font-mono text-[11px] text-slate-500">#F59E0B</p>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={toggleTheme}
              className="min-h-[44px] rounded-xl border border-slate-200 px-4 py-2 text-xs font-semibold hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800 cursor-pointer"
            >
              Tema: {theme === 'dark' ? 'Escuro' : 'Claro'}
            </button>
            <button
              type="button"
              onClick={decreaseFont}
              className="min-h-[44px] rounded-xl border border-slate-200 px-4 py-2 font-mono text-xs font-bold hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800 cursor-pointer"
            >
              A−
            </button>
            <button
              type="button"
              onClick={increaseFont}
              className="min-h-[44px] rounded-xl border border-slate-200 px-4 py-2 font-mono text-xs font-bold hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800 cursor-pointer"
            >
              A+ ({fontScale.toUpperCase()})
            </button>
            <button
              type="button"
              onClick={toggleHighContrast}
              className="min-h-[44px] rounded-xl border border-slate-200 px-4 py-2 text-xs font-semibold hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800 cursor-pointer"
            >
              Alto contraste: {highContrast ? 'Sim' : 'Não'}
            </button>
            <button
              type="button"
              onClick={toggleReducedMotion}
              className="min-h-[44px] rounded-xl border border-slate-200 px-4 py-2 text-xs font-semibold hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800 cursor-pointer"
            >
              Reduzir movimento: {reducedMotion ? 'Sim' : 'Não'}
            </button>
          </div>
        </div>
      </SectionCard>

      {/* StatCard, QuickActionTile, StatusBadge, InlineHelp, KeyboardHint */}
      <SectionCard
        title="Cartões, Ações Rápidas, Selos e Atalhos"
        description="Elementos com alvos de toque confortáveis (>= 44px) e contraste acessível."
      >
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <StatCard label="Exemplo StatCard" value="R$ 1.490,00" hint="Números tabulares" icon={Sparkles} />
          <QuickActionTile
            title="Exemplo QuickActionTile"
            subtitle="Botão colorido para atalho"
            icon={ShoppingCart}
            tone="violet"
            onClick={() => showToast({title: 'Atalho acionado', tone: 'info'})}
          />
          <div className="space-y-3 rounded-2xl border border-slate-200 p-4 dark:border-slate-800">
            <p className="text-xs font-semibold text-slate-500">StatusBadge</p>
            <div className="flex flex-wrap gap-2">
              <StatusBadge label="Disponível" tone="success" />
              <StatusBadge label="Atenção" tone="warning" />
              <StatusBadge label="Atrasado" tone="danger" />
              <StatusBadge label="Reservado" tone="info" />
            </div>
          </div>
          <div className="space-y-3 rounded-2xl border border-slate-200 p-4 dark:border-slate-800">
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-600 dark:text-slate-300">
              <span>Ajuda &amp; Teclado</span>
              <InlineHelp text="Explicação simples ao lado do campo para ajudar novos operadores." />
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <KeyboardHint keys={['Ctrl', 'K']} />
              <KeyboardHint keys={['F10']} />
            </div>
            <button
              type="button"
              onClick={() => setConfirmOpen(true)}
              className="min-h-[40px] rounded-xl border border-rose-200 px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-50 dark:border-rose-900 dark:text-rose-300 dark:hover:bg-rose-950/50 cursor-pointer"
            >
              Abrir ConfirmDialog
            </button>
          </div>
        </div>
      </SectionCard>

      {/* Campos de Formulário & ProductTiles */}
      <SectionCard
        title="Campos de Entrada e Cartões do PDV (ProductTile)"
        description="MoneyInput com centavos inteiros, seletores de data e cartões de item prontos para toque."
      >
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          <div className="space-y-4">
            <FormField
              label="MoneyInput (valor em centavos)"
              required
              hint={`Valor armazenado em centavos: ${moneyCents} (${formatBRL(moneyCents)})`}
            >
              <MoneyInput valueCents={moneyCents} onChangeCents={setMoneyCents} />
            </FormField>

            <FormField label="DatePicker">
              <DatePicker value={dateVal} onChange={setDateVal} />
            </FormField>

            <FormField label="RangePicker (período de consulta)">
              <RangePicker value={rangeVal} onChange={setRangeVal} />
            </FormField>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <ProductTile
              name="Kit Pegue e Monte Fazendinha"
              kindLabel="Kit"
              skuOrCode="KIT-001"
              priceCents={18900}
              onSelect={() =>
                showToast({title: 'Kit selecionado no exemplo', tone: 'success'})
              }
            />
            <ProductTile
              name="Arco de Balões Orgânico 3m"
              kindLabel="Encomenda"
              skuOrCode="ENC-010"
              priceCents={34000}
              onSelect={() =>
                showToast({title: 'Encomenda selecionada no exemplo', tone: 'info'})
              }
            />
            <ProductTile
              name="Pacote Balões Lilás nº 9"
              kindLabel="Venda"
              skuOrCode="789000123"
              priceCents={2490}
              onSelect={() => showToast({title: 'Produto selecionado', tone: 'success'})}
            />
            <ProductTile
              name="Mesa Cilindro Dourada"
              kindLabel="Locação"
              skuOrCode="PAT-044"
              priceCents={6500}
              available={false}
              onSelect={() => undefined}
            />
          </div>
        </div>
      </SectionCard>

      {/* DataTable */}
      <SectionCard
        title="Tabela de Dados (DataTable)"
        description="Busca, filtro, ordenação, colunas configuráveis, paginação e exportação CSV."
      >
        <DataTable
          data={SAMPLE_TABLE_ROWS}
          columns={TABLE_COLUMNS}
          rowKey={(r) => r.id}
          filterLabel="Tipo"
          filterOptions={[
            {label: 'Locação', value: 'Locação'},
            {label: 'Venda', value: 'Venda'},
            {label: 'Encomenda', value: 'Encomenda'},
          ]}
          onFilterValue={(r) => r.category}
          exportFileName="exemplo-design-system.csv"
          pageSize={3}
        />
      </SectionCard>

      {/* Tabs, Wizard, Stepper, Timeline, EmptyState e Skeleton */}
      <SectionCard
        title="Fluxos, Abas, Linha do Tempo e Estado Vazio"
        description="Componentes estruturais para assistentes de configuração, contratos e históricos."
      >
        <Tabs
          items={[
            {
              id: 'wizard',
              label: 'Wizard e Stepper',
              content: (
                <Wizard
                  steps={[
                    {
                      id: 's1',
                      title: 'Dados básicos',
                      description: 'Passo 1',
                      content: (
                        <p className="text-sm text-slate-600 dark:text-slate-300">
                          Exemplo de conteúdo do primeiro passo do Wizard.
                        </p>
                      ),
                    },
                    {
                      id: 's2',
                      title: 'Confirmação',
                      description: 'Passo 2',
                      content: (
                        <p className="text-sm text-slate-600 dark:text-slate-300">
                          Revise e clique em Concluir para disparar a ação final.
                        </p>
                      ),
                    },
                  ]}
                  onComplete={() =>
                    showToast({title: 'Wizard concluído!', tone: 'success'})
                  }
                />
              ),
            },
            {
              id: 'timeline',
              label: 'Timeline e Stepper',
              content: (
                <div className="space-y-6">
                  <Stepper
                    currentStep={1}
                    steps={[
                      {id: '1', label: 'Reservado'},
                      {id: '2', label: 'Separado'},
                      {id: '3', label: 'Entregue'},
                      {id: '4', label: 'Conferido'},
                    ]}
                  />
                  <Timeline
                    items={[
                      {
                        id: 't1',
                        title: 'Orçamento aprovado pela cliente',
                        timestamp: '10/12/2026 09:30',
                        actor: 'Atendente',
                        status: 'done',
                      },
                      {
                        id: 't2',
                        title: 'Peças em separação no depósito',
                        timestamp: '10/12/2026 11:00',
                        actor: 'Estoquista',
                        status: 'current',
                      },
                    ]}
                  />
                </div>
              ),
            },
            {
              id: 'empty',
              label: 'EmptyState e Skeleton',
              content: (
                <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
                  <EmptyState
                    title="Nenhuma locação cadastrada ainda"
                    description="Crie a primeira locação ou orçamento para acompanhar retiradas e devoluções."
                    actionLabel="Exemplo de Ação"
                    onAction={() => showToast({title: 'Botão de ação clicado', tone: 'info'})}
                  />
                  <div className="space-y-3 rounded-2xl border border-slate-200 p-5 dark:border-slate-800">
                    <p className="text-xs font-semibold text-slate-500">Skeleton Loading</p>
                    <Skeleton className="h-8 w-2/3" />
                    <Skeleton className="h-12 w-full" />
                    <Skeleton className="h-12 w-full" />
                  </div>
                </div>
              ),
            },
          ]}
        />
      </SectionCard>

      {/* Kit de Gráficos 2D carregado sob demanda */}
      <SectionCard
        title="Kit de Gráficos 2D (Carregado sob Demanda)"
        description="Todos os 8 tipos com rótulos, valores visíveis, dicas ao passar o mouse, botão Ver como tabela e Baixar imagem PNG."
      >
        <Suspense
          fallback={
            <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
              <Skeleton className="h-64 w-full" />
              <Skeleton className="h-64 w-full" />
            </div>
          }
        >
          <LazyChartsShowcase />
        </Suspense>
      </SectionCard>

      <ConfirmDialog
        open={confirmOpen}
        title="Confirmar ação de exemplo?"
        description="Esta janela acessível demonstra a confirmação clara antes de ações importantes ou irreversíveis."
        confirmLabel="Sim, confirmar"
        onConfirm={() => {
          setConfirmOpen(false);
          showToast({title: 'Ação confirmada', tone: 'success'});
        }}
        onCancel={() => setConfirmOpen(false)}
      />
    </div>
  );
}
