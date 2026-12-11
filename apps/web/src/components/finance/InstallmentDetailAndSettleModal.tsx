import {
  calculateLateChargesCents,
  FINANCE_ENTRY_KIND_LABELS,
  FINANCE_INSTALLMENT_STATUS_META,
  FINANCE_ORIGIN_LABELS,
  FINANCE_PAYMENT_METHOD_LABELS,
  formatBRL,
  formatDateTimeBR,
  formatIsoDateBR,
  todayIsoDateSP,
  type FinancePaymentMethod,
} from '@zinc/shared';
import {Ban, CheckCircle2, RotateCcw, X} from 'lucide-react';
import {useEffect, useMemo, useState, type FormEvent} from 'react';
import {apiFetch, ApiClientError} from '../../lib/api.js';
import {AttachmentsPanel} from '../people/AttachmentsPanel.js';
import {DatePicker, FormField, MoneyInput, StatusBadge, useToast} from '../ui/index.js';
import type {FinanceAccountItem, FinanceInstallmentItem} from './finance-types.js';

export function InstallmentDetailAndSettleModal({
  open,
  installment,
  accounts,
  canSettle,
  onClose,
  onChanged,
}: {
  open: boolean;
  installment: FinanceInstallmentItem | null;
  accounts: FinanceAccountItem[];
  canSettle: boolean;
  onClose: () => void;
  onChanged: () => void;
}) {
  const {showToast} = useToast();
  const activeAccounts = accounts.filter((a) => a.active);

  const [accountId, setAccountId] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<FinancePaymentMethod>('PIX');
  const [settledDate, setSettledDate] = useState(todayIsoDateSP());
  const [principalCents, setPrincipalCents] = useState(0);
  const [lateFeeCents, setLateFeeCents] = useState(0);
  const [interestCents, setInterestCents] = useState(0);
  const [discountCents, setDiscountCents] = useState(0);
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const [reversingId, setReversingId] = useState<string | null>(null);
  const [reverseReason, setReverseReason] = useState('');
  const [cancelling, setCancelling] = useState(false);

  useEffect(() => {
    if (!installment) return;
    const defaultAcc = activeAccounts.find((a) => a.isDefault)?.id ?? activeAccounts[0]?.id ?? '';
    setAccountId(defaultAcc);
    setPaymentMethod(installment.paymentMethod);
    const today = todayIsoDateSP();
    setSettledDate(today);
    setPrincipalCents(installment.remainingCents);
    const calc = calculateLateChargesCents({
      principalRemainingCents: installment.remainingCents,
      dueDate: installment.dueDate,
      referenceDate: today,
      lateFeeBps: installment.lateFeeBps,
      interestRateBpsMonthly: installment.interestRateBpsMonthly,
    });
    setLateFeeCents(calc.lateFeeCents);
    setInterestCents(calc.interestCents);
    setDiscountCents(0);
    setNotes('');
    setReversingId(null);
    setReverseReason('');
  }, [installment?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const recalcOnDateOrPrincipal = (nextDate: string, nextPrincipal: number) => {
    if (!installment) return;
    const calc = calculateLateChargesCents({
      principalRemainingCents: Math.min(nextPrincipal, installment.remainingCents),
      dueDate: installment.dueDate,
      referenceDate: nextDate,
      lateFeeBps: installment.lateFeeBps,
      interestRateBpsMonthly: installment.interestRateBpsMonthly,
    });
    setLateFeeCents(calc.lateFeeCents);
    setInterestCents(calc.interestCents);
  };

  const totalCashCents = useMemo(
    () => Math.max(0, principalCents + lateFeeCents + interestCents - discountCents),
    [principalCents, lateFeeCents, interestCents, discountCents],
  );

  if (!open || !installment) return null;

  const statusMeta = FINANCE_INSTALLMENT_STATUS_META[installment.status];
  const canReceivePayment =
    canSettle &&
    installment.status !== 'PAID' &&
    installment.status !== 'CANCELLED' &&
    installment.remainingCents > 0;

  const handleSettle = async (e: FormEvent) => {
    e.preventDefault();
    if (!accountId) {
      showToast({
        title: 'Cadastre ou selecione uma conta',
        description: 'Toda baixa movimenta uma conta bancária, gaveta PDV ou carteira.',
        tone: 'warning',
      });
      return;
    }
    if (principalCents <= 0 || principalCents > installment.remainingCents) {
      showToast({
        title: 'Valor principal inválido',
        description: `Informe entre R$ 0,01 e ${formatBRL(installment.remainingCents)}.`,
        tone: 'warning',
      });
      return;
    }

    setSubmitting(true);
    try {
      await apiFetch(`/api/v1/finance/installments/${installment.id}/settle`, {
        method: 'POST',
        body: {
          accountId,
          paymentMethod,
          settledDate,
          principalCents,
          interestCents,
          lateFeeCents,
          discountCents,
          autoCalculateCharges: false,
          notes: notes.trim() || null,
        },
      });
      showToast({
        title:
          principalCents < installment.remainingCents
            ? 'Baixa parcial registrada'
            : 'Parcela quitada com sucesso',
        description: `${formatBRL(totalCashCents)} movimentado em ${FINANCE_PAYMENT_METHOD_LABELS[paymentMethod]}.`,
        tone: 'success',
      });
      onChanged();
      onClose();
    } catch (err) {
      showToast({
        title: 'Erro ao registrar baixa',
        description: err instanceof ApiClientError ? err.message : 'Verifique os valores.',
        tone: 'error',
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleReverse = async (settlementId: string) => {
    if (reverseReason.trim().length < 3) {
      showToast({title: 'Informe o motivo do estorno (mín. 3 letras)', tone: 'warning'});
      return;
    }
    setSubmitting(true);
    try {
      await apiFetch(`/api/v1/finance/settlements/${settlementId}/reverse`, {
        method: 'POST',
        body: {reason: reverseReason.trim()},
      });
      showToast({
        title: 'Baixa estornada',
        description: 'O saldo da conta e o valor em aberto da parcela foram atualizados.',
        tone: 'success',
      });
      setReversingId(null);
      setReverseReason('');
      onChanged();
      onClose();
    } catch (err) {
      showToast({
        title: 'Erro ao estornar baixa',
        description: err instanceof ApiClientError ? err.message : 'Falha desconhecida.',
        tone: 'error',
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleCancelInstallment = async () => {
    setCancelling(true);
    try {
      await apiFetch(`/api/v1/finance/installments/${installment.id}/cancel`, {
        method: 'POST',
        body: {},
      });
      showToast({title: 'Parcela cancelada', tone: 'success'});
      onChanged();
      onClose();
    } catch (err) {
      showToast({
        title: 'Não foi possível cancelar',
        description: err instanceof ApiClientError ? err.message : 'Erro desconhecido.',
        tone: 'error',
      });
    } finally {
      setCancelling(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Detalhes e baixa da parcela"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
    >
      <div className="flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center justify-between gap-4 border-b border-slate-200 px-6 py-4 dark:border-slate-800">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono text-xs font-bold text-violet-700 dark:text-violet-300">
                {installment.code} ({installment.installmentNumber}/{installment.totalInstallments})
              </span>
              <span className="text-slate-300 dark:text-slate-700">·</span>
              <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                {FINANCE_ENTRY_KIND_LABELS[installment.kind]} ·{' '}
                {FINANCE_ORIGIN_LABELS[installment.origin]}
              </span>
              <StatusBadge label={statusMeta.label} tone={statusMeta.tone} />
            </div>
            <h2 className="mt-1 truncate text-base font-bold text-slate-900 dark:text-white">
              {installment.description}
            </h2>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar"
            className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-slate-200 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800 cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-6 overflow-y-auto p-6">
          {/* Resumo financeiro da parcela */}
          <div className="grid grid-cols-2 gap-3 rounded-xl border border-slate-200 bg-slate-50/70 p-4 sm:grid-cols-4 dark:border-slate-800 dark:bg-slate-950/60">
            <div>
              <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Vencimento</p>
              <p className="mt-0.5 font-mono text-sm font-bold tabular-nums text-slate-900 dark:text-white">
                {formatIsoDateBR(installment.dueDate)}
              </p>
              {installment.lateCharges.overdueDays > 0 && (
                <p className="text-[11px] font-semibold text-rose-600 dark:text-rose-400">
                  {installment.lateCharges.overdueDays} dia(s) em atraso
                </p>
              )}
            </div>
            <div>
              <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                Valor original
              </p>
              <p className="mt-0.5 font-mono text-sm font-bold tabular-nums text-slate-900 dark:text-white">
                {formatBRL(installment.amountCents)}
              </p>
            </div>
            <div>
              <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Já pago</p>
              <p className="mt-0.5 font-mono text-sm font-bold tabular-nums text-emerald-700 dark:text-emerald-400">
                {formatBRL(installment.paidCents)}
              </p>
            </div>
            <div>
              <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                Principal em aberto
              </p>
              <p className="mt-0.5 font-mono text-sm font-bold tabular-nums text-violet-700 dark:text-violet-300">
                {formatBRL(installment.remainingCents)}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3 text-xs text-slate-600 dark:text-slate-300">
            {(installment.customer || installment.supplier) && (
              <span>
                Pessoa:{' '}
                <strong className="text-slate-900 dark:text-white">
                  {installment.customer?.name ?? installment.supplier?.name}
                </strong>
              </span>
            )}
            {installment.costCenter && (
              <span>
                · Centro de Custo:{' '}
                <strong className="text-slate-900 dark:text-white">
                  {installment.costCenter.name}
                </strong>
              </span>
            )}
            {installment.category && (
              <span>
                · Categoria:{' '}
                <strong className="text-slate-900 dark:text-white">
                  {installment.category.code} {installment.category.name}
                </strong>
              </span>
            )}
          </div>

          {/* Formulário de baixa parcial ou total */}
          {canReceivePayment && (
            <form
              onSubmit={(e) => void handleSettle(e)}
              className="space-y-4 rounded-2xl border border-violet-200 bg-violet-50/30 p-5 dark:border-violet-900 dark:bg-violet-950/20"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-white">
                  <CheckCircle2 className="h-4 w-4 text-violet-600 dark:text-violet-400" />
                  Registrar pagamento / recebimento (parcial ou total)
                </h3>
                <span className="font-mono text-xs font-bold text-violet-700 dark:text-violet-300">
                  Total líquido da baixa: {formatBRL(totalCashCents)}
                </span>
              </div>

              {activeAccounts.length === 0 ? (
                <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900 dark:border-amber-900 dark:bg-amber-950/50 dark:text-amber-200">
                  Nenhuma conta bancária ou gaveta de caixa cadastrada. Crie uma conta na tela
                  Contas e Fluxo antes de dar baixa.
                </div>
              ) : (
                <>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                    <FormField label="Conta / Gaveta movimentada" required>
                      <select
                        value={accountId}
                        onChange={(e) => setAccountId(e.target.value)}
                        className="min-h-[42px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-violet-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                      >
                        {activeAccounts.map((a) => (
                          <option key={a.id} value={a.id}>
                            {a.name} ({formatBRL(a.balanceCents)})
                          </option>
                        ))}
                      </select>
                    </FormField>

                    <FormField label="Forma de pagamento" required>
                      <select
                        value={paymentMethod}
                        onChange={(e) => setPaymentMethod(e.target.value as FinancePaymentMethod)}
                        className="min-h-[42px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-violet-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                      >
                        {(Object.keys(FINANCE_PAYMENT_METHOD_LABELS) as FinancePaymentMethod[]).map(
                          (pm) => (
                            <option key={pm} value={pm}>
                              {FINANCE_PAYMENT_METHOD_LABELS[pm]}
                            </option>
                          ),
                        )}
                      </select>
                    </FormField>

                    <FormField label="Data da baixa" required>
                      <DatePicker
                        value={settledDate}
                        onChange={(d) => {
                          setSettledDate(d);
                          recalcOnDateOrPrincipal(d, principalCents);
                        }}
                      />
                    </FormField>
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
                    <FormField label="Principal a baixar" hint="Reduza para baixa parcial">
                      <MoneyInput
                        valueCents={principalCents}
                        onChangeCents={(val) => {
                          const clamped = Math.min(installment.remainingCents, Math.max(0, val));
                          setPrincipalCents(clamped);
                          recalcOnDateOrPrincipal(settledDate, clamped);
                        }}
                      />
                    </FormField>

                    <FormField label="Multa">
                      <MoneyInput valueCents={lateFeeCents} onChangeCents={setLateFeeCents} />
                    </FormField>

                    <FormField label="Juros">
                      <MoneyInput valueCents={interestCents} onChangeCents={setInterestCents} />
                    </FormField>

                    <FormField label="Desconto concedido">
                      <MoneyInput valueCents={discountCents} onChangeCents={setDiscountCents} />
                    </FormField>
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-[1fr_auto]">
                    <input
                      type="text"
                      value={notes}
                      onChange={(e) => setNotes(e.target.value)}
                      placeholder="Observação da baixa (ex.: Comprovante Pix enviado no WhatsApp)"
                      className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3.5 text-sm text-slate-900 focus:border-violet-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                    />
                    <button
                      type="submit"
                      disabled={submitting}
                      className="min-h-[44px] rounded-xl bg-violet-600 px-5 text-sm font-semibold text-white hover:bg-violet-700 disabled:opacity-50 cursor-pointer whitespace-nowrap shrink-0"
                    >
                      {submitting
                        ? 'Registrando...'
                        : principalCents < installment.remainingCents
                          ? 'Confirmar baixa parcial'
                          : 'Quitar parcela'}
                    </button>
                  </div>
                </>
              )}
            </form>
          )}

          {/* Histórico de baixas e opção de estorno */}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                Histórico de baixas ({installment.settlements.length})
              </h3>
              {canSettle &&
                installment.paidCents === 0 &&
                installment.status !== 'CANCELLED' && (
                  <button
                    type="button"
                    disabled={cancelling}
                    onClick={() => void handleCancelInstallment()}
                    className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-rose-200 px-3 text-xs font-semibold text-rose-700 hover:bg-rose-50 dark:border-rose-900 dark:text-rose-300 cursor-pointer"
                  >
                    <Ban className="h-3.5 w-3.5" />
                    {cancelling ? 'Cancelando...' : 'Cancelar parcela'}
                  </button>
                )}
            </div>

            {installment.settlements.length === 0 ? (
              <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 text-center text-xs text-slate-500 dark:border-slate-800 dark:bg-slate-950/40 dark:text-slate-400">
                Nenhuma baixa registrada nesta parcela ainda.
              </div>
            ) : (
              <div className="space-y-2.5">
                {installment.settlements.map((s) => (
                  <div
                    key={s.id}
                    className={`rounded-xl border p-3.5 text-xs ${
                      s.reversedAt
                        ? 'border-slate-200 bg-slate-50/70 opacity-75 dark:border-slate-800 dark:bg-slate-950/60'
                        : 'border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono font-bold text-slate-900 dark:text-white">
                          {formatIsoDateBR(s.settledDate)}
                        </span>
                        <span className="text-slate-400">·</span>
                        <span className="font-semibold text-slate-700 dark:text-slate-200">
                          {s.account?.name ?? 'Conta'}
                        </span>
                        <span className="text-slate-400">·</span>
                        <span>{FINANCE_PAYMENT_METHOD_LABELS[s.paymentMethod]}</span>
                        {s.reversedAt && (
                          <StatusBadge label="Estornada" tone="danger" />
                        )}
                      </div>
                      <span className="font-mono text-sm font-bold tabular-nums text-slate-900 dark:text-white">
                        {formatBRL(s.totalCents)}
                      </span>
                    </div>

                    <p className="mt-1 font-mono text-[11px] text-slate-500 dark:text-slate-400">
                      Principal: {formatBRL(s.principalCents)} · Multa: {formatBRL(s.lateFeeCents)}{' '}
                      · Juros: {formatBRL(s.interestCents)} · Desconto:{' '}
                      {formatBRL(s.discountCents)}
                    </p>

                    {s.notes && (
                      <p className="mt-1 text-slate-600 dark:text-slate-300">{s.notes}</p>
                    )}

                    {s.reversedAt ? (
                      <p className="mt-1.5 text-[11px] text-rose-700 dark:text-rose-400">
                        Estornada em {formatDateTimeBR(s.reversedAt)} por {s.reversedByName} —{' '}
                        {s.reversalReason}
                      </p>
                    ) : (
                      canSettle && (
                        <div className="mt-2.5 flex flex-wrap items-center justify-end gap-2 border-t border-slate-100 pt-2 dark:border-slate-800">
                          {reversingId === s.id ? (
                            <div className="flex w-full flex-col gap-2 sm:flex-row">
                              <input
                                type="text"
                                value={reverseReason}
                                onChange={(e) => setReverseReason(e.target.value)}
                                placeholder="Motivo do estorno (obrigatório)"
                                className="min-h-[36px] flex-1 rounded-lg border border-rose-300 bg-white px-3 text-xs text-slate-900 dark:border-rose-800 dark:bg-slate-950 dark:text-white"
                              />
                              <button
                                type="button"
                                disabled={submitting}
                                onClick={() => void handleReverse(s.id)}
                                className="min-h-[36px] rounded-lg bg-rose-600 px-3 text-xs font-semibold text-white hover:bg-rose-700 cursor-pointer whitespace-nowrap"
                              >
                                Confirmar estorno
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setReversingId(null);
                                  setReverseReason('');
                                }}
                                className="min-h-[36px] rounded-lg border border-slate-200 px-3 text-xs font-medium text-slate-600 dark:border-slate-700 dark:text-slate-300 cursor-pointer"
                              >
                                Voltar
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setReversingId(s.id)}
                              className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-rose-200 px-2.5 text-xs font-semibold text-rose-700 hover:bg-rose-50 dark:border-rose-900 dark:text-rose-300 cursor-pointer"
                            >
                              <RotateCcw className="h-3.5 w-3.5" />
                              Estornar baixa
                            </button>
                          )}
                        </div>
                      )
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Anexos e Comprovantes vinculados à parcela */}
          <div className="border-t border-slate-200 pt-5 dark:border-slate-800">
            <AttachmentsPanel
              entityType="FINANCE_INSTALLMENT"
              entityId={installment.id}
              canEdit={canSettle}
              defaultCategory="RECEIPT"
              title="Comprovantes e Boletos da Parcela"
            />
          </div>
        </div>
      </div>
    </div>
  );
}
