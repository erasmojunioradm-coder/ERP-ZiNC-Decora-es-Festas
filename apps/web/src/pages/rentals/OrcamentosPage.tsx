import {useQuery} from '@tanstack/react-query';
import {
  formatBRL,
  QUOTE_KIND_LABELS,
  QUOTE_STATUS_META,
  type QuoteStatus,
} from '@zinc/shared';
import {
  ArrowRightCircle,
  Download,
  Edit3,
  FileText,
  MessageCircle,
  Plus,
  Search,
} from 'lucide-react';
import {useMemo, useState} from 'react';
import {QuoteDetailAndConvertModal} from '../../components/rentals/QuoteDetailAndConvertModal.js';
import {QuoteFormModal} from '../../components/rentals/QuoteFormModal.js';
import {RentalOperationModal} from '../../components/rentals/RentalOperationModal.js';
import {downloadQuotePdf, type RentalQuoteRecord} from '../../components/rentals/rental-types.js';
import {EmptyState, PageHeader, SectionCard, StatCard, StatusBadge} from '../../components/ui/index.js';
import {useAuth} from '../../context/AuthContext.js';
import {apiFetch} from '../../lib/api.js';

export function OrcamentosPage() {
  const {user, hasPermission} = useAuth();
  const canCreate =
    Boolean(user?.isOwner) ||
    hasPermission('quotes:create') ||
    hasPermission('quotes:approve') ||
    hasPermission('pos:operate');

  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [search, setSearch] = useState('');
  const [formOpen, setFormOpen] = useState(false);
  const [editingQuote, setEditingQuote] = useState<RentalQuoteRecord | null>(null);
  const [detailQuoteId, setDetailQuoteId] = useState<string | null>(null);
  const [openedRentalId, setOpenedRentalId] = useState<string | null>(null);

  const quotesQuery = useQuery({
    queryKey: ['quotes-list', statusFilter, search],
    queryFn: () =>
      apiFetch<{quotes: RentalQuoteRecord[]}>(
        `/api/v1/quotes?status=${encodeURIComponent(statusFilter)}&search=${encodeURIComponent(search.trim())}`,
      ),
  });

  const quotes = quotesQuery.data?.quotes ?? [];

  const stats = useMemo(() => {
    const open = quotes.filter((q) => ['DRAFT', 'SENT', 'APPROVED'].includes(q.effectiveStatus));
    const converted = quotes.filter((q) => q.effectiveStatus === 'CONVERTED');
    const holds = quotes.filter((q) => q.holdActive);
    return {
      total: quotes.length,
      openCount: open.length,
      openValueCents: open.reduce((acc, q) => acc + (q.totalCents ?? 0), 0),
      convertedCount: converted.length,
      holdsCount: holds.length,
    };
  }, [quotes]);

  return (
    <div className="min-w-0 space-y-4">
      <PageHeader
        kicker="Comercial & Atendimento"
        title="Orçamentos de Locação e Venda"
        subtitle="Monte propostas rápidas com fotos do acervo, PDF offline e envio por WhatsApp — sem travar o estoque até a confirmação."
        actions={
          canCreate && (
            <button
              type="button"
              onClick={() => {
                setEditingQuote(null);
                setFormOpen(true);
              }}
              className="inline-flex min-h-[40px] items-center gap-2 rounded-xl bg-violet-600 px-4 text-sm font-semibold text-white hover:bg-violet-700 cursor-pointer"
            >
              <Plus className="h-4 w-4" />
              Novo Orçamento
            </button>
          )
        }
      />

      <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label="Em Aberto"
          value={String(stats.openCount)}
          hint={`Potencial: ${formatBRL(stats.openValueCents)}`}
          icon={FileText}
          tone="violet"
        />
        <StatCard
          label="Convertidos em Reserva"
          value={String(stats.convertedCount)}
          hint="Propostas fechadas"
          icon={ArrowRightCircle}
          tone="emerald"
        />
        <StatCard
          label="Com Reserva Provisória"
          value={String(stats.holdsCount)}
          hint="Hold temporário ativo"
          icon={FileText}
          tone="amber"
        />
        <StatCard
          label="Total Listado"
          value={String(stats.total)}
          hint="Todos os status filtrados"
          icon={FileText}
          tone="neutral"
        />
      </div>

      <SectionCard
        title="Propostas e Orçamentos"
        description="Clique em qualquer orçamento para verificar disponibilidade atualizada, baixar PDF ou converter em locação."
        action={
          <div className="flex flex-wrap items-center gap-2">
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
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="min-h-[38px] rounded-xl border border-slate-200 bg-white px-3 text-xs dark:border-slate-700 dark:bg-slate-950"
            >
              <option value="ALL">Todos os status</option>
              <option value="DRAFT">Rascunho</option>
              <option value="SENT">Enviado</option>
              <option value="APPROVED">Aprovado</option>
              <option value="CONVERTED">Convertido</option>
              <option value="LOST">Perdido</option>
              <option value="EXPIRED">Vencido</option>
            </select>
          </div>
        }
      >
        {quotes.length === 0 ? (
          <EmptyState
            title="Nenhum orçamento encontrado"
            description="Crie um novo orçamento de locação, kit Pegue e Monte ou venda para enviar pelo WhatsApp ou baixar em PDF."
            actionLabel={canCreate ? 'Criar Primeiro Orçamento' : undefined}
            onAction={
              canCreate
                ? () => {
                    setEditingQuote(null);
                    setFormOpen(true);
                  }
                : undefined
            }
          />
        ) : (
          <div className="max-h-[60vh] overflow-auto">
            <table className="w-full min-w-[760px] text-left text-xs">
              <thead className="sticky top-0 z-10 bg-slate-50/95 backdrop-blur-xs dark:bg-slate-950/95">
                <tr className="border-b border-slate-200 text-slate-500 dark:border-slate-800 dark:text-slate-400">
                  <th className="py-2.5 pr-3 font-semibold">Código</th>
                  <th className="py-2.5 px-3 font-semibold">Cliente / Tema</th>
                  <th className="py-2.5 px-3 font-semibold">Período</th>
                  <th className="py-2.5 px-3 font-semibold">Status</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Total</th>
                  <th className="py-2.5 pl-3 font-semibold text-right">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {quotes.map((q) => {
                  const stMeta = QUOTE_STATUS_META[q.effectiveStatus as QuoteStatus] ?? {
                    label: q.status,
                    tone: 'neutral' as const,
                  };
                  return (
                    <tr key={q.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-900/50">
                      <td className="py-3 pr-3 font-mono font-bold text-violet-700 dark:text-violet-300">
                        <button
                          type="button"
                          onClick={() => setDetailQuoteId(q.id)}
                          className="hover:underline cursor-pointer"
                        >
                          {q.code}
                        </button>
                        <div className="text-[10px] font-sans font-normal text-slate-400">
                          {QUOTE_KIND_LABELS[q.kind] ?? q.kind}
                        </div>
                      </td>
                      <td className="py-3 px-3">
                        <p className="font-semibold text-slate-900 dark:text-white">{q.customerName}</p>
                        <p className="text-[11px] text-slate-500">
                          {q.eventTheme || `${(q.items ?? []).length} item(ns)`}
                          {q.holdActive && ' · Hold provisório ativo'}
                        </p>
                      </td>
                      <td className="py-3 px-3 text-slate-600 dark:text-slate-300">
                        <p>{q.pickupDate} → {q.returnDate}</p>
                        <p className="text-[11px] text-slate-400">Validade: {q.validUntil}</p>
                      </td>
                      <td className="py-3 px-3">
                        <StatusBadge tone={stMeta.tone} label={stMeta.label} />
                      </td>
                      <td className="py-3 px-3 text-right font-mono font-bold tabular-nums text-slate-900 dark:text-white">
                        {formatBRL(q.totalCents ?? 0)}
                      </td>
                      <td className="py-3 pl-3">
                        <div className="flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => void downloadQuotePdf(q.id, q.code)}
                            title="Baixar PDF offline"
                            aria-label={`Baixar PDF ${q.code}`}
                            className="rounded-lg border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 cursor-pointer"
                          >
                            <Download className="h-3.5 w-3.5" />
                          </button>
                          <a
                            href={q.whatsappUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            title="Enviar pelo WhatsApp"
                            aria-label={`WhatsApp ${q.code}`}
                            className="rounded-lg border border-emerald-200 p-1.5 text-emerald-700 hover:bg-emerald-50 dark:border-emerald-900 dark:text-emerald-300"
                          >
                            <MessageCircle className="h-3.5 w-3.5" />
                          </a>
                          {canCreate && q.status !== 'CONVERTED' && (
                            <button
                              type="button"
                              onClick={() => {
                                setEditingQuote(q);
                                setFormOpen(true);
                              }}
                              title="Editar orçamento"
                              aria-label={`Editar ${q.code}`}
                              className="rounded-lg border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 cursor-pointer"
                            >
                              <Edit3 className="h-3.5 w-3.5" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => setDetailQuoteId(q.id)}
                            className="rounded-lg bg-violet-600 px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-violet-700 cursor-pointer"
                          >
                            {q.status === 'CONVERTED' ? 'Ver' : 'Abrir / Converter'}
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </SectionCard>

      <QuoteFormModal
        open={formOpen}
        editingQuote={editingQuote}
        onClose={() => setFormOpen(false)}
      />

      <QuoteDetailAndConvertModal
        quoteId={detailQuoteId}
        onClose={() => setDetailQuoteId(null)}
        onConverted={(rentalId) => setOpenedRentalId(rentalId)}
      />

      <RentalOperationModal
        rentalId={openedRentalId}
        onClose={() => setOpenedRentalId(null)}
      />
    </div>
  );
}
