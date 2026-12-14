import {useQuery} from '@tanstack/react-query';
import {formatBRL, formatDateTimeBR} from '@zinc/shared';
import {FileText, PauseCircle, PlayCircle, Trash2, X} from 'lucide-react';
import {useState} from 'react';
import {apiFetch} from '../../lib/api.js';
import type {PosBootstrapPayload, PosCartItem} from './pos-types.js';

interface SuspendedCartRecord {
  id: string;
  label: string;
  operatorName: string | null;
  customerId: string | null;
  customerName: string | null;
  isRentalMode: boolean;
  pickupDate: string | null;
  pickupTime: string | null;
  returnDate: string | null;
  returnTime: string | null;
  globalDiscountCents: number;
  cartJson: string;
  createdAt: string;
}

export function PosQuoteResumeModal({
  open,
  pendingQuotes,
  onClose,
  onResumeSuspended,
  onPullQuote,
}: {
  open: boolean;
  pendingQuotes: PosBootstrapPayload['pendingQuotes'];
  onClose: () => void;
  onResumeSuspended: (cart: {
    id: string;
    items: PosCartItem[];
    customerId: string | null;
    customerName: string | null;
    isRentalMode: boolean;
    pickupDate: string | null;
    returnDate: string | null;
    globalDiscountCents: number;
  }) => Promise<void>;
  onPullQuote: (quote: PosBootstrapPayload['pendingQuotes'][number]) => void;
}) {
  const [tab, setTab] = useState<'SUSPENDED' | 'QUOTES'>('SUSPENDED');

  const suspendedQuery = useQuery({
    queryKey: ['pos-suspended-carts'],
    enabled: open,
    queryFn: () =>
      apiFetch<{suspendedCarts: SuspendedCartRecord[]}>('/api/v1/pos/suspended'),
  });

  if (!open) return null;

  const suspended = suspendedQuery.data?.suspendedCarts ?? [];

  const handleDeleteSuspended = async (id: string) => {
    await apiFetch(`/api/v1/pos/suspended/${id}`, {method: 'DELETE'});
    void suspendedQuery.refetch();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Retomar carrinho ou puxar orçamento"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4"
    >
      <div className="flex max-h-[88vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4 dark:border-slate-800">
          <div>
            <h2 className="text-lg font-bold text-slate-900 dark:text-white">
              Retomar Carrinho ou Puxar Orçamento (F6)
            </h2>
            <p className="text-xs text-slate-500">
              Recupere atendimentos em espera ou converta orçamentos salvos em 1 clique.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl p-2 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex gap-2 border-b border-slate-100 bg-slate-50 px-6 py-2.5 dark:border-slate-800 dark:bg-slate-950">
          <button
            type="button"
            onClick={() => setTab('SUSPENDED')}
            className={`min-h-[38px] rounded-xl px-4 text-xs font-bold cursor-pointer ${
              tab === 'SUSPENDED'
                ? 'bg-violet-600 text-white'
                : 'text-slate-600 hover:bg-slate-200/70 dark:text-slate-300 dark:hover:bg-slate-800'
            }`}
          >
            Carrinhos Suspensos ({suspended.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('QUOTES')}
            className={`min-h-[38px] rounded-xl px-4 text-xs font-bold cursor-pointer ${
              tab === 'QUOTES'
                ? 'bg-violet-600 text-white'
                : 'text-slate-600 hover:bg-slate-200/70 dark:text-slate-300 dark:hover:bg-slate-800'
            }`}
          >
            Orçamentos Salvos / Aprovados ({pendingQuotes.length})
          </button>
        </div>

        <div className="flex-1 space-y-3 overflow-y-auto p-6">
          {tab === 'SUSPENDED' ? (
            suspended.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-slate-300 p-8 text-center text-sm text-slate-500 dark:border-slate-700">
                <PauseCircle className="mx-auto mb-2 h-7 w-7 text-slate-400" />
                Nenhum carrinho suspenso no momento. Use <strong>F5</strong> durante um atendimento
                para deixá-lo em espera.
              </div>
            ) : (
              suspended.map((cart) => {
                let items: PosCartItem[] = [];
                try {
                  items = JSON.parse(cart.cartJson) as PosCartItem[];
                } catch {
                  items = [];
                }
                const estTotal = items.reduce(
                  (acc, i) => acc + Math.max(0, i.unitPriceCents * i.quantity - i.discountCents),
                  0,
                );
                return (
                  <div
                    key={cart.id}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 p-4 dark:border-slate-800"
                  >
                    <div>
                      <p className="text-sm font-bold text-slate-900 dark:text-white">
                        {cart.label}
                      </p>
                      <p className="text-xs text-slate-500">
                        Cliente: {cart.customerName || 'Consumidor Balcão'} · {items.length}{' '}
                        item(ns) · {formatBRL(estTotal)} · {formatDateTimeBR(cart.createdAt)}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => void handleDeleteSuspended(cart.id)}
                        className="inline-flex min-h-[40px] items-center rounded-xl border border-rose-200 px-3 text-rose-600 hover:bg-rose-50 dark:border-rose-900 cursor-pointer"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          void onResumeSuspended({
                            id: cart.id,
                            items,
                            customerId: cart.customerId,
                            customerName: cart.customerName,
                            isRentalMode: cart.isRentalMode,
                            pickupDate: cart.pickupDate,
                            returnDate: cart.returnDate,
                            globalDiscountCents: cart.globalDiscountCents,
                          })
                        }
                        className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-violet-600 px-4 text-xs font-bold text-white hover:bg-violet-700 cursor-pointer"
                      >
                        <PlayCircle className="h-4 w-4" />
                        Retomar no Caixa
                      </button>
                    </div>
                  </div>
                );
              })
            )
          ) : pendingQuotes.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-300 p-8 text-center text-sm text-slate-500 dark:border-slate-700">
              <FileText className="mx-auto mb-2 h-7 w-7 text-slate-400" />
              Nenhum orçamento pendente de conversão.
            </div>
          ) : (
            pendingQuotes.map((q) => (
              <div
                key={q.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 p-4 dark:border-slate-800"
              >
                <div>
                  <p className="text-sm font-bold text-slate-900 dark:text-white">
                    {q.code} — {q.customerName}
                  </p>
                  <p className="text-xs text-slate-500">
                    Status: {q.status} · {q.items.length} item(ns) · Retirada: {q.pickupDate} ·
                    Devolução: {q.returnDate} · Total:{' '}
                    <strong className="font-mono text-slate-900 dark:text-white">
                      {formatBRL(q.totalCents)}
                    </strong>
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    onPullQuote(q);
                    onClose();
                  }}
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-violet-600 px-4 text-xs font-bold text-white hover:bg-violet-700 cursor-pointer"
                >
                  <PlayCircle className="h-4 w-4" />
                  Puxar para o PDV
                </button>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
