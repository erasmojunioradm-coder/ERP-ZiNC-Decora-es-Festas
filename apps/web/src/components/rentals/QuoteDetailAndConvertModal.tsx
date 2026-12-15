import {useMutation, useQuery, useQueryClient} from '@tanstack/react-query';
import {
  formatBRL,
  parseBRLToCents,
  QUOTE_KIND_LABELS,
  QUOTE_STATUS_META,
  RENTAL_DELIVERY_MODE_LABELS,
  type FinancePaymentMethod,
} from '@zinc/shared';
import {
  AlertTriangle,
  ArrowRightCircle,
  CheckCircle2,
  Download,
  FileSignature,
  Mail,
  MessageCircle,
  Package,
  X,
} from 'lucide-react';
import {useEffect, useState} from 'react';
import {useNavigate} from 'react-router-dom';
import {useAuth} from '../../context/AuthContext.js';
import {apiFetch} from '../../lib/api.js';
import {ContractFormModal} from '../contracts/ContractFormModal.js';
import {StatusBadge, useToast} from '../ui/index.js';
import {
  downloadQuotePdf,
  type AvailabilityCheckResponse,
  type CustomerQuickRef,
  type RentalQuoteRecord,
} from './rental-types.js';

interface QuoteDetailAndConvertModalProps {
  quoteId: string | null;
  onClose: () => void;
  onConverted?: (rentalOrderId: string) => void;
}

export function QuoteDetailAndConvertModal({
  quoteId,
  onClose,
  onConverted,
}: QuoteDetailAndConvertModalProps) {
  const {showToast} = useToast();
  const {user, hasPermission} = useAuth();
  const queryClient = useQueryClient();
  const navigate = useNavigate();

  const [contractModalOpen, setContractModalOpen] = useState(false);
  const [customerSearch, setCustomerSearch] = useState('');
  const [selectedCustomerId, setSelectedCustomerId] = useState<string>('');
  const [signalText, setSignalText] = useState('0,00');
  const [signalMethod, setSignalMethod] = useState<FinancePaymentMethod>('PIX');
  const [accountId, setAccountId] = useState('');
  const [balanceMethod, setBalanceMethod] = useState<FinancePaymentMethod>('PIX');
  const [installmentCount, setInstallmentCount] = useState(1);
  const [depositHeldText, setDepositHeldText] = useState('0,00');
  const [confirmWithoutSignal, setConfirmWithoutSignal] = useState(false);

  const detailQuery = useQuery({
    queryKey: ['quote-detail', quoteId],
    enabled: Boolean(quoteId),
    queryFn: () =>
      apiFetch<{
        quote: RentalQuoteRecord;
        availability: AvailabilityCheckResponse;
      }>(`/api/v1/quotes/${quoteId}`),
  });

  const accountsQuery = useQuery({
    queryKey: ['finance-accounts-for-rental'],
    enabled: Boolean(quoteId),
    queryFn: () =>
      apiFetch<{accounts: Array<{id: string; name: string; isDefault: boolean; active: boolean}>}>(
        '/api/v1/finance/accounts',
      ),
  });

  const custSearchQuery = useQuery({
    queryKey: ['quote-convert-customer', customerSearch],
    enabled: Boolean(quoteId) && customerSearch.trim().length >= 2,
    queryFn: () =>
      apiFetch<{customers: CustomerQuickRef[]}>(
        `/api/v1/customers/quick-search?q=${encodeURIComponent(customerSearch.trim())}&limit=6`,
      ),
  });

  const quote = detailQuery.data?.quote;
  const availability = detailQuery.data?.availability;

  useEffect(() => {
    if (!quote) return;
    setSelectedCustomerId(quote.customerId ?? '');
    setSignalText((quote.suggestedSignalCents / 100).toFixed(2).replace('.', ','));
    setDepositHeldText('0,00');
  }, [quote?.id]);

  useEffect(() => {
    const accs = (accountsQuery.data?.accounts ?? []).filter((a) => a.active);
    if (!accountId && accs.length > 0) {
      const def = accs.find((a) => a.isDefault) ?? accs[0]!;
      setAccountId(def.id);
    }
  }, [accountsQuery.data, accountId]);

  const statusMutation = useMutation({
    mutationFn: async (params: {status: 'SENT' | 'APPROVED' | 'LOST'; sentVia?: string; lostReason?: string}) => {
      return apiFetch(`/api/v1/quotes/${quoteId}/status`, {
        method: 'POST',
        body: params,
      });
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({queryKey: ['quote-detail', quoteId]});
      void queryClient.invalidateQueries({queryKey: ['quotes-list']});
      void queryClient.invalidateQueries({queryKey: ['commercial-central']});
      showToast({title: 'Status do orçamento atualizado', tone: 'success'});
    },
    onError: (err: Error) => {
      showToast({title: 'Erro ao atualizar status', description: err.message, tone: 'error'});
    },
  });

  const convertMutation = useMutation({
    mutationFn: async () => {
      const signalPaidCents = Math.max(0, parseBRLToCents(signalText || '0'));
      const depositHeldCents = Math.max(0, parseBRLToCents(depositHeldText || '0'));
      return apiFetch<{rentalOrder: {id: string; code: string}}>(
        `/api/v1/quotes/${quoteId}/convert-to-rental`,
        {
          method: 'POST',
          body: {
            customerId: selectedCustomerId || null,
            signalPaidCents,
            signalPaymentMethod: signalMethod,
            accountId: signalPaidCents > 0 ? accountId || null : null,
            balancePaymentMethod: balanceMethod,
            installmentCount,
            depositHeldCents,
            confirmWithoutSignal,
          },
        },
      );
    },
    onSuccess: (res) => {
      showToast({
        title: 'Orçamento convertido em Reserva',
        description: `Locação ${res.rentalOrder.code} confirmada e peças bloqueadas na agenda.`,
        tone: 'success',
      });
      void queryClient.invalidateQueries({queryKey: ['quotes-list']});
      void queryClient.invalidateQueries({queryKey: ['rentals-list']});
      void queryClient.invalidateQueries({queryKey: ['commercial-central']});
      void queryClient.invalidateQueries({queryKey: ['rental-agenda']});
      void queryClient.invalidateQueries({queryKey: ['rental-operational-summary']});
      onConverted?.(res.rentalOrder.id);
      onClose();
    },
    onError: (err: Error) => {
      showToast({title: 'Não foi possível converter', description: err.message, tone: 'error'});
    },
  });

  if (!quoteId) return null;

  const canConvert =
    Boolean(user?.isOwner) ||
    hasPermission('quotes:create') ||
    hasPermission('quotes:approve') ||
    hasPermission('rentals:edit') ||
    hasPermission('pos:operate');

  const canBypassSignal =
    Boolean(user?.isOwner) || hasPermission('approvals:manage') || hasPermission('quotes:approve');

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="quote-detail-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
    >
      <div className="flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4 dark:border-slate-800">
          <div>
            <h2 id="quote-detail-title" className="text-lg font-bold text-slate-900 dark:text-white">
              {quote ? `Orçamento ${quote.code} · ${quote.customerName}` : 'Carregando orçamento...'}
            </h2>
            {quote && (
              <div className="mt-1 flex flex-wrap items-center gap-2">
                <StatusBadge
                  tone={QUOTE_STATUS_META[quote.effectiveStatus]?.tone ?? 'neutral'}
                  label={QUOTE_STATUS_META[quote.effectiveStatus]?.label ?? quote.status}
                />
                <span className="text-xs text-slate-500">
                  {QUOTE_KIND_LABELS[quote.kind] ?? quote.kind} ·{' '}
                  {RENTAL_DELIVERY_MODE_LABELS[quote.deliveryMode] ?? quote.deliveryMode}
                </span>
              </div>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar detalhes"
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {quote && (
          <div className="flex-1 overflow-y-auto p-6 space-y-6">
            {/* Barra de ações rápidas de envio e PDF */}
            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={() => void downloadQuotePdf(quote.id, quote.code)}
                className="inline-flex min-h-[40px] items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200 cursor-pointer"
              >
                <Download className="h-4 w-4 text-violet-600" />
                Baixar PDF (c/ logo e fotos)
              </button>

              <a
                href={quote.whatsappUrl}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => {
                  if (quote.status === 'DRAFT') {
                    statusMutation.mutate({status: 'SENT', sentVia: 'WHATSAPP'});
                  }
                }}
                className="inline-flex min-h-[40px] items-center gap-2 rounded-xl bg-emerald-600 px-4 text-xs font-semibold text-white hover:bg-emerald-700"
              >
                <MessageCircle className="h-4 w-4" />
                Enviar pelo WhatsApp
              </a>

              {quote.customerEmail && (
                <a
                  href={`mailto:${encodeURIComponent(quote.customerEmail)}?subject=${encodeURIComponent(`Orçamento ${quote.code} - ZiNC Decorações & Festas`)}`}
                  onClick={() => {
                    if (quote.status === 'DRAFT') {
                      statusMutation.mutate({status: 'SENT', sentVia: 'EMAIL'});
                    }
                  }}
                  className="inline-flex min-h-[40px] items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
                >
                  <Mail className="h-4 w-4 text-sky-600" />
                  Enviar por E-mail
                </a>
              )}

              {quote.status !== 'CONVERTED' && quote.status !== 'APPROVED' && (
                <button
                  type="button"
                  onClick={() => statusMutation.mutate({status: 'APPROVED'})}
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 text-xs font-semibold text-emerald-700 hover:bg-emerald-100 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-300 cursor-pointer"
                >
                  <CheckCircle2 className="h-4 w-4" />
                  Aprovar Proposta
                </button>
              )}

              {quote.status !== 'CONVERTED' && quote.status !== 'LOST' && (
                <button
                  type="button"
                  onClick={() => statusMutation.mutate({status: 'LOST', lostReason: 'Cliente desistiu'})}
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-rose-200 px-3 text-xs font-semibold text-rose-600 hover:bg-rose-50 dark:border-rose-900 dark:hover:bg-rose-950/40 cursor-pointer"
                >
                  Marcar Perdido
                </button>
              )}

              {quote.customerId && (Boolean(user?.isOwner) || hasPermission('contracts:edit')) && (
                <button
                  type="button"
                  onClick={() => setContractModalOpen(true)}
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-violet-200 bg-violet-50 px-3.5 text-xs font-semibold text-violet-700 hover:bg-violet-100 dark:border-violet-800 dark:bg-violet-950/40 dark:text-violet-300 cursor-pointer"
                >
                  <FileSignature className="h-4 w-4" />
                  Emitir Contrato
                </button>
              )}
            </div>

            {/* Disponibilidade em tempo real */}
            {availability && (
              <div
                className={`rounded-xl border p-3.5 text-xs ${
                  availability.allAvailable
                    ? 'border-emerald-200 bg-emerald-50/70 text-emerald-900 dark:border-emerald-900/50 dark:bg-emerald-950/30 dark:text-emerald-200'
                    : 'border-rose-200 bg-rose-50/70 text-rose-900 dark:border-rose-900/50 dark:bg-rose-950/30 dark:text-rose-200'
                }`}
              >
                <p className="flex items-center gap-2 font-semibold">
                  {availability.allAvailable ? (
                    <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                  ) : (
                    <AlertTriangle className="h-4 w-4 text-rose-600" />
                  )}
                  {availability.allAvailable
                    ? `Todas as peças estão livres para ${quote.pickupDate} (${quote.pickupTime}) até ${quote.returnDate} (${quote.returnTime}).`
                    : 'Atenção: há conflito de disponibilidade neste período.'}
                </p>
                {!availability.allAvailable && (
                  <ul className="mt-2 list-disc pl-5 space-y-0.5">
                    {(availability.items ?? [])
                      .flatMap((i) => i.conflicts ?? [])
                      .slice(0, 5)
                      .map((c, idx) => (
                        <li key={idx}>{c.description}</li>
                      ))}
                  </ul>
                )}
              </div>
            )}

            {/* Tabela de itens */}
            <div className="divide-y divide-slate-200 rounded-2xl border border-slate-200 dark:divide-slate-800 dark:border-slate-800">
              {(quote.items ?? []).map((it) => (
                <div key={it.id} className="flex items-center justify-between gap-3 p-3 text-xs">
                  <div className="flex items-center gap-3">
                    {it.photoDataUrl ? (
                      <img src={it.photoDataUrl} alt={it.name} className="h-10 w-10 rounded-lg object-cover" />
                    ) : (
                      <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-slate-100 dark:bg-slate-800">
                        <Package className="h-4 w-4 text-slate-400" />
                      </div>
                    )}
                    <div>
                      <p className="font-semibold text-slate-900 dark:text-white">{it.name}</p>
                      <p className="text-[11px] text-slate-500">
                        {it.code} · {it.quantity}x · {it.days} dia(s) · Unit.: {formatBRL(it.unitPriceCents)}
                      </p>
                    </div>
                  </div>
                  <span className="font-mono font-bold tabular-nums text-slate-900 dark:text-white">
                    {formatBRL(it.totalCents)}
                  </span>
                </div>
              ))}
              <div className="flex flex-wrap items-center justify-between gap-4 bg-slate-50 px-4 py-3 text-xs dark:bg-slate-950">
                <span>Caução estimada: <strong>{formatBRL(quote.depositCents)}</strong></span>
                <span className="text-sm font-bold text-violet-700 dark:text-violet-300">
                  Total: {formatBRL(quote.totalCents)}
                </span>
              </div>
            </div>

            {/* Bloco 1-clique Converter em Reserva */}
            {quote.status !== 'CONVERTED' && quote.status !== 'LOST' && canConvert && (
              <div className="rounded-2xl border border-violet-200 bg-violet-50/50 p-5 space-y-4 dark:border-violet-900/50 dark:bg-violet-950/20">
                <div className="flex items-center justify-between">
                  <div>
                    <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                      Converter Orçamento em Reserva / Locação em 1 Clique
                    </h3>
                    <p className="text-xs text-slate-500">
                      Bloqueia as unidades físicas na Agenda, lança o Contas a Receber e registra eventual sinal pago agora.
                    </p>
                  </div>
                </div>

                {!quote.customerId && (
                  <div className="space-y-1.5 rounded-xl border border-amber-200 bg-white p-3 dark:border-amber-900/40 dark:bg-slate-900">
                    <label className="block text-xs font-semibold text-amber-800 dark:text-amber-300">
                      Vincule este orçamento a um cliente cadastrado para confirmar a reserva *
                    </label>
                    <input
                      type="text"
                      value={customerSearch}
                      onChange={(e) => setCustomerSearch(e.target.value)}
                      placeholder="Buscar cliente cadastrado por nome ou CPF..."
                      className="w-full min-h-[38px] rounded-xl border border-slate-200 px-3 text-xs dark:border-slate-700 dark:bg-slate-950"
                    />
                    {(custSearchQuery.data?.customers ?? []).map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => {
                          setSelectedCustomerId(c.id);
                          setCustomerSearch(c.name);
                        }}
                        className="flex w-full items-center justify-between rounded-lg px-2 py-1.5 text-left text-xs hover:bg-violet-50 dark:hover:bg-violet-950/40 cursor-pointer"
                      >
                        <span className="font-semibold">{c.name}</span>
                        <span className="text-slate-500">{c.document ?? c.phones?.[0]?.phone ?? ''}</span>
                      </button>
                    ))}
                  </div>
                )}

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                      Sinal recebido (R$)
                    </label>
                    <input
                      type="text"
                      value={signalText}
                      onChange={(e) => setSignalText(e.target.value)}
                      className="w-full min-h-[40px] rounded-xl border border-slate-200 bg-white px-3 font-mono text-sm dark:border-slate-700 dark:bg-slate-950"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                      Forma do sinal
                    </label>
                    <select
                      value={signalMethod}
                      onChange={(e) => setSignalMethod(e.target.value as FinancePaymentMethod)}
                      className="w-full min-h-[40px] rounded-xl border border-slate-200 bg-white px-2.5 text-xs dark:border-slate-700 dark:bg-slate-950"
                    >
                      <option value="PIX">Pix</option>
                      <option value="DINHEIRO">Dinheiro</option>
                      <option value="CARTAO_DEBITO">Cartão Débito</option>
                      <option value="CARTAO_CREDITO">Cartão Crédito</option>
                      <option value="TRANSFERENCIA">Transferência</option>
                    </select>
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                      Conta / Caixa destino
                    </label>
                    <select
                      value={accountId}
                      onChange={(e) => setAccountId(e.target.value)}
                      className="w-full min-h-[40px] rounded-xl border border-slate-200 bg-white px-2.5 text-xs dark:border-slate-700 dark:bg-slate-950"
                    >
                      <option value="">Sem baixa imediata</option>
                      {(accountsQuery.data?.accounts ?? [])
                        .filter((a) => a.active)
                        .map((a) => (
                          <option key={a.id} value={a.id}>
                            {a.name}
                          </option>
                        ))}
                    </select>
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                      Parcelamento do saldo
                    </label>
                    <div className="flex gap-1.5">
                      <select
                        value={balanceMethod}
                        onChange={(e) => setBalanceMethod(e.target.value as FinancePaymentMethod)}
                        className="w-full min-h-[40px] rounded-xl border border-slate-200 bg-white px-2 text-xs dark:border-slate-700 dark:bg-slate-950"
                      >
                        <option value="PIX">Pix</option>
                        <option value="CARTAO_CREDITO">Cartão Créd.</option>
                        <option value="DINHEIRO">Dinheiro</option>
                        <option value="BOLETO">Boleto</option>
                      </select>
                      <select
                        value={installmentCount}
                        onChange={(e) => setInstallmentCount(Number(e.target.value) || 1)}
                        className="w-16 min-h-[40px] rounded-xl border border-slate-200 bg-white px-1.5 text-xs dark:border-slate-700 dark:bg-slate-950"
                      >
                        {[1, 2, 3, 4, 6, 10, 12].map((n) => (
                          <option key={n} value={n}>
                            {n}x
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-4">
                    <div className="flex items-center gap-2">
                      <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                        Caução retida agora (R$):
                      </label>
                      <input
                        type="text"
                        value={depositHeldText}
                        onChange={(e) => setDepositHeldText(e.target.value)}
                        className="w-24 min-h-[36px] rounded-lg border border-slate-200 bg-white px-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-950"
                      />
                    </div>
                    {canBypassSignal && (
                      <label className="flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={confirmWithoutSignal}
                          onChange={(e) => setConfirmWithoutSignal(e.target.checked)}
                          className="h-4 w-4 rounded accent-violet-600"
                        />
                        Liberar sem sinal (aprovação gerencial)
                      </label>
                    )}
                  </div>

                  <button
                    type="button"
                    disabled={convertMutation.isPending || !availability?.allAvailable}
                    onClick={() => convertMutation.mutate()}
                    className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-violet-600 px-5 text-sm font-semibold text-white hover:bg-violet-700 disabled:opacity-50 cursor-pointer"
                  >
                    <ArrowRightCircle className="h-4 w-4" />
                    {convertMutation.isPending ? 'Convertendo...' : 'Converter em Reserva Agora'}
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      <ContractFormModal
        open={contractModalOpen}
        onClose={() => setContractModalOpen(false)}
        initialQuoteId={quote?.id ?? null}
        onCreated={(contractId) => {
          onClose();
          navigate(`/contratos?open=${contractId}`);
        }}
      />
    </div>
  );
}
