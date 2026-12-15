import {
  FINANCE_PAYMENT_METHOD_LABELS,
  FINANCE_RECURRENCE_LABELS,
  formatBRL,
  formatIsoDateBR,
  generateInstallmentSchedule,
  parsePercentToBps,
  todayIsoDateSP,
  type FinanceEntryKind,
  type FinanceEntryOrigin,
  type FinancePaymentMethod,
  type FinanceRecurrenceType,
} from '@zinc/shared';
import {CalendarClock, ReceiptText, X} from 'lucide-react';
import {useMemo, useState, type FormEvent} from 'react';
import {apiFetch, ApiClientError} from '../../lib/api.js';
import {DatePicker, FormField, MoneyInput, useToast} from '../ui/index.js';
import type {FinanceMetadataResponse} from './finance-types.js';

export type FinanceEntryFormMode = 'RECEIVABLE' | 'PAYABLE' | 'DESPESA_AVULSA';

export function FinanceEntryFormModal({
  open,
  mode,
  metadata,
  onClose,
  onSaved,
}: {
  open: boolean;
  mode: FinanceEntryFormMode;
  metadata: FinanceMetadataResponse;
  onClose: () => void;
  onSaved: () => void;
}) {
  const {showToast} = useToast();
  const isStandaloneExpense = mode === 'DESPESA_AVULSA';
  const defaultKind: FinanceEntryKind = mode === 'RECEIVABLE' ? 'RECEIVABLE' : 'PAYABLE';
  const defaultOrigin: FinanceEntryOrigin = isStandaloneExpense ? 'DESPESA_AVULSA' : 'MANUAL';

  const [kind, setKind] = useState<FinanceEntryKind>(defaultKind);
  const [description, setDescription] = useState('');
  const [totalCents, setTotalCents] = useState(0);
  const [installmentCount, setInstallmentCount] = useState(1);
  const [recurrence, setRecurrence] = useState<FinanceRecurrenceType>('MONTHLY');
  const [issueDate, setIssueDate] = useState(todayIsoDateSP());
  const [firstDueDate, setFirstDueDate] = useState(todayIsoDateSP());
  const [paymentMethod, setPaymentMethod] = useState<FinancePaymentMethod>(
    isStandaloneExpense ? 'PIX' : 'BOLETO',
  );

  const costCenters = metadata?.costCenters ?? [];
  const categories = metadata?.categories ?? [];
  const accounts = metadata?.accounts ?? [];
  const customers = metadata?.customers ?? [];
  const suppliers = metadata?.suppliers ?? [];

  const defaultCostCenterId = useMemo(() => {
    if (isStandaloneExpense) {
      return (
        costCenters.find((c) => c.code === 'DESPESAS_ADMIN')?.id ??
        costCenters[0]?.id ??
        ''
      );
    }
    return costCenters[0]?.id ?? '';
  }, [isStandaloneExpense, costCenters]);

  const [costCenterId, setCostCenterId] = useState(defaultCostCenterId);
  const [categoryId, setCategoryId] = useState(() => {
    const targetType = defaultKind === 'RECEIVABLE' ? 'REVENUE' : 'EXPENSE';
    return categories.find((c) => c.type === targetType && c.active)?.id ?? '';
  });
  const [customerId, setCustomerId] = useState('');
  const [supplierId, setSupplierId] = useState('');
  const [lateFeePctText, setLateFeePctText] = useState('2,00');
  const [interestPctText, setInterestPctText] = useState('1,00');
  const [notes, setNotes] = useState('');

  const activeAccounts = accounts.filter((a) => a.active);
  const [settleNow, setSettleNow] = useState(false);
  const [settleAccountId, setSettleAccountId] = useState(
    activeAccounts.find((a) => a.isDefault)?.id ?? activeAccounts[0]?.id ?? '',
  );
  const [saving, setSaving] = useState(false);

  const previewSchedule = useMemo(() => {
    if (totalCents <= 0 || installmentCount < 1) return [];
    try {
      return generateInstallmentSchedule({
        totalCents,
        count: Math.min(60, Math.max(1, installmentCount)),
        firstDueDate,
        recurrence,
      });
    } catch {
      return [];
    }
  }, [totalCents, installmentCount, firstDueDate, recurrence]);

  if (!open) return null;

  const filteredCategories = categories.filter(
    (c) => c.active && c.type === (kind === 'RECEIVABLE' ? 'REVENUE' : 'EXPENSE'),
  );

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (description.trim().length < 2) {
      showToast({title: 'Informe a descrição do lançamento', tone: 'warning'});
      return;
    }
    if (totalCents <= 0) {
      showToast({title: 'Informe um valor total maior que zero', tone: 'warning'});
      return;
    }
    if (settleNow && installmentCount === 1 && !settleAccountId) {
      showToast({
        title: 'Selecione a conta financeira',
        description: 'Cadastre uma conta ou gaveta para registrar a baixa imediata.',
        tone: 'warning',
      });
      return;
    }

    setSaving(true);
    try {
      await apiFetch('/api/v1/finance/entries', {
        method: 'POST',
        body: {
          kind,
          origin: defaultOrigin,
          description: description.trim(),
          categoryId: categoryId || null,
          costCenterId: costCenterId || null,
          customerId: kind === 'RECEIVABLE' && customerId ? customerId : null,
          supplierId: kind === 'PAYABLE' && supplierId ? supplierId : null,
          paymentMethod,
          totalCents,
          installmentCount,
          recurrence,
          issueDate,
          firstDueDate,
          lateFeeBps: parsePercentToBps(lateFeePctText),
          interestRateBpsMonthly: parsePercentToBps(interestPctText),
          notes: notes.trim() || null,
          settleImmediately:
            settleNow && installmentCount === 1 && settleAccountId
              ? {
                  accountId: settleAccountId,
                  paymentMethod,
                  settledDate: issueDate,
                }
              : null,
        },
      });

      showToast({
        title: isStandaloneExpense
          ? 'Despesa avulsa lançada'
          : kind === 'RECEIVABLE'
            ? 'Conta a receber lançada'
            : 'Conta a pagar lançada',
        description: `${installmentCount} parcela(s) · Total ${formatBRL(totalCents)}`,
        tone: 'success',
      });
      onSaved();
      onClose();
    } catch (err) {
      showToast({
        title: 'Falha ao salvar lançamento',
        description: err instanceof ApiClientError ? err.message : 'Verifique os dados informados.',
        tone: 'error',
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Novo lançamento financeiro"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
    >
      <div className="flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4 dark:border-slate-800">
          <div className="flex items-center gap-2.5">
            <ReceiptText className="h-5 w-5 text-violet-600 dark:text-violet-400" />
            <div>
              <h2 className="text-base font-bold text-slate-900 dark:text-white">
                {isStandaloneExpense
                  ? 'Nova despesa avulsa da loja'
                  : 'Novo lançamento (Receber / Pagar)'}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {isStandaloneExpense
                  ? 'Aluguel, energia, internet, embalagens ou gastos pontuais sem pedido de compra.'
                  : 'Controle manual com parcelamento, rateio exato em centavos e cálculo de juros/multa.'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar"
            className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-slate-200 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800 cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="flex-1 space-y-4 overflow-y-auto p-6">
          {!isStandaloneExpense && (
            <div className="grid grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => {
                  setKind('RECEIVABLE');
                  const rev = categories.find((c) => c.type === 'REVENUE' && c.active);
                  if (rev) setCategoryId(rev.id);
                }}
                className={`min-h-[44px] rounded-xl border px-4 text-xs font-bold transition-colors cursor-pointer ${
                  kind === 'RECEIVABLE'
                    ? 'border-emerald-500 bg-emerald-50 text-emerald-800 dark:border-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300'
                    : 'border-slate-200 text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300'
                }`}
              >
                Conta a Receber (Entrada)
              </button>
              <button
                type="button"
                onClick={() => {
                  setKind('PAYABLE');
                  const exp = categories.find((c) => c.type === 'EXPENSE' && c.active);
                  if (exp) setCategoryId(exp.id);
                }}
                className={`min-h-[44px] rounded-xl border px-4 text-xs font-bold transition-colors cursor-pointer ${
                  kind === 'PAYABLE'
                    ? 'border-rose-500 bg-rose-50 text-rose-800 dark:border-rose-700 dark:bg-rose-950/50 dark:text-rose-300'
                    : 'border-slate-200 text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300'
                }`}
              >
                Conta a Pagar (Saída)
              </button>
            </div>
          )}

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-[1.6fr_1fr]">
            <FormField label="Descrição do título" required>
              <input
                type="text"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder={
                  isStandaloneExpense
                    ? 'Ex.: Conta de energia elétrica, Compra de sacolas...'
                    : 'Ex.: Parcelamento cliente / Fornecedor de balões'
                }
                className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3.5 text-sm text-slate-900 focus:border-violet-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              />
            </FormField>

            <FormField label="Valor total" required>
              <MoneyInput valueCents={totalCents} onChangeCents={setTotalCents} />
            </FormField>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <FormField label="Categoria (Plano de Contas)">
              <select
                value={categoryId}
                onChange={(e) => setCategoryId(e.target.value)}
                className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-violet-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              >
                <option value="">Sem categoria</option>
                {filteredCategories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.code} · {c.name}
                  </option>
                ))}
              </select>
            </FormField>

            <FormField label="Centro de Custo">
              <select
                value={costCenterId}
                onChange={(e) => setCostCenterId(e.target.value)}
                className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-violet-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              >
                <option value="">Geral da Loja</option>
                {costCenters
                  .filter((c) => c.active)
                  .map((cc) => (
                    <option key={cc.id} value={cc.id}>
                      {cc.name}
                    </option>
                  ))}
              </select>
            </FormField>

            <FormField label="Forma de pagamento prevista">
              <select
                value={paymentMethod}
                onChange={(e) => setPaymentMethod(e.target.value as FinancePaymentMethod)}
                className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-violet-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              >
                {(Object.keys(FINANCE_PAYMENT_METHOD_LABELS) as FinancePaymentMethod[]).map((pm) => (
                  <option key={pm} value={pm}>
                    {FINANCE_PAYMENT_METHOD_LABELS[pm]}
                  </option>
                ))}
              </select>
            </FormField>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            {kind === 'RECEIVABLE' ? (
              <FormField label="Cliente vinculado (opcional)">
                <select
                  value={customerId}
                  onChange={(e) => setCustomerId(e.target.value)}
                  className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-violet-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                >
                  <option value="">Sem cliente específico</option>
                  {customers.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </FormField>
            ) : (
              <FormField label="Fornecedor vinculado (opcional)">
                <select
                  value={supplierId}
                  onChange={(e) => setSupplierId(e.target.value)}
                  className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-violet-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                >
                  <option value="">Sem fornecedor específico</option>
                  {suppliers.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </FormField>
            )}

            <div className="grid grid-cols-2 gap-3">
              <FormField label="Multa por atraso (%)">
                <input
                  type="text"
                  value={lateFeePctText}
                  onChange={(e) => setLateFeePctText(e.target.value)}
                  className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 font-mono text-sm tabular-nums text-slate-900 focus:border-violet-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                />
              </FormField>
              <FormField label="Juros ao mês (%)">
                <input
                  type="text"
                  value={interestPctText}
                  onChange={(e) => setInterestPctText(e.target.value)}
                  className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 font-mono text-sm tabular-nums text-slate-900 focus:border-violet-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                />
              </FormField>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 rounded-xl border border-slate-200 bg-slate-50/60 p-4 sm:grid-cols-4 dark:border-slate-800 dark:bg-slate-950/50">
            <FormField label="Nº de parcelas">
              <input
                type="number"
                min={1}
                max={60}
                value={installmentCount}
                onChange={(e) => {
                  const val = Math.min(60, Math.max(1, Number(e.target.value) || 1));
                  setInstallmentCount(val);
                  if (val > 1) setSettleNow(false);
                }}
                className="min-h-[42px] w-full rounded-xl border border-slate-300 bg-white px-3 font-mono text-sm tabular-nums text-slate-900 focus:border-violet-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              />
            </FormField>

            <FormField label="Recorrência">
              <select
                value={recurrence}
                onChange={(e) => setRecurrence(e.target.value as FinanceRecurrenceType)}
                className="min-h-[42px] w-full rounded-xl border border-slate-300 bg-white px-2.5 text-sm text-slate-900 focus:border-violet-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              >
                {(Object.keys(FINANCE_RECURRENCE_LABELS) as FinanceRecurrenceType[]).map((rec) => (
                  <option key={rec} value={rec}>
                    {FINANCE_RECURRENCE_LABELS[rec]}
                  </option>
                ))}
              </select>
            </FormField>

            <FormField label="Data de emissão">
              <DatePicker value={issueDate} onChange={setIssueDate} />
            </FormField>

            <FormField label="1º Vencimento">
              <DatePicker value={firstDueDate} onChange={setFirstDueDate} />
            </FormField>
          </div>

          {previewSchedule.length > 0 && (
            <div className="rounded-xl border border-slate-200 p-4 dark:border-slate-800">
              <div className="mb-2 flex items-center justify-between text-xs">
                <span className="inline-flex items-center gap-1.5 font-semibold text-slate-800 dark:text-slate-100">
                  <CalendarClock className="h-4 w-4 text-violet-600 dark:text-violet-400" />
                  Prévia exata das parcelas (rateio em centavos)
                </span>
                <span className="font-mono font-bold tabular-nums text-slate-700 dark:text-slate-200">
                  Soma: {formatBRL(previewSchedule.reduce((s, p) => s + p.amountCents, 0))}
                </span>
              </div>
              <div className="grid max-h-36 grid-cols-1 gap-1.5 overflow-y-auto sm:grid-cols-3">
                {previewSchedule.map((item) => (
                  <div
                    key={item.installmentNumber}
                    className="flex items-center justify-between rounded-lg border border-slate-100 bg-slate-50 px-2.5 py-1.5 text-xs dark:border-slate-800 dark:bg-slate-950"
                  >
                    <span className="font-mono text-slate-600 dark:text-slate-300">
                      {item.installmentNumber}/{item.totalInstallments} ·{' '}
                      {formatIsoDateBR(item.dueDate)}
                    </span>
                    <span className="font-mono font-bold tabular-nums text-slate-900 dark:text-white">
                      {formatBRL(item.amountCents)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {installmentCount === 1 && activeAccounts.length > 0 && (
            <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-950/60">
              <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-semibold text-slate-800 dark:text-slate-100">
                <input
                  type="checkbox"
                  checked={settleNow}
                  onChange={(e) => setSettleNow(e.target.checked)}
                  className="rounded border-slate-300 text-violet-600"
                />
                {kind === 'PAYABLE'
                  ? 'Já foi paga hoje (dar baixa imediata no saldo da conta)'
                  : 'Já foi recebida hoje (dar baixa imediata no saldo da conta)'}
              </label>

              {settleNow && (
                <div className="mt-3 max-w-sm">
                  <FormField label="Conta / Caixa movimentado">
                    <select
                      value={settleAccountId}
                      onChange={(e) => setSettleAccountId(e.target.value)}
                      className="min-h-[42px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-violet-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                    >
                      {activeAccounts.map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.name} ({formatBRL(a.balanceCents)})
                        </option>
                      ))}
                    </select>
                  </FormField>
                </div>
              )}
            </div>
          )}

          <FormField label="Observações (opcional)">
            <textarea
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              className="w-full rounded-xl border border-slate-300 bg-white p-3 text-sm text-slate-900 focus:border-violet-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
            />
          </FormField>

          <div className="flex items-center justify-end gap-3 border-t border-slate-200 pt-4 dark:border-slate-800">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[44px] rounded-xl border border-slate-200 px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={saving}
              className="min-h-[44px] rounded-xl bg-violet-600 px-5 py-2 text-sm font-semibold text-white hover:bg-violet-700 disabled:opacity-50 cursor-pointer whitespace-nowrap shrink-0"
            >
              {saving ? 'Salvando...' : 'Confirmar lançamento'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
