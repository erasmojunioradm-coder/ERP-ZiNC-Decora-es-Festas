import {useQuery, useQueryClient} from '@tanstack/react-query';
import {
  FINANCE_ENTRY_KIND_LABELS,
  FINANCE_INSTALLMENT_STATUS_META,
  FINANCE_ORIGIN_LABELS,
  FINANCE_PAYMENT_METHOD_LABELS,
  formatBRL,
  formatIsoDateBR,
  type FinancePaymentMethod,
} from '@zinc/shared';
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowUpRight,
  Download,
  Paperclip,
  Plus,
  ReceiptText,
  Scale,
} from 'lucide-react';
import {useMemo, useState} from 'react';
import {
  FinanceEntryFormModal,
  type FinanceEntryFormMode,
} from '../../components/finance/FinanceEntryFormModal.js';
import {InstallmentDetailAndSettleModal} from '../../components/finance/InstallmentDetailAndSettleModal.js';
import {OpeningBalancesModal} from '../../components/finance/OpeningBalancesModal.js';
import type {
  FinanceInstallmentItem,
  FinanceMetadataResponse,
} from '../../components/finance/finance-types.js';
import {
  DataTable,
  PageHeader,
  SectionCard,
  StatCard,
  StatusBadge,
  useToast,
  type DataTableColumn,
} from '../../components/ui/index.js';
import {useAuth} from '../../context/AuthContext.js';
import {apiFetch, fetchAuthenticatedFile} from '../../lib/api.js';

type ViewTabKey = 'ALL' | 'RECEIVABLE' | 'PAYABLE' | 'OVERDUE' | 'DESPESA_AVULSA' | 'PAID';

export function ContasReceberPagarPage() {
  const {user} = useAuth();
  const {showToast} = useToast();
  const queryClient = useQueryClient();
  const canSettle = Boolean(user?.isOwner || user?.permissions.includes('finance:settle'));

  const [viewTab, setViewTab] = useState<ViewTabKey>('ALL');
  const [costCenterFilter, setCostCenterFilter] = useState('ALL');
  const [paymentMethodFilter, setPaymentMethodFilter] = useState('ALL');

  const [entryModalMode, setEntryModalMode] = useState<FinanceEntryFormMode | null>(null);
  const [openingModalOpen, setOpeningModalOpen] = useState(false);
  const [selectedInstallment, setSelectedInstallment] = useState<FinanceInstallmentItem | null>(null);

  const metadataQuery = useQuery({
    queryKey: ['finance', 'metadata'],
    queryFn: () => apiFetch<FinanceMetadataResponse>('/api/v1/finance/metadata'),
  });

  const installmentsQuery = useQuery({
    queryKey: ['finance', 'installments', costCenterFilter, paymentMethodFilter],
    queryFn: () =>
      apiFetch<{installments: FinanceInstallmentItem[]; referenceDate: string}>(
        `/api/v1/finance/installments?costCenterId=${encodeURIComponent(costCenterFilter)}&paymentMethod=${encodeURIComponent(paymentMethodFilter)}`,
      ),
  });

  const invalidateAll = () => {
    void queryClient.invalidateQueries({queryKey: ['finance']});
  };

  const allInstallments = installmentsQuery.data?.installments ?? [];

  const summary = useMemo(() => {
    let receivableOpenCents = 0;
    let payableOpenCents = 0;
    let overdueCount = 0;
    let overdueCents = 0;

    for (const item of allInstallments) {
      if (item.status === 'CANCELLED' || item.status === 'PAID') continue;
      if (item.kind === 'RECEIVABLE') receivableOpenCents += item.remainingCents;
      else payableOpenCents += item.remainingCents;

      if (item.status === 'OVERDUE') {
        overdueCount += 1;
        overdueCents += item.remainingCents;
      }
    }

    return {
      receivableOpenCents,
      payableOpenCents,
      overdueCount,
      overdueCents,
      netExpectedCents: receivableOpenCents - payableOpenCents,
    };
  }, [allInstallments]);

  const filteredRows = useMemo(() => {
    return allInstallments.filter((item) => {
      if (viewTab === 'RECEIVABLE') return item.kind === 'RECEIVABLE' && item.status !== 'PAID';
      if (viewTab === 'PAYABLE') return item.kind === 'PAYABLE' && item.status !== 'PAID';
      if (viewTab === 'OVERDUE') return item.status === 'OVERDUE';
      if (viewTab === 'DESPESA_AVULSA') return item.origin === 'DESPESA_AVULSA';
      if (viewTab === 'PAID') return item.status === 'PAID';
      return true;
    });
  }, [allInstallments, viewTab]);

  const handleExportBackendCsv = async () => {
    try {
      const {blob, filename} = await fetchAuthenticatedFile('/api/v1/finance/installments/export');
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = filename ?? 'zinc-financeiro-parcelas.csv';
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      setTimeout(() => URL.revokeObjectURL(url), 1500);
    } catch (err) {
      showToast({
        title: 'Falha ao exportar CSV',
        description: err instanceof Error ? err.message : 'Erro desconhecido.',
        tone: 'error',
      });
    }
  };

  const columns: DataTableColumn<FinanceInstallmentItem>[] = [
    {
      key: 'code',
      header: 'Título',
      accessor: (row) => `${row.code} ${row.installmentNumber}/${row.totalInstallments}`,
      render: (row) => (
        <div>
          <span className="font-mono text-xs font-bold text-slate-900 dark:text-white">
            {row.code}
          </span>
          <p className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
            Parcela {row.installmentNumber}/{row.totalInstallments}
          </p>
        </div>
      ),
    },
    {
      key: 'dueDate',
      header: 'Vencimento',
      accessor: (row) => row.dueDate,
      render: (row) => (
        <div>
          <span className="font-mono text-xs font-semibold tabular-nums text-slate-900 dark:text-white">
            {formatIsoDateBR(row.dueDate)}
          </span>
          {(row.lateCharges?.overdueDays ?? 0) > 0 && (
            <p className="text-[11px] font-semibold text-rose-600 dark:text-rose-400">
              {row.lateCharges?.overdueDays ?? 0} dia(s) atraso
            </p>
          )}
        </div>
      ),
    },
    {
      key: 'description',
      header: 'Descrição e Origem',
      accessor: (row) => `${row.description} ${FINANCE_ORIGIN_LABELS[row.origin] ?? row.origin}`,
      render: (row) => (
        <div className="max-w-xs space-y-0.5">
          <p className="truncate text-xs font-semibold text-slate-900 dark:text-white">
            {row.description}
          </p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            {FINANCE_ENTRY_KIND_LABELS[row.kind] ?? row.kind} · {FINANCE_ORIGIN_LABELS[row.origin] ?? row.origin}
            {row.customer?.name ? ` · ${row.customer.name}` : ''}
            {row.supplier?.name ? ` · ${row.supplier.name}` : ''}
          </p>
        </div>
      ),
    },
    {
      key: 'classification',
      header: 'Centro / Categoria',
      accessor: (row) =>
        `${row.costCenter?.name ?? ''} ${row.category?.name ?? ''} ${FINANCE_PAYMENT_METHOD_LABELS[row.paymentMethod] ?? row.paymentMethod}`,
      render: (row) => (
        <div className="text-xs">
          <p className="font-medium text-slate-800 dark:text-slate-200">
            {row.costCenter?.name ?? 'Geral da Loja'}
          </p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            {row.category ? `${row.category.code} ${row.category.name}` : 'Sem categoria'} ·{' '}
            {FINANCE_PAYMENT_METHOD_LABELS[row.paymentMethod] ?? row.paymentMethod}
          </p>
        </div>
      ),
    },
    {
      key: 'remainingCents',
      header: 'Valor em aberto',
      align: 'right',
      accessor: (row) => row.remainingCents,
      render: (row) => (
        <div className="text-right">
          <span
            className={`font-mono text-xs font-bold tabular-nums ${
              row.kind === 'RECEIVABLE'
                ? 'text-emerald-700 dark:text-emerald-400'
                : 'text-rose-700 dark:text-rose-400'
            }`}
          >
            {formatBRL(row.status === 'PAID' ? row.amountCents : row.remainingCents)}
          </span>
          {row.status !== 'PAID' &&
            ((row.lateCharges?.lateFeeCents ?? 0) > 0 || (row.lateCharges?.interestCents ?? 0) > 0) && (
              <p className="font-mono text-[11px] text-rose-600 dark:text-rose-400">
                c/ encargos: {formatBRL(row.lateCharges?.totalDueCents ?? row.remainingCents)}
              </p>
            )}
          {row.status === 'PARTIAL' && (
            <p className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
              Pago: {formatBRL(row.paidCents)}
            </p>
          )}
        </div>
      ),
    },
    {
      key: 'status',
      header: 'Situação',
      accessor: (row) => FINANCE_INSTALLMENT_STATUS_META[row.status]?.label ?? row.status,
      render: (row) => {
        const meta = FINANCE_INSTALLMENT_STATUS_META[row.status] ?? {
          label: row.status,
          tone: 'neutral' as const,
        };
        return <StatusBadge label={meta.label} tone={meta.tone} />;
      },
    },
    {
      key: 'actions',
      header: 'Ações',
      sortable: false,
      align: 'right',
      render: (row) => (
        <div className="flex items-center justify-end gap-2">
          {row.attachmentCount > 0 && (
            <span
              title={`${row.attachmentCount} comprovante(s) anexado(s)`}
              className="inline-flex items-center gap-1 font-mono text-[11px] font-semibold text-slate-500 dark:text-slate-400"
            >
              <Paperclip className="h-3.5 w-3.5" />
              {row.attachmentCount}
            </span>
          )}
          <button
            type="button"
            onClick={() => setSelectedInstallment(row)}
            className="min-h-[34px] rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-violet-700 hover:bg-violet-50 dark:border-slate-700 dark:bg-slate-800 dark:text-violet-300 dark:hover:bg-slate-700 whitespace-nowrap shrink-0 cursor-pointer"
          >
            {row.status === 'PAID' || row.status === 'CANCELLED' ? 'Ver / Anexos' : 'Baixar / Ver'}
          </button>
        </div>
      ),
    },
  ];

  const metadata = metadataQuery.data;

  return (
    <div className="space-y-4">
      <PageHeader
        kicker="Financeiro · ZiNC Decorações & Festas"
        title="Contas a Receber e Pagar"
        subtitle="Gerencie parcelamentos, baixas parciais ou totais, multa e juros automáticos, despesas avulsas, estornos e comprovantes."
        actions={
          <>
            <button
              type="button"
              onClick={() => void handleExportBackendCsv()}
              className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Download className="h-4 w-4" />
              Exportar CSV
            </button>
            {canSettle && (
              <>
                <button
                  type="button"
                  onClick={() => setOpeningModalOpen(true)}
                  className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Saldos iniciais / importar
                </button>
                <button
                  type="button"
                  onClick={() => setEntryModalMode('DESPESA_AVULSA')}
                  className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3.5 text-xs font-semibold text-rose-800 hover:bg-rose-100 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-300 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <ReceiptText className="h-4 w-4" />
                  Despesa avulsa
                </button>
                <button
                  type="button"
                  onClick={() => setEntryModalMode('RECEIVABLE')}
                  className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl bg-violet-600 px-4 text-xs font-semibold text-white hover:bg-violet-700 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Plus className="h-4 w-4" />
                  Novo lançamento
                </button>
              </>
            )}
          </>
        }
      />

      {/* KPIs de títulos */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label="A receber em aberto"
          value={formatBRL(summary.receivableOpenCents)}
          hint="Clientes, vendas e implantações"
          icon={ArrowDownLeft}
          tone="emerald"
        />
        <StatCard
          label="A pagar em aberto"
          value={formatBRL(summary.payableOpenCents)}
          hint="Fornecedores e despesas avulsas"
          icon={ArrowUpRight}
          tone="rose"
        />
        <StatCard
          label="Parcelas vencidas"
          value={formatBRL(summary.overdueCents)}
          hint={`${summary.overdueCount} parcela(s) vencida(s)`}
          icon={AlertTriangle}
          tone={summary.overdueCount > 0 ? 'amber' : 'neutral'}
        />
        <StatCard
          label="Saldo líquido previsto"
          value={formatBRL(summary.netExpectedCents)}
          hint="A receber menos a pagar em aberto"
          icon={Scale}
          tone={summary.netExpectedCents >= 0 ? 'violet' : 'rose'}
        />
      </div>

      {/* Filtros e abas de visão */}
      <div className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-4 lg:flex-row lg:items-center lg:justify-between dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-100 p-1 dark:border-slate-800 dark:bg-slate-950">
          {(
            [
              ['ALL', 'Todas'],
              ['RECEIVABLE', 'A Receber'],
              ['PAYABLE', 'A Pagar'],
              ['OVERDUE', 'Vencidas'],
              ['DESPESA_AVULSA', 'Despesas Avulsas'],
              ['PAID', 'Quitadas'],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setViewTab(key)}
              className={`min-h-[36px] rounded-lg px-3 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                viewTab === key
                  ? 'bg-white text-violet-700 shadow-2xs dark:bg-slate-900 dark:text-violet-300'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <select
            aria-label="Filtrar por centro de custo"
            value={costCenterFilter}
            onChange={(e) => setCostCenterFilter(e.target.value)}
            className="min-h-[42px] rounded-xl border border-slate-300 bg-white px-3 text-xs font-medium text-slate-900 focus:border-violet-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
          >
            <option value="ALL">Todos os centros de custo</option>
            {(metadata?.costCenters ?? []).map((cc) => (
              <option key={cc.id} value={cc.id}>
                {cc.name}
              </option>
            ))}
          </select>

          <select
            aria-label="Filtrar por forma de pagamento"
            value={paymentMethodFilter}
            onChange={(e) => setPaymentMethodFilter(e.target.value)}
            className="min-h-[42px] rounded-xl border border-slate-300 bg-white px-3 text-xs font-medium text-slate-900 focus:border-violet-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
          >
            <option value="ALL">Todas as formas</option>
            {(Object.keys(FINANCE_PAYMENT_METHOD_LABELS) as FinancePaymentMethod[]).map((pm) => (
              <option key={pm} value={pm}>
                {FINANCE_PAYMENT_METHOD_LABELS[pm]}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Tabela principal de parcelas */}
      <SectionCard
        title="Agenda de títulos e parcelas"
        description="Clique em Baixar / Ver para registrar recebimento parcial ou total, estornar ou anexar comprovante"
      >
        <DataTable
          data={filteredRows}
          columns={columns}
          rowKey={(row) => row.id}
          loading={installmentsQuery.isLoading}
          searchPlaceholder="Buscar por código, descrição, cliente, fornecedor..."
          exportFileName="zinc-contas-parcelas.csv"
          emptyTitle="Nenhum título encontrado nesta visão"
          emptyDescription="Lance uma conta a receber, conta a pagar, despesa avulsa ou importe saldos iniciais."
          emptyActionLabel={canSettle ? 'Novo lançamento financeiro' : undefined}
          onEmptyAction={canSettle ? () => setEntryModalMode('RECEIVABLE') : undefined}
        />
      </SectionCard>

      {/* Modais */}
      {entryModalMode && metadata && (
        <FinanceEntryFormModal
          open={Boolean(entryModalMode)}
          mode={entryModalMode}
          metadata={metadata}
          onClose={() => setEntryModalMode(null)}
          onSaved={invalidateAll}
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

      <InstallmentDetailAndSettleModal
        open={Boolean(selectedInstallment)}
        installment={selectedInstallment}
        accounts={metadata?.accounts ?? []}
        canSettle={canSettle}
        onClose={() => setSelectedInstallment(null)}
        onChanged={invalidateAll}
      />
    </div>
  );
}
