import {formatBRL, todayIsoDateSP} from '@zinc/shared';
import {ArrowRightLeft, X} from 'lucide-react';
import {useState, type FormEvent} from 'react';
import {apiFetch, ApiClientError} from '../../lib/api.js';
import {DatePicker, FormField, MoneyInput, useToast} from '../ui/index.js';
import type {FinanceAccountItem} from './finance-types.js';

export function FinanceTransferModal({
  open,
  accounts,
  onClose,
  onTransferred,
}: {
  open: boolean;
  accounts: FinanceAccountItem[];
  onClose: () => void;
  onTransferred: () => void;
}) {
  const {showToast} = useToast();
  const activeAccounts = accounts.filter((a) => a.active);

  const [fromAccountId, setFromAccountId] = useState(activeAccounts[0]?.id ?? '');
  const [toAccountId, setToAccountId] = useState(
    activeAccounts[1]?.id ?? activeAccounts[0]?.id ?? '',
  );
  const [amountCents, setAmountCents] = useState(0);
  const [movementDate, setMovementDate] = useState(todayIsoDateSP());
  const [description, setDescription] = useState('');
  const [saving, setSaving] = useState(false);

  if (!open) return null;

  const fromAccount = activeAccounts.find((a) => a.id === fromAccountId);
  const toAccount = activeAccounts.find((a) => a.id === toAccountId);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!fromAccountId || !toAccountId) {
      showToast({
        title: 'Selecione origem e destino',
        description: 'É necessário ter pelo menos duas contas ou caixas ativos.',
        tone: 'warning',
      });
      return;
    }
    if (fromAccountId === toAccountId) {
      showToast({
        title: 'Contas iguais',
        description: 'Escolha uma conta de destino diferente da origem.',
        tone: 'warning',
      });
      return;
    }
    if (amountCents <= 0) {
      showToast({title: 'Informe um valor maior que zero', tone: 'warning'});
      return;
    }

    setSaving(true);
    try {
      await apiFetch('/api/v1/finance/transfers', {
        method: 'POST',
        body: {
          fromAccountId,
          toAccountId,
          amountCents,
          movementDate,
          description: description.trim() || null,
        },
      });
      showToast({
        title: 'Transferência registrada',
        description: `${formatBRL(amountCents)} movido entre contas da loja.`,
        tone: 'success',
      });
      onTransferred();
      onClose();
    } catch (err) {
      showToast({
        title: 'Falha na transferência',
        description: err instanceof ApiClientError ? err.message : 'Erro desconhecido.',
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
      aria-label="Transferência entre contas da empresa"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
    >
      <div className="flex w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4 dark:border-slate-800">
          <div className="flex items-center gap-2.5">
            <ArrowRightLeft className="h-5 w-5 text-violet-600 dark:text-violet-400" />
            <div>
              <h2 className="text-base font-bold text-slate-900 dark:text-white">
                Transferência entre contas da loja
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Sangria de gaveta, depósito bancário ou ajuste entre contas internas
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

        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4 p-6">
          {activeAccounts.length < 2 ? (
            <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-4 text-xs text-amber-900 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
              Cadastre pelo menos duas contas financeiras (ex.: Gaveta PDV e Conta Bancária) para
              realizar transferências entre elas.
            </div>
          ) : (
            <>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <FormField label="Conta de origem (saída)" required>
                  <select
                    value={fromAccountId}
                    onChange={(e) => setFromAccountId(e.target.value)}
                    className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-violet-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                  >
                    {activeAccounts.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name} ({formatBRL(a.balanceCents)})
                      </option>
                    ))}
                  </select>
                </FormField>

                <FormField label="Conta de destino (entrada)" required>
                  <select
                    value={toAccountId}
                    onChange={(e) => setToAccountId(e.target.value)}
                    className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-violet-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                  >
                    {activeAccounts.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name} ({formatBRL(a.balanceCents)})
                      </option>
                    ))}
                  </select>
                </FormField>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <FormField label="Valor da transferência" required>
                  <MoneyInput valueCents={amountCents} onChangeCents={setAmountCents} />
                </FormField>
                <FormField label="Data da movimentação" required>
                  <DatePicker value={movementDate} onChange={setMovementDate} />
                </FormField>
              </div>

              <FormField label="Descrição / motivo (opcional)">
                <input
                  type="text"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Ex.: Depósito do dinheiro do caixa no banco"
                  className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3.5 text-sm text-slate-900 focus:border-violet-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                />
              </FormField>

              {fromAccount && toAccount && amountCents > 0 && (
                <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 text-xs text-slate-700 dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-300">
                  <div className="flex items-center justify-between">
                    <span>{fromAccount.name} ficará com:</span>
                    <span className="font-mono font-bold tabular-nums">
                      {formatBRL(fromAccount.balanceCents - amountCents)}
                    </span>
                  </div>
                  <div className="mt-1 flex items-center justify-between">
                    <span>{toAccount.name} ficará com:</span>
                    <span className="font-mono font-bold tabular-nums text-emerald-700 dark:text-emerald-400">
                      {formatBRL(toAccount.balanceCents + amountCents)}
                    </span>
                  </div>
                </div>
              )}
            </>
          )}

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
              disabled={saving || activeAccounts.length < 2}
              className="min-h-[44px] rounded-xl bg-violet-600 px-5 py-2 text-sm font-semibold text-white hover:bg-violet-700 disabled:opacity-50 cursor-pointer whitespace-nowrap shrink-0"
            >
              {saving ? 'Transferindo...' : 'Confirmar transferência'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
