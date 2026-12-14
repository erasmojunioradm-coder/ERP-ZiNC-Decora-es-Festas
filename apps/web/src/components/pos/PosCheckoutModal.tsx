import {
  calculatePosPaymentSummary,
  formatBRL,
  parseBRLToCents,
  POS_PAYMENT_METHOD_OPTIONS,
  type PosPaymentMethodCode,
} from '@zinc/shared';
import {CheckCircle2, CreditCard, Plus, Trash2, Wallet, X} from 'lucide-react';
import {useEffect, useMemo, useState} from 'react';
import type {QuickCustomerResult} from '../people/CustomerQuickSearch.js';
import {useToast} from '../ui/index.js';

export interface TenderDraft {
  id: string;
  paymentMethod: PosPaymentMethodCode;
  amountStr: string;
  installments: number;
}

export function PosCheckoutModal({
  open,
  totalCents,
  depositSuggestedCents,
  hasRentalItems,
  selectedCustomer,
  onClose,
  onConfirmSale,
  submitting,
}: {
  open: boolean;
  totalCents: number;
  depositSuggestedCents: number;
  hasRentalItems: boolean;
  selectedCustomer: QuickCustomerResult | null;
  onClose: () => void;
  onConfirmSale: (payload: {
    tenders: Array<{paymentMethod: PosPaymentMethodCode; amountCents: number; installments: number}>;
    depositHeldCents: number;
    checkoutImmediately: boolean;
    emitContract: boolean;
    crediarioInstallments: number;
    notes: string;
    allowRestrictedCustomer: boolean;
  }) => void;
  submitting: boolean;
}) {
  const {showToast} = useToast();
  const [tenders, setTenders] = useState<TenderDraft[]>([]);
  const [depositStr, setDepositStr] = useState('0,00');
  const [checkoutImmediately, setCheckoutImmediately] = useState(true);
  const [emitContract, setEmitContract] = useState(false);
  const [crediarioInstallments, setCrediarioInstallments] = useState(1);
  const [notes, setNotes] = useState('');
  const [allowRestrictedCustomer, setAllowRestrictedCustomer] = useState(false);

  useEffect(() => {
    if (open) {
      setTenders([
        {
          id: 't-1',
          paymentMethod: 'DINHEIRO',
          amountStr: (totalCents / 100).toFixed(2).replace('.', ','),
          installments: 1,
        },
      ]);
      setDepositStr((depositSuggestedCents / 100).toFixed(2).replace('.', ','));
      setCheckoutImmediately(true);
      setEmitContract(hasRentalItems);
      setCrediarioInstallments(1);
      setNotes('');
      setAllowRestrictedCustomer(false);
    }
  }, [open, totalCents, depositSuggestedCents, hasRentalItems]);

  const parsedTenders = useMemo(
    () =>
      tenders.map((t) => ({
        paymentMethod: t.paymentMethod,
        amountCents: parseBRLToCents(t.amountStr),
        installments: t.installments,
      })),
    [tenders],
  );

  const summary = useMemo(
    () => calculatePosPaymentSummary({totalCents, tenders: parsedTenders}),
    [totalCents, parsedTenders],
  );

  if (!open) return null;

  const addRemainingTender = (method: PosPaymentMethodCode) => {
    const rem = Math.max(0, summary.remainingCents);
    setTenders((prev) => [
      ...prev,
      {
        id: `t-${Date.now()}-${prev.length}`,
        paymentMethod: method,
        amountStr: (rem / 100).toFixed(2).replace('.', ','),
        installments: 1,
      },
    ]);
  };

  const setQuickMethodSingle = (method: PosPaymentMethodCode) => {
    setTenders([
      {
        id: `t-${Date.now()}`,
        paymentMethod: method,
        amountStr: (totalCents / 100).toFixed(2).replace('.', ','),
        installments: 1,
      },
    ]);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!summary.isFullyCovered) {
      showToast({
        tone: 'warning',
        title:
          summary.remainingCents > 0
            ? `Faltam ${formatBRL(summary.remainingCents)} para concluir.`
            : 'Os pagamentos sem ser em dinheiro ultrapassam o total.',
      });
      return;
    }
    onConfirmSale({
      tenders: parsedTenders.filter((t) => t.amountCents > 0),
      depositHeldCents: parseBRLToCents(depositStr),
      checkoutImmediately,
      emitContract,
      crediarioInstallments,
      notes: notes.trim(),
      allowRestrictedCustomer,
    });
  };

  const isRestricted =
    selectedCustomer &&
    (selectedCustomer.status === 'BLOCKED_DEFAULT' ||
      selectedCustomer.status === 'RESTRICTED_DAMAGE');

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Pagamento e Finalização no Caixa"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-4"
    >
      <form
        onSubmit={handleSubmit}
        className="flex max-h-[92vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900"
      >
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4 dark:border-slate-800">
          <div className="flex items-center gap-2.5">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-violet-100 text-violet-700 dark:bg-violet-950 dark:text-violet-300">
              <Wallet className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-lg font-bold text-slate-900 dark:text-white">
                Recebimento e Finalização (F10)
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Cliente: {selectedCustomer?.name ?? 'Consumidor Balcão'}
                {(selectedCustomer?.creditBalanceCents ?? 0) > 0 && (
                  <> · Vale-Troca: {formatBRL(selectedCustomer?.creditBalanceCents ?? 0)}</>
                )}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl p-2 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 space-y-5 overflow-y-auto p-6">
          {/* Totalizador claro e grande */}
          <div className="grid grid-cols-1 gap-3 rounded-2xl border border-slate-200 bg-slate-50 p-4 sm:grid-cols-3 dark:border-slate-800 dark:bg-slate-950">
            <div>
              <p className="text-xs text-slate-500">Total da Operação</p>
              <p className="font-mono text-2xl font-extrabold text-slate-900 tabular-nums dark:text-white">
                {formatBRL(totalCents)}
              </p>
            </div>
            <div>
              <p className="text-xs text-slate-500">Faltam Receber</p>
              <p
                className={`font-mono text-2xl font-extrabold tabular-nums ${
                  summary.remainingCents === 0 ? 'text-emerald-600' : 'text-amber-600'
                }`}
              >
                {formatBRL(summary.remainingCents)}
              </p>
            </div>
            <div>
              <p className="text-xs text-slate-500">Troco (Dinheiro)</p>
              <p className="font-mono text-2xl font-extrabold text-violet-700 tabular-nums dark:text-violet-300">
                {formatBRL(summary.changeCents)}
              </p>
            </div>
          </div>

          {/* Atalhos rápidos de pagamento em 1 clique */}
          <div className="space-y-2">
            <p className="text-xs font-bold uppercase tracking-wide text-slate-500">
              Atalho rápido (valor total em uma forma):
            </p>
            <div className="flex flex-wrap gap-2">
              {POS_PAYMENT_METHOD_OPTIONS.filter(
                (opt) =>
                  opt.code !== 'VALE_TROCA' || (selectedCustomer?.creditBalanceCents ?? 0) > 0,
              ).map((opt) => (
                <button
                  key={opt.code}
                  type="button"
                  onClick={() => setQuickMethodSingle(opt.code)}
                  className="min-h-[40px] rounded-xl border border-slate-300 bg-white px-3.5 text-xs font-bold text-slate-700 hover:border-violet-400 hover:bg-violet-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200 cursor-pointer"
                >
                  {opt.shortLabel}
                </button>
              ))}
            </div>
          </div>

          {/* Lista de formas combinadas */}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <p className="text-xs font-bold uppercase tracking-wide text-slate-500">
                Formas de pagamento lançadas (combine à vontade):
              </p>
              <button
                type="button"
                onClick={() => addRemainingTender('PIX')}
                className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-violet-300 bg-violet-50 px-3 text-xs font-bold text-violet-700 hover:bg-violet-100 dark:border-violet-800 dark:bg-violet-950/50 dark:text-violet-300 cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" />
                Dividir pagamento
              </button>
            </div>

            {tenders.map((t, idx) => (
              <div
                key={t.id}
                className="grid grid-cols-1 gap-2.5 rounded-xl border border-slate-200 p-3 sm:grid-cols-[1.4fr_1fr_90px_auto] dark:border-slate-800"
              >
                <select
                  value={t.paymentMethod}
                  onChange={(e) => {
                    const nextMethod = e.target.value as PosPaymentMethodCode;
                    setTenders((prev) =>
                      prev.map((row, i) =>
                        i === idx ? {...row, paymentMethod: nextMethod} : row,
                      ),
                    );
                  }}
                  className="min-h-[44px] rounded-xl border border-slate-300 bg-white px-3 text-sm font-semibold text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                >
                  {POS_PAYMENT_METHOD_OPTIONS.map((opt) => (
                    <option key={opt.code} value={opt.code}>
                      {opt.label}
                    </option>
                  ))}
                </select>

                <input
                  type="text"
                  value={t.amountStr}
                  onChange={(e) =>
                    setTenders((prev) =>
                      prev.map((row, i) =>
                        i === idx ? {...row, amountStr: e.target.value} : row,
                      ),
                    )
                  }
                  placeholder="0,00"
                  className="min-h-[44px] rounded-xl border border-slate-300 bg-white px-3 font-mono text-base font-bold text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                />

                {t.paymentMethod === 'CARTAO_CREDITO' || t.paymentMethod === 'CREDIARIO' ? (
                  <select
                    value={t.paymentMethod === 'CREDIARIO' ? crediarioInstallments : t.installments}
                    onChange={(e) => {
                      const val = Number(e.target.value);
                      if (t.paymentMethod === 'CREDIARIO') {
                        setCrediarioInstallments(val);
                      } else {
                        setTenders((prev) =>
                          prev.map((row, i) => (i === idx ? {...row, installments: val} : row)),
                        );
                      }
                    }}
                    className="min-h-[44px] rounded-xl border border-slate-300 bg-white px-2 text-xs font-bold text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                  >
                    {Array.from({length: 12}, (_, k) => k + 1).map((n) => (
                      <option key={n} value={n}>
                        {n}x
                      </option>
                    ))}
                  </select>
                ) : (
                  <div className="flex min-h-[44px] items-center justify-center rounded-xl bg-slate-100 text-xs font-semibold text-slate-500 dark:bg-slate-800 dark:text-slate-400">
                    À vista
                  </div>
                )}

                {tenders.length > 1 ? (
                  <button
                    type="button"
                    onClick={() => setTenders((prev) => prev.filter((_, i) => i !== idx))}
                    className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-rose-200 px-3 text-rose-600 hover:bg-rose-50 dark:border-rose-900 cursor-pointer"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                ) : (
                  <div />
                )}
              </div>
            ))}
          </div>

          {hasRentalItems && (
            <div className="space-y-3 rounded-2xl border border-violet-200 bg-violet-50/50 p-4 dark:border-violet-800 dark:bg-violet-950/20">
              <p className="text-xs font-bold uppercase tracking-wide text-violet-700 dark:text-violet-300">
                Opções da Locação no Caixa
              </p>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Caução retida agora (R$)
                  </label>
                  <input
                    type="text"
                    value={depositStr}
                    onChange={(e) => setDepositStr(e.target.value)}
                    className="mt-1 min-h-[42px] w-full rounded-xl border border-slate-300 bg-white px-3 font-mono text-sm font-bold text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                  />
                </div>
                <div className="flex flex-col justify-center gap-2 text-xs">
                  <label className="flex cursor-pointer items-center gap-2 font-semibold text-slate-700 dark:text-slate-200">
                    <input
                      type="checkbox"
                      checked={checkoutImmediately}
                      onChange={(e) => setCheckoutImmediately(e.target.checked)}
                      className="h-4 w-4 rounded border-slate-300 text-violet-600"
                    />
                    Cliente levando as peças agora (se data for hoje)
                  </label>
                  <label className="flex cursor-pointer items-center gap-2 font-semibold text-slate-700 dark:text-slate-200">
                    <input
                      type="checkbox"
                      checked={emitContract}
                      onChange={(e) => setEmitContract(e.target.checked)}
                      className="h-4 w-4 rounded border-slate-300 text-violet-600"
                    />
                    Gerar Contrato de Locação automaticamente
                  </label>
                </div>
              </div>
            </div>
          )}

          {isRestricted && (
            <label className="flex cursor-pointer items-center gap-2 rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs font-bold text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
              <input
                type="checkbox"
                checked={allowRestrictedCustomer}
                onChange={(e) => setAllowRestrictedCustomer(e.target.checked)}
                className="h-4 w-4 rounded border-amber-400 text-amber-600"
              />
              Cliente com restrição cadastral — confirmar liberação gerencial
            </label>
          )}

          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
              Observação no comprovante (opcional)
            </label>
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Ex.: Embalado para presente..."
              className="mt-1 min-h-[42px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
            />
          </div>
        </div>

        <div className="flex items-center justify-between border-t border-slate-200 px-6 py-4 dark:border-slate-800">
          <div className="flex items-center gap-1.5 text-xs text-slate-500">
            <CreditCard className="h-4 w-4" />
            Provedor atual: Conferência Manual
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[44px] rounded-xl border border-slate-300 px-4 text-xs font-bold text-slate-700 dark:border-slate-700 dark:text-slate-200 cursor-pointer"
            >
              Voltar (Esc)
            </button>
            <button
              type="submit"
              disabled={submitting || !summary.isFullyCovered}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-emerald-600 px-6 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-50 cursor-pointer"
            >
              <CheckCircle2 className="h-4 w-4" />
              {submitting ? 'Finalizando...' : 'Confirmar e Emitir Recibo'}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}
