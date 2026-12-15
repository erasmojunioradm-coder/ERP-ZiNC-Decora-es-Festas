import {
  formatBRL,
  parseBRLToCents,
  POS_PAYMENT_METHOD_OPTIONS,
  type PosPaymentMethodCode,
} from '@zinc/shared';
import {CheckCircle2, QrCode, Search, X} from 'lucide-react';
import {useEffect, useState} from 'react';
import {StatusBadge, useToast} from '../ui/index.js';
import {apiFetch, ApiClientError} from '../../lib/api.js';
import {playPosBeep} from './pos-types.js';

interface LookupQrResponse {
  unit: {
    id: string;
    assetCode: string;
    qrCodePayload: string;
    status: string;
    modelName: string;
    replacementValueCents: number;
    lateFeeDailyCents: number;
  };
  allocation: {
    id: string;
    status: string;
    rentalOrderId: string;
    rentalOrderCode: string;
    customerName: string;
    pickupDate: string;
    returnDate: string;
    orderStatus: string;
    depositHeldCents: number;
    depositDeductedCents: number;
    totalUnitsInOrder: number;
    lateDays: number;
    suggestedLateFeeCents: number;
  } | null;
}

export function PosRentalReturnModal({
  open,
  initialQrCode,
  openSessionId,
  onClose,
  onCompleted,
}: {
  open: boolean;
  initialQrCode?: string | null;
  openSessionId?: string | null;
  onClose: () => void;
  onCompleted: () => void;
}) {
  const {showToast} = useToast();
  const [qrInput, setQrInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [lookup, setLookup] = useState<LookupQrResponse | null>(null);

  const [itemCondition, setItemCondition] = useState<'NO_DAMAGE' | 'DAMAGED' | 'MISSING_ITEM'>(
    'NO_DAMAGE',
  );
  const [damageFeeStr, setDamageFeeStr] = useState('0,00');
  const [cleaningFeeStr, setCleaningFeeStr] = useState('0,00');
  const [deductFromDeposit, setDeductFromDeposit] = useState(true);
  const [settleDifferenceMethod, setSettleDifferenceMethod] = useState<PosPaymentMethodCode | ''>(
    'PIX',
  );
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const handleLookup = async (codeToSearch: string) => {
    const clean = codeToSearch.trim();
    if (!clean) return;
    setLoading(true);
    try {
      const res = await apiFetch<LookupQrResponse>(
        `/api/v1/pos/rentals/lookup-qr?code=${encodeURIComponent(clean)}`,
      );
      setLookup(res);
      setItemCondition('NO_DAMAGE');
      setDamageFeeStr('0,00');
      setCleaningFeeStr('0,00');
      playPosBeep('ok');
    } catch (err) {
      setLookup(null);
      playPosBeep('error');
      showToast({
        tone: 'error',
        title: 'Peça não encontrada',
        description: err instanceof ApiClientError ? err.message : 'Verifique o QR Code.',
      });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (open) {
      setLookup(null);
      const seed = initialQrCode?.trim() ?? '';
      setQrInput(seed);
      if (seed) {
        void handleLookup(seed);
      }
    }
  }, [open, initialQrCode]);

  if (!open) return null;

  const handleConfirmReturn = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!lookup?.allocation) return;
    setSubmitting(true);
    try {
      const safeParseFee = (raw: string) => {
        try {
          return Math.max(0, parseBRLToCents(raw || '0'));
        } catch {
          return 0;
        }
      };

      const res = await apiFetch<{
        returnResult: {
          unitAssetCode: string;
          rentalOrderCode: string;
          extraTotalCents: number;
          deductedFromDepositCents: number;
          depositToReturnCents: number;
          allUnitsReturned: boolean;
        };
      }>('/api/v1/pos/rentals/return-by-qr', {
        method: 'POST',
        body: {
          qrOrCode: qrInput.trim(),
          sessionId: openSessionId ?? null,
          itemCondition,
          damageFeeCents: safeParseFee(damageFeeStr),
          cleaningFeeCents: safeParseFee(cleaningFeeStr),
          deductFromDeposit,
          settleDifferenceMethod: settleDifferenceMethod || null,
          notes: notes.trim() || null,
        },
      });

      const r = res.returnResult;
      playPosBeep('ok');
      showToast({
        tone: 'success',
        title: `Peça ${r.unitAssetCode} recebida (${r.rentalOrderCode})`,
        description: r.allUnitsReturned
          ? `Todas as peças conferidas! Caução a devolver: ${formatBRL(r.depositToReturnCents)}.`
          : 'Conferência parcial salva.',
      });
      onCompleted();
      onClose();
    } catch (err) {
      playPosBeep('error');
      showToast({
        tone: 'error',
        title: 'Erro ao confirmar devolução',
        description: err instanceof ApiClientError ? err.message : 'Erro desconhecido.',
      });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Devolução de Locação por QR Code"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4"
    >
      <div className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4 dark:border-slate-800">
          <div className="flex items-center gap-2.5">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300">
              <QrCode className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-lg font-bold text-slate-900 dark:text-white">
                Devolução de Locação no Caixa (QR Code)
              </h2>
              <p className="text-xs text-slate-500">
                Bipe a etiqueta da peça devolvida (ex.: ZINC-PAT:ARC-0001) para conferir e calcular atraso/avaria.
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
          <div className="flex gap-2">
            <input
              type="text"
              autoFocus
              value={qrInput}
              onChange={(e) => setQrInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  void handleLookup(qrInput);
                }
              }}
              placeholder="Bipe o QR Code (ZINC-PAT:ARC-0001) ou código patrimonial..."
              className="min-h-[44px] flex-1 rounded-xl border border-slate-300 bg-white px-3.5 font-mono text-sm text-slate-900 focus:border-violet-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
            />
            <button
              type="button"
              disabled={loading}
              onClick={() => void handleLookup(qrInput)}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-violet-600 px-4 text-xs font-bold text-white hover:bg-violet-700 cursor-pointer"
            >
              <Search className="h-4 w-4" />
              Buscar
            </button>
          </div>

          {lookup && (
            <div className="space-y-4">
              <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4 dark:border-slate-800 dark:bg-slate-950">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-sm font-bold text-slate-900 dark:text-white">
                      {lookup.unit.assetCode} — {lookup.unit.modelName}
                    </p>
                    {lookup.allocation ? (
                      <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-300">
                        Locação <strong>{lookup.allocation.rentalOrderCode}</strong> · Cliente:{' '}
                        <strong>{lookup.allocation.customerName}</strong> · Prevista:{' '}
                        {lookup.allocation.returnDate}
                      </p>
                    ) : (
                      <p className="mt-0.5 text-xs text-amber-700 dark:text-amber-300">
                        Esta peça está sem locação ativa para devolução ({lookup.unit.status}).
                      </p>
                    )}
                  </div>
                  {lookup.allocation && lookup.allocation.lateDays > 0 ? (
                    <StatusBadge
                      tone="danger"
                      label={`Atraso ${lookup.allocation.lateDays} dia(s) · Multa ${formatBRL(lookup.allocation.suggestedLateFeeCents)}`}
                    />
                  ) : (
                    <StatusBadge tone="success" label="No prazo" />
                  )}
                </div>
              </div>

              {lookup.allocation && (
                <form onSubmit={handleConfirmReturn} className="space-y-4">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                      Estado físico da peça devolvida
                    </label>
                    <div className="mt-1.5 grid grid-cols-3 gap-2">
                      {[
                        {id: 'NO_DAMAGE' as const, label: 'Intacta (Liberar)'},
                        {id: 'DAMAGED' as const, label: 'Com Avaria (Manutenção)'},
                        {id: 'MISSING_ITEM' as const, label: 'Faltante / Perda'},
                      ].map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => setItemCondition(opt.id)}
                          className={`min-h-[42px] rounded-xl border px-3 text-xs font-bold cursor-pointer ${
                            itemCondition === opt.id
                              ? 'border-violet-600 bg-violet-50 text-violet-800 dark:bg-violet-950/50 dark:text-violet-200'
                              : 'border-slate-200 text-slate-600 dark:border-slate-700 dark:text-slate-300'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                        Taxa de reparo / avaria (R$)
                      </label>
                      <input
                        type="text"
                        value={damageFeeStr}
                        onChange={(e) => setDamageFeeStr(e.target.value)}
                        className="mt-1 min-h-[42px] w-full rounded-xl border border-slate-300 bg-white px-3 font-mono text-sm font-bold dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                        Taxa de limpeza extra (R$)
                      </label>
                      <input
                        type="text"
                        value={cleaningFeeStr}
                        onChange={(e) => setCleaningFeeStr(e.target.value)}
                        className="mt-1 min-h-[42px] w-full rounded-xl border border-slate-300 bg-white px-3 font-mono text-sm font-bold dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <label className="flex cursor-pointer items-center gap-2 rounded-xl border border-slate-200 p-3 text-xs font-semibold dark:border-slate-800">
                      <input
                        type="checkbox"
                        checked={deductFromDeposit}
                        onChange={(e) => setDeductFromDeposit(e.target.checked)}
                        className="h-4 w-4 rounded text-violet-600"
                      />
                      Abater extras da caução retida ({formatBRL(lookup.allocation.depositHeldCents)})
                    </label>

                    <div>
                      <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                        Receber saldo de taxas agora via:
                      </label>
                      <select
                        value={settleDifferenceMethod}
                        onChange={(e) =>
                          setSettleDifferenceMethod(e.target.value as PosPaymentMethodCode | '')
                        }
                        className="mt-1 min-h-[40px] w-full rounded-xl border border-slate-300 bg-white px-3 text-xs font-semibold dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                      >
                        <option value="">Apenas lançar cobrança</option>
                        {POS_PAYMENT_METHOD_OPTIONS.filter(
                          (m) => m.code !== 'VALE_TROCA' && m.code !== 'CREDIARIO',
                        ).map((m) => (
                          <option key={m.code} value={m.code}>
                            Receber agora ({m.shortLabel})
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                      Observações da conferência
                    </label>
                    <input
                      type="text"
                      value={notes}
                      onChange={(e) => setNotes(e.target.value)}
                      placeholder="Ex.: Devolvida limpa e sem riscos..."
                      className="mt-1 min-h-[42px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                    />
                  </div>

                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={onClose}
                      className="min-h-[44px] rounded-xl border border-slate-300 px-4 text-xs font-bold dark:border-slate-700 cursor-pointer"
                    >
                      Cancelar
                    </button>
                    <button
                      type="submit"
                      disabled={submitting}
                      className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-emerald-600 px-6 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-60 cursor-pointer"
                    >
                      <CheckCircle2 className="h-4 w-4" />
                      {submitting ? 'Confirmando...' : 'Confirmar Devolução da Peça'}
                    </button>
                  </div>
                </form>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
