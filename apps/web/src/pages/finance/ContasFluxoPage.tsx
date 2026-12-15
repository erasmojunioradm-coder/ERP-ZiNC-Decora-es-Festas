import {useQuery, useQueryClient} from '@tanstack/react-query';
import {
  FINANCE_ACCOUNT_TYPE_LABELS,
  FINANCE_MOVEMENT_TYPE_LABELS,
  FINANCE_PAYMENT_METHOD_LABELS,
  formatBRL,
  formatIsoDateBR,
  todayIsoDateSP,
} from '@zinc/shared';
import {
  ArrowDownLeft,
  ArrowRightLeft,
  ArrowUpRight,
  FolderTree,
  Landmark,
  Pencil,
  Plus,
  ReceiptText,
  Scale,
  Wallet,
} from 'lucide-react';
import {useState} from 'react';
import {DonutChart2D, StackedColumnChart2D} from '../../charts/index.js';
import {FinanceAccountsDrawerModal} from '../../components/finance/FinanceAccountsDrawerModal.js';
import {FinanceEntryFormModal} from '../../components/finance/FinanceEntryFormModal.js';
import {FinancePlanOfAccountsModal} from '../../components/finance/FinancePlanOfAccountsModal.js';
import {FinanceTransferModal} from '../../components/finance/FinanceTransferModal.js';
import {OpeningBalancesModal} from '../../components/finance/OpeningBalancesModal.js';
import type {
  FinanceAccountItem,
  FinanceCashFlowMovementItem,
  FinanceCashFlowResponse,
  FinanceMetadataResponse,
} from '../../components/finance/finance-types.js';
import {
  DataTable,
  DatePicker,
  EmptyState,
  PageHeader,
  SectionCard,
  StatCard,
  StatusBadge,
  type DataTableColumn,
} from '../../components/ui/index.js';
import {useAuth} from '../../context/AuthContext.js';
import {apiFetch} from '../../lib/api.js';

export function ContasFluxoPage() {
  const {user} = useAuth();
  const queryClient = useQueryClient();
  const canSettle = Boolean(user?.isOwner || user?.permissions.includes('finance:settle'));

  const [period, setPeriod] = useState<'weekly' | 'monthly' | 'annual'>('monthly');
  const [referenceDate, setReferenceDate] = useState(todayIsoDateSP());
  const [accountIdFilter, setAccountIdFilter] = useState('ALL');

  const [accountModalOpen, setAccountModalOpen] = useState(false);
  const [editingAccount, setEditingAccount] = useState<FinanceAccountItem | null>(null);
  const [transferModalOpen, setTransferModalOpen] = useState(false);
  const [openingModalOpen, setOpeningModalOpen] = useState(false);
  const [expenseModalOpen, setExpenseModalOpen] = useState(false);
  const [planModalOpen, setPlanModalOpen] = useState(false);

  const cashFlowQuery = useQuery({
    queryKey: ['finance', 'cash-flow', period, referenceDate, accountIdFilter],
    queryFn: () =>
      apiFetch<FinanceCashFlowResponse>(
        `/api/v1/finance/cash-flow?period=${period}&referenceDate=${encodeURIComponent(referenceDate)}&accountId=${encodeURIComponent(accountIdFilter)}`,
      ),
  });

  const metadataQuery = useQuery({
    queryKey: ['finance', 'metadata'],
    queryFn: () => apiFetch<FinanceMetadataResponse>('/api/v1/finance/metadata'),
  });

  const invalidateAll = () => {
    void queryClient.invalidateQueries({queryKey: ['finance']});
  };

  const data = cashFlowQuery.data;
  const metadata = metadataQuery.data;

  const movementColumns: DataTableColumn<FinanceCashFlowMovementItem>[] = [
    {
      key: 'movementDate',
      header: 'Data',
      accessor: (row) => row.movementDate,
      render: (row) => (
        <span className="font-mono text-xs font-medium tabular-nums text-slate-700 dark:text-slate-300">
          {formatIsoDateBR(row.movementDate)}
        </span>
      ),
    },
    {
      key: 'movementType',
      header: 'Movimentação',
      accessor: (row) =>
        FINANCE_MOVEMENT_TYPE_LABELS[row.movementType] ?? row.movementType,
      render: (row) => (
        <div className="space-y-0.5">
          <span className="text-xs font-semibold text-slate-900 dark:text-white">
            {FINANCE_MOVEMENT_TYPE_LABELS[row.movementType] ?? row.movementType}
          </span>
          {row.paymentMethod && (
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              {FINANCE_PAYMENT_METHOD_LABELS[row.paymentMethod] ?? row.paymentMethod}
            </p>
          )}
        </div>
      ),
    },
    {
      key: 'account',
      header: 'Conta / Caixa',
      accessor: (row) => row.account?.name ?? '-',
      render: (row) => (
        <div className="text-xs">
          <p className="font-medium text-slate-900 dark:text-white">{row.account?.name ?? '-'}</p>
          {row.counterpartAccountName && (
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Contraparte: {row.counterpartAccountName}
            </p>
          )}
        </div>
      ),
    },
    {
      key: 'description',
      header: 'Descrição',
      accessor: (row) => row.description,
      render: (row) => (
        <div className="max-w-md space-y-0.5">
          <p className="truncate text-xs font-medium text-slate-900 dark:text-white">
            {row.description}
          </p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            {[row.costCenter?.name, row.category?.name].filter(Boolean).join(' · ') ||
              'Movimentação interna'}
          </p>
        </div>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      accessor: (row) => (row.isReversed ? 'Estornada' : 'Confirmada'),
      render: (row) =>
        row.isReversed ? (
          <StatusBadge label="Estornada" tone="danger" />
        ) : (
          <StatusBadge label="Confirmada" tone="success" />
        ),
    },
    {
      key: 'amountCents',
      header: 'Valor',
      align: 'right',
      accessor: (row) => (row.direction === 'IN' ? row.amountCents : -row.amountCents),
      render: (row) => (
        <span
          className={`font-mono text-xs font-bold tabular-nums ${
            row.direction === 'IN'
              ? 'text-emerald-700 dark:text-emerald-400'
              : 'text-rose-700 dark:text-rose-400'
          } ${row.isReversed ? 'line-through opacity-65' : ''}`}
        >
          {row.direction === 'IN' ? '+' : '-'} {formatBRL(row.amountCents)}
        </span>
      ),
    },
  ];

  const kpis = data?.kpis;
  const periodLabel =
    period === 'weekly' ? 'na semana' : period === 'annual' ? 'no ano' : 'no mês';

  return (
    <div className="space-y-4">
      <PageHeader
        kicker="Financeiro · ZiNC Decorações & Festas"
        title="Contas e Fluxo de Caixa"
        subtitle="Acompanhe contas bancárias, gavetas do PDV, carteiras digitais, transferências internas e entradas/saídas confirmadas."
        actions={
          canSettle && (
            <>
              <button
                type="button"
                onClick={() => setPlanModalOpen(true)}
                className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <FolderTree className="h-4 w-4" />
                Plano de contas
              </button>
              <button
                type="button"
                onClick={() => setOpeningModalOpen(true)}
                className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Wallet className="h-4 w-4" />
                Saldos iniciais
              </button>
              <button
                type="button"
                onClick={() => setTransferModalOpen(true)}
                className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <ArrowRightLeft className="h-4 w-4" />
                Transferência
              </button>
              <button
                type="button"
                onClick={() => setExpenseModalOpen(true)}
                className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl bg-violet-600 px-4 text-xs font-semibold text-white hover:bg-violet-700 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <ReceiptText className="h-4 w-4" />
                Despesa avulsa
              </button>
            </>
          )
        }
      />

      {/* Barra de período e filtro de conta */}
      <div className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-4 sm:flex-row sm:items-center sm:justify-between dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center gap-3">
          <div
            role="group"
            aria-label="Período do fluxo"
            className="inline-flex rounded-xl border border-slate-200 bg-slate-100 p-1 dark:border-slate-800 dark:bg-slate-950"
          >
            {(
              [
                ['weekly', 'Semanal'],
                ['monthly', 'Mensal'],
                ['annual', 'Anual'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setPeriod(key)}
                className={`min-h-[36px] rounded-lg px-3.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  period === key
                    ? 'bg-white text-violet-700 shadow-2xs dark:bg-slate-900 dark:text-violet-300'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {data && (
            <span className="font-mono text-xs text-slate-500 dark:text-slate-400">
              {formatIsoDateBR(data.rangeStart)} – {formatIsoDateBR(data.rangeEnd)}
              {data.openingBalanceDate &&
                ` · Implantação: ${formatIsoDateBR(data.openingBalanceDate)}`}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="w-44">
            <DatePicker value={referenceDate} onChange={setReferenceDate} label="Data base" />
          </div>
          <select
            aria-label="Filtrar por conta"
            value={accountIdFilter}
            onChange={(e) => setAccountIdFilter(e.target.value)}
            className="min-h-[44px] rounded-xl border border-slate-300 bg-white px-3 text-xs font-medium text-slate-900 focus:border-violet-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
          >
            <option value="ALL">Todas as contas e caixas</option>
            {(data?.accounts ?? []).map((acc) => (
              <option key={acc.id} value={acc.id}>
                {acc.name}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* KPIs */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label={`Entradas recebidas (${periodLabel})`}
          value={formatBRL(kpis?.receivedInflowsCents ?? 0)}
          hint="Somente baixas confirmadas"
          icon={ArrowDownLeft}
          tone="emerald"
        />
        <StatCard
          label={`Saídas pagas (${periodLabel})`}
          value={formatBRL(kpis?.paidOutflowsCents ?? 0)}
          hint="Despesas avulsas e contas pagas"
          icon={ArrowUpRight}
          tone="rose"
        />
        <StatCard
          label={`Resultado de caixa (${periodLabel})`}
          value={formatBRL(kpis?.netCashResultCents ?? 0)}
          hint="Entradas menos saídas confirmadas"
          icon={Scale}
          tone={(kpis?.netCashResultCents ?? 0) >= 0 ? 'emerald' : 'rose'}
        />
        <StatCard
          label="Saldo consolidado em contas"
          value={formatBRL(kpis?.consolidatedBalanceCents ?? 0)}
          hint={`A receber: ${formatBRL(kpis?.openReceivableCents ?? 0)} · A pagar: ${formatBRL(kpis?.openPayableCents ?? 0)}`}
          icon={Landmark}
          tone="violet"
        />
      </div>

      {/* Gráficos 2D por período */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <div className="min-w-0 lg:col-span-2">
          <StackedColumnChart2D
            title={`Movimentação de caixa (${period === 'weekly' ? 'Semanal' : period === 'annual' ? 'Anual' : 'Mensal'})`}
            subtitle="Entradas confirmadas vs. saídas pagas no período selecionado"
            series={[
              {key: 'entradas', label: 'Entradas', color: '#10B981'},
              {key: 'saidas', label: 'Saídas', color: '#F43F5E'},
            ]}
            data={(data?.series ?? []).map((s) => ({
              label: s.label,
              values: {
                entradas: Number.isFinite(s.inflowsCents) ? s.inflowsCents / 100 : 0,
                saidas: Number.isFinite(s.outflowsCents) ? s.outflowsCents / 100 : 0,
              },
            }))}
            valueFormatter={(val) => formatBRL(Math.round((Number.isFinite(val) ? val : 0) * 100))}
            fileName={`fluxo-${period}-zinc.png`}
          />
        </div>

        <div className="min-w-0">
          {(data?.expensesByCategory?.length ?? 0) > 0 ? (
            <DonutChart2D
              title="Despesas pagas por categoria"
              subtitle={`Distribuição ${periodLabel}`}
              data={(data?.expensesByCategory ?? []).map((item) => ({
                label: item.label,
                value: Number.isFinite(item.valueCents) ? item.valueCents / 100 : 0,
                formattedValue: formatBRL(item.valueCents),
              }))}
              valueFormatter={(val) => formatBRL(Math.round((Number.isFinite(val) ? val : 0) * 100))}
              fileName={`despesas-categoria-${period}-zinc.png`}
            />
          ) : (
            <SectionCard
              title="Despesas pagas por categoria"
              description={`Distribuição ${periodLabel}`}
            >
              <div className="flex h-52 items-center justify-center rounded-xl border border-dashed border-slate-200 p-4 text-center text-xs text-slate-500 dark:border-slate-800 dark:text-slate-400">
                Nenhuma saída confirmada no período selecionado para exibir distribuição.
              </div>
            </SectionCard>
          )}
        </div>
      </div>

      {/* Contas bancárias, gavetas PDV e carteiras */}
      <SectionCard
        title="Contas bancárias, caixas e carteiras"
        description="Saldos atuais da ZiNC Decorações & Festas por conta"
        action={
          canSettle && (
            <button
              type="button"
              onClick={() => {
                setEditingAccount(null);
                setAccountModalOpen(true);
              }}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-violet-600 px-3.5 text-xs font-semibold text-white hover:bg-violet-700 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" />
              Nova conta / caixa
            </button>
          )
        }
      >
        {(data?.accounts?.length ?? 0) === 0 ? (
          <EmptyState
            title="Nenhuma conta ou gaveta cadastrada"
            description="Cadastre suas contas bancárias, gavetas do PDV ou use o assistente de Saldos Iniciais para começar o controle financeiro."
            actionLabel={canSettle ? 'Configurar saldos iniciais' : undefined}
            onAction={canSettle ? () => setOpeningModalOpen(true) : undefined}
          />
        ) : (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
            {(data?.accounts ?? []).map((acc) => (
              <article
                key={acc.id}
                className={`flex flex-col justify-between rounded-xl border p-4 ${
                  acc.active
                    ? 'border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900'
                    : 'border-slate-200 bg-slate-50 opacity-70 dark:border-slate-800 dark:bg-slate-950'
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h3 className="truncate text-sm font-bold text-slate-900 dark:text-white">
                      {acc.name}
                    </h3>
                    <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                      {FINANCE_ACCOUNT_TYPE_LABELS[acc.accountType] ?? acc.accountType}
                      {acc.bankName ? ` · ${acc.bankName}` : ''}
                      {acc.isDefault ? ' · Padrão' : ''}
                    </p>
                  </div>
                  {canSettle && (
                    <button
                      type="button"
                      onClick={() => {
                        setEditingAccount(acc);
                        setAccountModalOpen(true);
                      }}
                      aria-label={`Editar ${acc.name}`}
                      className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800 cursor-pointer"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>

                <div className="mt-4 flex items-end justify-between border-t border-slate-100 pt-3 dark:border-slate-800">
                  <div>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">Saldo atual</p>
                    <p
                      className={`font-mono text-lg font-bold tabular-nums ${
                        acc.balanceCents >= 0
                          ? 'text-slate-900 dark:text-white'
                          : 'text-rose-600 dark:text-rose-400'
                      }`}
                    >
                      {formatBRL(acc.balanceCents)}
                    </p>
                  </div>
                  {acc.pixKey && (
                    <span className="max-w-[150px] truncate font-mono text-[11px] text-slate-500 dark:text-slate-400">
                      Pix: {acc.pixKey}
                    </span>
                  )}
                </div>
              </article>
            ))}
          </div>
        )}
      </SectionCard>

      {/* Extrato de movimentações de caixa */}
      <SectionCard
        title="Extrato de movimentações de caixa"
        description="Histórico auditável de recebimentos, pagamentos, saldos iniciais, transferências e estornos"
      >
        <DataTable
          data={data?.movements ?? []}
          columns={movementColumns}
          rowKey={(row) => row.id}
          loading={cashFlowQuery.isLoading}
          searchPlaceholder="Buscar por descrição, conta, categoria..."
          exportFileName="zinc-extrato-caixa.csv"
          emptyTitle="Sem movimentações de caixa"
          emptyDescription="As movimentações aparecem aqui assim que você cadastrar saldos iniciais, transferências ou dar baixa em contas."
        />
      </SectionCard>

      {/* Modais */}
      {accountModalOpen && (
        <FinanceAccountsDrawerModal
          open={accountModalOpen}
          account={editingAccount}
          onClose={() => {
            setAccountModalOpen(false);
            setEditingAccount(null);
          }}
          onSaved={invalidateAll}
        />
      )}

      {transferModalOpen && (
        <FinanceTransferModal
          open={transferModalOpen}
          accounts={data?.accounts ?? metadata?.accounts ?? []}
          onClose={() => setTransferModalOpen(false)}
          onTransferred={invalidateAll}
        />
      )}

      {openingModalOpen && metadata && (
        <OpeningBalancesModal
          open={openingModalOpen}
          metadata={metadata}
          onClose={() => setOpeningModalOpen(false)}
          onApplied={invalidateAll}
        />
      )}

      {expenseModalOpen && metadata && (
        <FinanceEntryFormModal
          open={expenseModalOpen}
          mode="DESPESA_AVULSA"
          metadata={metadata}
          onClose={() => setExpenseModalOpen(false)}
          onSaved={invalidateAll}
        />
      )}

      {planModalOpen && (
        <FinancePlanOfAccountsModal
          open={planModalOpen}
          costCenters={metadata?.costCenters ?? data?.costCenters ?? []}
          categories={metadata?.categories ?? data?.categories ?? []}
          canEdit={canSettle}
          onClose={() => setPlanModalOpen(false)}
          onUpdated={invalidateAll}
        />
      )}
    </div>
  );
}
