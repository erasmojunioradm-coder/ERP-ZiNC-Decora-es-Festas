import {useQuery} from '@tanstack/react-query';
import {
  formatBRL,
  QUOTE_KIND_LABELS,
  QUOTE_STATUS_META,
  RENTAL_STATUS_META,
} from '@zinc/shared';
import {
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  Download,
  FileText,
  MessageCircle,
  Plus,
  Search,
  Sparkles,
} from 'lucide-react';
import {useMemo, useState} from 'react';
import {QuoteDetailAndConvertModal} from '../../components/rentals/QuoteDetailAndConvertModal.js';
import {QuoteFormModal} from '../../components/rentals/QuoteFormModal.js';
import {RentalFormModal} from '../../components/rentals/RentalFormModal.js';
import {RentalOperationModal} from '../../components/rentals/RentalOperationModal.js';
import {
  downloadQuotePdf,
  type RentalOrderRecord,
  type RentalQuoteRecord,
} from '../../components/rentals/rental-types.js';
import {
  EmptyState,
  PageHeader,
  SectionCard,
  StatCard,
  StatusBadge,
  useToast,
} from '../../components/ui/index.js';
import {useAuth} from '../../context/AuthContext.js';
import {apiFetch} from '../../lib/api.js';

interface CommercialCentralResponse {
  kpis: {
    openQuotesCount: number;
    approvedQuotesCount: number;
    reservedRentalsCount: number;
    inRentalCount: number;
    overdueReturnsCount: number;
    openQuotesTotalCents: number;
    activeRentalsTotalCents: number;
  };
  quotes: RentalQuoteRecord[];
  rentals: RentalOrderRecord[];
  customOrders: unknown[];
}

type CentralFilter = 'ALL' | 'QUOTES' | 'RENTALS' | 'OVERDUE' | 'ORDERS_SOON';

export function CentralComercialPage() {
  const {showToast} = useToast();
  const {user, hasPermission} = useAuth();

  const canCreateQuote =
    Boolean(user?.isOwner) || hasPermission('quotes:create') || hasPermission('pos:operate');
  const canCreateRental =
    Boolean(user?.isOwner) || hasPermission('rentals:edit') || hasPermission('pos:operate');

  const [filter, setFilter] = useState<CentralFilter>('ALL');
  const [search, setSearch] = useState('');

  const [newQuoteOpen, setNewQuoteOpen] = useState(false);
  const [newRentalOpen, setNewRentalOpen] = useState(false);
  const [selectedQuoteId, setSelectedQuoteId] = useState<string | null>(null);
  const [selectedRentalId, setSelectedRentalId] = useState<string | null>(null);

  const centralQuery = useQuery({
    queryKey: ['commercial-central', search],
    queryFn: () =>
      apiFetch<CommercialCentralResponse>(
        `/api/v1/commercial/central?search=${encodeURIComponent(search.trim())}`,
      ),
  });

  const data = centralQuery.data;

  const unifiedRows = useMemo(() => {
    if (!data) return [];
    const quotesList = data.quotes.map((q) => ({
      rowKey: `quote-${q.id}`,
      channel: 'QUOTE' as const,
      id: q.id,
      code: q.code,
      customerName: q.customerName,
      subtitle: `${QUOTE_KIND_LABELS[q.kind]}${q.eventTheme ? ` · ${q.eventTheme}` : ''}`,
      dateWindow: `${q.pickupDate} → ${q.returnDate}`,
      statusLabel: QUOTE_STATUS_META[q.effectiveStatus]?.label ?? q.effectiveStatus,
      statusTone: QUOTE_STATUS_META[q.effectiveStatus]?.tone ?? ('neutral' as const),
      totalCents: q.totalCents,
      isOverdue: false,
      quote: q,
      rental: null as RentalOrderRecord | null,
    }));

    const rentalsList = data.rentals.map((r) => ({
      rowKey: `rental-${r.id}`,
      channel: 'RENTAL' as const,
      id: r.id,
      code: r.code,
      customerName: r.customerName,
      subtitle: `Locação${r.eventTheme ? ` · ${r.eventTheme}` : ''}`,
      dateWindow: `${r.pickupDate} → ${r.returnDate}`,
      statusLabel: r.isOverdue
        ? `${RENTAL_STATUS_META[r.status]?.label ?? r.status} · ATRASADA`
        : RENTAL_STATUS_META[r.status]?.label ?? r.status,
      statusTone: r.isOverdue
        ? ('danger' as const)
        : RENTAL_STATUS_META[r.status]?.tone ?? ('neutral' as const),
      totalCents: r.totalCents,
      isOverdue: r.isOverdue,
      quote: null as RentalQuoteRecord | null,
      rental: r,
    }));

    if (filter === 'QUOTES') return quotesList;
    if (filter === 'RENTALS') return rentalsList;
    if (filter === 'OVERDUE') return rentalsList.filter((r) => r.isOverdue);
    if (filter === 'ORDERS_SOON') return [];
    return [...quotesList, ...rentalsList];
  }, [data, filter]);

  const handleDownloadPdf = async (quoteId: string, code: string) => {
    try {
      await downloadQuotePdf(quoteId, code);
      showToast({title: `PDF ${code} gerado offline`, tone: 'success'});
    } catch (err) {
      showToast({
        title: 'Falha ao gerar PDF',
        description: err instanceof Error ? err.message : 'Erro desconhecido',
        tone: 'error',
      });
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        kicker="Central Comercial Integrada"
        title="Orçamentos, Reservas e Locações"
        subtitle="Acompanhe em uma só lista tudo o que está em negociação, reservado, em locação ou com devolução atrasada — com conversão e cobrança em 1 clique."
        actions={
          <div className="flex flex-wrap gap-2">
            {canCreateQuote && (
              <button
                type="button"
                onClick={() => setNewQuoteOpen(true)}
                className="inline-flex min-h-[42px] items-center gap-2 rounded-xl border border-violet-300 bg-violet-50 px-4 text-xs font-semibold text-violet-700 hover:bg-violet-100 dark:border-violet-800 dark:bg-violet-950/40 dark:text-violet-300 cursor-pointer"
              >
                <FileText className="h-4 w-4" />
                Novo Orçamento
              </button>
            )}
            {canCreateRental && (
              <button
                type="button"
                onClick={() => setNewRentalOpen(true)}
                className="inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-violet-600 px-4 text-sm font-semibold text-white hover:bg-violet-700 cursor-pointer"
              >
                <Plus className="h-4 w-4" />
                Nova Reserva / Locação
              </button>
            )}
          </div>
        }
      />

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label="Orçamentos em Aberto"
          value={String(data?.kpis.openQuotesCount ?? 0)}
          hint={`${formatBRL(data?.kpis.openQuotesTotalCents ?? 0)} em propostas`}
          icon={FileText}
          tone="violet"
          onClick={() => setFilter('QUOTES')}
        />
        <StatCard
          label="Aprovados p/ Converter"
          value={String(data?.kpis.approvedQuotesCount ?? 0)}
          hint="Prontos para virar locação"
          icon={CheckCircle2}
          tone="emerald"
          onClick={() => setFilter('QUOTES')}
        />
        <StatCard
          label="Locações & Reservas Ativas"
          value={String((data?.kpis.reservedRentalsCount ?? 0) + (data?.kpis.inRentalCount ?? 0))}
          hint={`${data?.kpis.reservedRentalsCount ?? 0} reservadas · ${data?.kpis.inRentalCount ?? 0} em uso`}
          icon={CalendarClock}
          tone="amber"
          onClick={() => setFilter('RENTALS')}
        />
        <StatCard
          label="Devoluções Atrasadas"
          value={String(data?.kpis.overdueReturnsCount ?? 0)}
          hint="Atenção imediata no acervo"
          icon={AlertTriangle}
          tone={(data?.kpis.overdueReturnsCount ?? 0) > 0 ? 'rose' : 'emerald'}
          onClick={() => setFilter('OVERDUE')}
        />
      </div>

      <SectionCard
        title="Painel Unificado Comercial"
        description="Filtre por canal ou pesquise por cliente, código ou tema do evento."
        action={
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex flex-wrap gap-1 rounded-xl border border-slate-200 bg-slate-100/80 p-1 dark:border-slate-800 dark:bg-slate-950">
              {[
                {id: 'ALL', label: 'Todos'},
                {id: 'QUOTES', label: 'Orçamentos'},
                {id: 'RENTALS', label: 'Reservas & Locações'},
                {id: 'OVERDUE', label: 'Atrasadas'},
                {id: 'ORDERS_SOON', label: 'Encomendas (Etapa 12)'},
              ].map((btn) => (
                <button
                  key={btn.id}
                  type="button"
                  onClick={() => setFilter(btn.id as CentralFilter)}
                  className={`rounded-lg px-3 py-1.5 text-xs font-semibold cursor-pointer ${
                    filter === btn.id
                      ? 'bg-white text-violet-700 shadow-xs dark:bg-slate-900 dark:text-violet-300'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-400'
                  }`}
                >
                  {btn.label}
                </button>
              ))}
            </div>

            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Buscar código, cliente ou tema..."
                className="min-h-[38px] rounded-xl border border-slate-200 bg-white pl-9 pr-3 text-xs dark:border-slate-700 dark:bg-slate-950"
              />
            </div>
          </div>
        }
      >
        {filter === 'ORDERS_SOON' ? (
          <EmptyState
            title="Encomendas personalizadas integradas na Etapa 12"
            description="Quando as encomendas sob medida de arcos de balões e painéis entrarem em operação na Etapa 12, elas aparecerão automaticamente aqui junto aos orçamentos e locações."
          />
        ) : unifiedRows.length === 0 ? (
          <EmptyState
            title="Nenhum registro comercial encontrado"
            description="Crie um novo orçamento ou reserva para começar a acompanhar propostas e locações pela Central Comercial."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500 dark:border-slate-800">
                  <th className="py-2.5 pr-3 font-semibold">Canal / Código</th>
                  <th className="py-2.5 px-3 font-semibold">Cliente & Evento</th>
                  <th className="py-2.5 px-3 font-semibold">Período</th>
                  <th className="py-2.5 px-3 font-semibold">Situação</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Total</th>
                  <th className="py-2.5 pl-3 font-semibold text-right">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {unifiedRows.map((row) => (
                  <tr key={row.rowKey} className="hover:bg-slate-50/70 dark:hover:bg-slate-900/50">
                    <td className="py-3 pr-3">
                      <span
                        className={`inline-block rounded-md px-1.5 py-0.5 text-[10px] font-bold ${
                          row.channel === 'QUOTE'
                            ? 'bg-pink-100 text-pink-700 dark:bg-pink-950 dark:text-pink-300'
                            : 'bg-violet-100 text-violet-700 dark:bg-violet-950 dark:text-violet-300'
                        }`}
                      >
                        {row.channel === 'QUOTE' ? 'ORÇAMENTO' : 'LOCAÇÃO'}
                      </span>
                      <p className="mt-0.5 font-mono font-bold text-slate-900 dark:text-white">
                        {row.code}
                      </p>
                    </td>
                    <td className="py-3 px-3">
                      <p className="font-semibold text-slate-900 dark:text-white">
                        {row.customerName}
                      </p>
                      <p className="text-[11px] text-slate-500">{row.subtitle}</p>
                    </td>
                    <td className="py-3 px-3 font-mono text-[11px] text-slate-600 dark:text-slate-300">
                      {row.dateWindow}
                    </td>
                    <td className="py-3 px-3">
                      <StatusBadge tone={row.statusTone} label={row.statusLabel} />
                    </td>
                    <td className="py-3 px-3 text-right font-mono font-bold tabular-nums">
                      {formatBRL(row.totalCents)}
                    </td>
                    <td className="py-3 pl-3">
                      <div className="flex flex-wrap items-center justify-end gap-1.5">
                        {row.quote ? (
                          <>
                            <button
                              type="button"
                              onClick={() => handleDownloadPdf(row.quote!.id, row.quote!.code)}
                              title="Baixar PDF"
                              className="rounded-lg border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 cursor-pointer"
                            >
                              <Download className="h-3.5 w-3.5" />
                            </button>
                            <a
                              href={row.quote.whatsappUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              title="Enviar por WhatsApp"
                              className="rounded-lg border border-emerald-200 p-1.5 text-emerald-700 hover:bg-emerald-50 dark:border-emerald-900 dark:text-emerald-300"
                            >
                              <MessageCircle className="h-3.5 w-3.5" />
                            </a>
                            <button
                              type="button"
                              onClick={() => setSelectedQuoteId(row.quote!.id)}
                              className="rounded-lg bg-violet-600 px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-violet-700 cursor-pointer"
                            >
                              {row.quote.effectiveStatus === 'CONVERTED'
                                ? 'Ver'
                                : 'Abrir / Converter'}
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setSelectedRentalId(row.id)}
                            className="inline-flex items-center gap-1 rounded-lg bg-violet-600 px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-violet-700 cursor-pointer"
                          >
                            <Sparkles className="h-3.5 w-3.5" />
                            Gerenciar
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </SectionCard>

      <QuoteFormModal
        open={newQuoteOpen}
        onClose={() => setNewQuoteOpen(false)}
        onSaved={(q) => setSelectedQuoteId(q.id)}
      />

      <QuoteDetailAndConvertModal
        quoteId={selectedQuoteId}
        onClose={() => setSelectedQuoteId(null)}
        onConverted={(rentalId) => {
          setSelectedQuoteId(null);
          setSelectedRentalId(rentalId);
        }}
      />

      <RentalFormModal
        open={newRentalOpen}
        onClose={() => setNewRentalOpen(false)}
        onCreated={(id) => setSelectedRentalId(id)}
      />

      <RentalOperationModal
        rentalId={selectedRentalId}
        onClose={() => setSelectedRentalId(null)}
      />
    </div>
  );
}
