import {
  buildPixBrCodePayload,
  calculateCardTerminalFee,
  calculatePosPaymentSummary,
  formatBpsPercent,
  formatBRL,
  normalizePixKey,
  parseBRLToCents,
  POS_PAYMENT_METHOD_OPTIONS,
  type PosPaymentMethodCode,
} from '@zinc/shared';
import {CheckCircle2, Copy, CreditCard, Plus, QrCode, Trash2, Wallet, X} from 'lucide-react';
import {useEffect, useMemo, useState} from 'react';
import {PixQrSvg} from '../payments/PixQrSvg.js';
import type {QuickCustomerResult} from '../people/CustomerQuickSearch.js';
import {useToast} from '../ui/index.js';
import type {PosBootstrapPayload} from './pos-types.js';

export interface TenderDraft {
  id: string;
  paymentMethod: PosPaymentMethodCode;
  amountStr: string;
  installments: number;
  terminalId?: string;
  cardBrand?: string;
  authorizationCode?: string;
}

export function PosCheckoutModal({
  open,
  totalCents,
  depositSuggestedCents,
  hasRentalItems,
  selectedCustomer,
  terminals = [],
  company = null,
  onClose,
  onConfirmSale,
  submitting,
}: {
  open: boolean;
  totalCents: number;
  depositSuggestedCents: number;
  hasRentalItems: boolean;
  selectedCustomer: QuickCustomerResult | null;
  terminals?: NonNullable<PosBootstrapPayload['terminals']>;
  company?: PosBootstrapPayload['company'];
  onClose: () => void;
  onConfirmSale: (payload: {
    tenders: Array<{
      paymentMethod: PosPaymentMethodCode;
      amountCents: number;
      installments: number;
      terminalId?: string | null;
      cardBrand?: string | null;
      authorizationCode?: string | null;
    }>;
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

  const safeTotalCents = Number.isFinite(totalCents) ? totalCents : 0;
  const safeDepositSuggestedCents = Number.isFinite(depositSuggestedCents)
    ? depositSuggestedCents
    : 0;
  const safeTerminals = terminals ?? [];

  const defaultTerminal = useMemo(
    () => safeTerminals.find((t) => t.isDefault) ?? safeTerminals[0] ?? null,
    [safeTerminals],
  );

  useEffect(() => {
    if (open) {
      setTenders([
        {
          id: 't-1',
          paymentMethod: 'DINHEIRO',
          amountStr: (safeTotalCents / 100).toFixed(2).replace('.', ','),
          installments: 1,
          terminalId: defaultTerminal?.id ?? '',
          cardBrand: '',
          authorizationCode: '',
        },
      ]);
      setDepositStr((safeDepositSuggestedCents / 100).toFixed(2).replace('.', ','));
      setCheckoutImmediately(true);
      setEmitContract(hasRentalItems);
      setCrediarioInstallments(1);
      setNotes('');
      setAllowRestrictedCustomer(false);
    }
  }, [open, safeTotalCents, safeDepositSuggestedCents, hasRentalItems, defaultTerminal?.id]);

  const parsedTenders = useMemo(
    () =>
      tenders.map((t) => ({
        paymentMethod: t.paymentMethod,
        amountCents: parseBRLToCents(t.amountStr),
        installments: t.installments,
        terminalId: t.terminalId || null,
        cardBrand: t.cardBrand?.trim() || null,
        authorizationCode: t.authorizationCode?.trim() || null,
      })),
    [tenders],
  );

  const summary = useMemo(
    () => calculatePosPaymentSummary({totalCents: safeTotalCents, tenders: parsedTenders}),
    [safeTotalCents, parsedTenders],
  );

  const pixTotalCents = useMemo(
    () =>
      parsedTenders
        .filter((t) => t.paymentMethod === 'PIX' && t.amountCents > 0)
        .reduce((sum, t) => sum + t.amountCents, 0),
    [parsedTenders],
  );

  const livePixBrCode = useMemo(() => {
    if (pixTotalCents <= 0 || !company?.pixKey?.trim()) return null;
    try {
      const normalized = normalizePixKey(company.pixKey, company.pixKeyType);
      return buildPixBrCodePayload({
        pixKey: normalized,
        pixKeyType: company.pixKeyType,
        merchantName: company.pixReceiverName?.trim() || company.tradeName || 'ZINC DECORACOES',
        merchantCity: company.pixCity?.trim() || company.city?.trim() || 'SAO PAULO',
        amountCents: pixTotalCents,
        txId: 'ZINCPDV',
        description: 'Pagamento Caixa PDV',
      });
    } catch {
      return null;
    }
  }, [pixTotalCents, company]);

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
        terminalId: defaultTerminal?.id ?? '',
        cardBrand: '',
        authorizationCode: '',
      },
    ]);
  };

  const setQuickMethodSingle = (method: PosPaymentMethodCode) => {
    setTenders([
      {
        id: `t-${Date.now()}`,
        paymentMethod: method,
        amountStr: (safeTotalCents / 100).toFixed(2).replace('.', ','),
        installments: 1,
        terminalId: defaultTerminal?.id ?? '',
        cardBrand: '',
        authorizationCode: '',
      },
    ]);
  };

  const copyPixCode = async () => {
    if (!livePixBrCode) return;
    try {
      await navigator.clipboard.writeText(livePixBrCode);
      showToast({tone: 'success', title: 'Pix Copia e Cola copiado!'});
    } catch {
      showToast({tone: 'warning', title: 'Selecione e copie o código manualmente.'});
    }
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
        className="flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900"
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
                {formatBRL(safeTotalCents)}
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
                  className="min-h-[40px] whitespace-nowrap shrink-0 rounded-xl border border-slate-300 bg-white px-3.5 text-xs font-bold text-slate-700 hover:border-violet-400 hover:bg-violet-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200 cursor-pointer"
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
                className="inline-flex min-h-[36px] whitespace-nowrap shrink-0 items-center gap-1 rounded-lg border border-violet-300 bg-violet-50 px-3 text-xs font-bold text-violet-700 hover:bg-violet-100 dark:border-violet-800 dark:bg-violet-950/50 dark:text-violet-300 cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" />
                Dividir pagamento
              </button>
            </div>

            {tenders.map((t, idx) => {
              const isCard = t.paymentMethod === 'CARTAO_DEBITO' || t.paymentMethod === 'CARTAO_CREDITO';
              const activeTerm = safeTerminals.find((tm) => tm.id === t.terminalId) ?? defaultTerminal;
              const amtCents = parseBRLToCents(t.amountStr);
              const feePreview =
                isCard && activeTerm && amtCents > 0
                  ? calculateCardTerminalFee({
                      grossAmountCents: amtCents,
                      cardKind: t.paymentMethod === 'CARTAO_DEBITO' ? 'DEBIT' : 'CREDIT',
                      installments: t.paymentMethod === 'CARTAO_DEBITO' ? 1 : t.installments,
                      debitFeeBps: activeTerm.debitFeeBps,
                      credit1xFeeBps: activeTerm.credit1xFeeBps,
                      creditInstallmentFeesBps: activeTerm.creditInstallmentFeesBps,
                      anticipationFeeBps: activeTerm.anticipationFeeBps,
                      passFeeToCustomer: false,
                      settlementDaysDebit: activeTerm.settlementDaysDebit,
                      settlementDaysCredit: activeTerm.settlementDaysCredit,
                    })
                  : null;

              return (
                <div
                  key={t.id}
                  className="space-y-2.5 rounded-xl border border-slate-200 p-3 dark:border-slate-800"
                >
                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-[1.4fr_1fr_90px_auto]">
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
                      className="min-h-[44px] rounded-xl border border-slate-300 bg-white px-3 font-mono text-base font-bold tabular-nums text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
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

                  {isCard && (
                    <div className="grid grid-cols-1 gap-2 rounded-lg bg-slate-50 p-2.5 text-xs sm:grid-cols-3 dark:bg-slate-950">
                      <div>
                        <label className="mb-1 block text-[11px] font-semibold text-slate-500">
                          Maquininha / Terminal
                        </label>
                        {safeTerminals.length > 0 ? (
                          <select
                            value={t.terminalId ?? defaultTerminal?.id ?? ''}
                            onChange={(e) =>
                              setTenders((prev) =>
                                prev.map((row, i) =>
                                  i === idx ? {...row, terminalId: e.target.value} : row,
                                ),
                              )
                            }
                            className="min-h-[36px] w-full rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-semibold dark:border-slate-700 dark:bg-slate-900"
                          >
                            {safeTerminals.map((tm) => (
                              <option key={tm.id} value={tm.id}>
                                {tm.name} ({tm.provider})
                              </option>
                            ))}
                          </select>
                        ) : (
                          <span className="inline-block py-1.5 text-[11px] text-slate-500">
                            Conferência Manual (sem taxa configurada)
                          </span>
                        )}
                      </div>

                      <div>
                        <label className="mb-1 block text-[11px] font-semibold text-slate-500">
                          Bandeira (opcional)
                        </label>
                        <select
                          value={t.cardBrand ?? ''}
                          onChange={(e) =>
                            setTenders((prev) =>
                              prev.map((row, i) =>
                                i === idx ? {...row, cardBrand: e.target.value} : row,
                              ),
                            )
                          }
                          className="min-h-[36px] w-full rounded-lg border border-slate-300 bg-white px-2.5 text-xs dark:border-slate-700 dark:bg-slate-900"
                        >
                          <option value="">Não informada</option>
                          <option value="VISA">Visa</option>
                          <option value="MASTERCARD">Mastercard</option>
                          <option value="ELO">Elo</option>
                          <option value="AMEX">Amex</option>
                          <option value="HIPERCARD">Hipercard</option>
                          <option value="OUTRA">Outra</option>
                        </select>
                      </div>

                      <div>
                        <label className="mb-1 block text-[11px] font-semibold text-slate-500">
                          NSU / Autorização (opcional)
                        </label>
                        <input
                          type="text"
                          value={t.authorizationCode ?? ''}
                          onChange={(e) =>
                            setTenders((prev) =>
                              prev.map((row, i) =>
                                i === idx ? {...row, authorizationCode: e.target.value} : row,
                              ),
                            )
                          }
                          placeholder="Ex.: 049218"
                          className="min-h-[36px] w-full rounded-lg border border-slate-300 bg-white px-2.5 font-mono text-xs dark:border-slate-700 dark:bg-slate-900"
                        />
                      </div>

                      {feePreview && (
                        <div className="sm:col-span-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 pt-2 text-[11px] text-slate-600 dark:border-slate-800 dark:text-slate-300">
                          <span>
                            Taxa MDR ({formatBpsPercent(feePreview.totalFeeBps)}):{' '}
                            <strong className="font-mono text-amber-700 dark:text-amber-300">
                              -{formatBRL(feePreview.totalFeeCents)}
                            </strong>
                          </span>
                          <span>
                            Líquido previsto (D+{feePreview.settlementDays}):{' '}
                            <strong className="font-mono text-emerald-700 dark:text-emerald-300">
                              {formatBRL(feePreview.netAmountCents)}
                            </strong>
                          </span>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {pixTotalCents > 0 && (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-4 dark:border-emerald-900 dark:bg-emerald-950/20">
              <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
                {livePixBrCode ? (
                  <>
                    <div className="shrink-0">
                      <PixQrSvg payload={livePixBrCode} size={136} />
                    </div>
                    <div className="min-w-0 flex-1 space-y-2">
                      <div className="flex items-center gap-1.5 text-xs font-bold text-emerald-800 dark:text-emerald-300">
                        <QrCode className="h-4 w-4" />
                        QR Code Pix Offline ({formatBRL(pixTotalCents)})
                      </div>
                      <p className="text-xs text-slate-600 dark:text-slate-300">
                        Chave ({company?.pixKeyType || 'CNPJ'}):{' '}
                        <span className="font-mono font-semibold">{company?.pixKey}</span>
                      </p>
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => void copyPixCode()}
                          className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-emerald-300 bg-white px-3 text-xs font-bold text-emerald-800 hover:bg-emerald-50 dark:border-emerald-800 dark:bg-slate-900 dark:text-emerald-300 cursor-pointer"
                        >
                          <Copy className="h-3.5 w-3.5" />
                          Copiar Pix Copia e Cola
                        </button>
                        <span className="text-[11px] text-slate-500">
                          Confira o comprovante antes de finalizar a venda.
                        </span>
                      </div>
                    </div>
                  </>
                ) : (
                  <p className="text-xs text-amber-800 dark:text-amber-300">
                    Para exibir o QR Code Pix automático no caixa, cadastre a Chave Pix da loja em
                    Administração → Empresa.
                  </p>
                )}
              </div>
            </div>
          )}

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
            {defaultTerminal
              ? `Padrão: ${defaultTerminal.name} (${defaultTerminal.provider})`
              : 'Conferência Manual'}
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[44px] whitespace-nowrap shrink-0 rounded-xl border border-slate-300 px-4 text-xs font-bold text-slate-700 dark:border-slate-700 dark:text-slate-200 cursor-pointer"
            >
              Voltar (Esc)
            </button>
            <button
              type="submit"
              disabled={submitting || !summary.isFullyCovered}
              className="inline-flex min-h-[44px] whitespace-nowrap shrink-0 items-center gap-2 rounded-xl bg-emerald-600 px-6 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-50 cursor-pointer"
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
