import {
  FINANCE_ACCOUNT_TYPE_LABELS,
  todayIsoDateSP,
  type FinanceAccountType,
} from '@zinc/shared';
import {Landmark, X} from 'lucide-react';
import {useState, type FormEvent} from 'react';
import {apiFetch, ApiClientError} from '../../lib/api.js';
import {DatePicker, FormField, MoneyInput, useToast} from '../ui/index.js';
import type {FinanceAccountItem} from './finance-types.js';

export function FinanceAccountsDrawerModal({
  open,
  account,
  onClose,
  onSaved,
}: {
  open: boolean;
  account?: FinanceAccountItem | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const {showToast} = useToast();
  const isEditing = Boolean(account);

  const [name, setName] = useState(account?.name ?? '');
  const [accountType, setAccountType] = useState<FinanceAccountType>(account?.accountType ?? 'BANK');
  const [bankName, setBankName] = useState(account?.bankName ?? '');
  const [agency, setAgency] = useState(account?.agency ?? '');
  const [accountNumber, setAccountNumber] = useState(account?.accountNumber ?? '');
  const [pixKey, setPixKey] = useState(account?.pixKey ?? '');
  const [initialBalanceCents, setInitialBalanceCents] = useState(account?.initialBalanceCents ?? 0);
  const [openingBalanceDate, setOpeningBalanceDate] = useState(
    account?.openingBalanceDate ?? todayIsoDateSP(),
  );
  const [notes, setNotes] = useState(account?.notes ?? '');
  const [isDefault, setIsDefault] = useState(account?.isDefault ?? false);
  const [active, setActive] = useState(account?.active ?? true);
  const [saving, setSaving] = useState(false);

  if (!open) return null;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (name.trim().length < 2) {
      showToast({
        title: 'Informe o nome da conta',
        description: 'Ex.: Caixa Balcão 01, Conta Banco Inter, Carteira Pix...',
        tone: 'warning',
      });
      return;
    }

    setSaving(true);
    try {
      if (isEditing && account) {
        await apiFetch(`/api/v1/finance/accounts/${account.id}`, {
          method: 'PATCH',
          body: {
            name: name.trim(),
            accountType,
            bankName: bankName.trim() || null,
            agency: agency.trim() || null,
            accountNumber: accountNumber.trim() || null,
            pixKey: pixKey.trim() || null,
            notes: notes.trim() || null,
            isDefault,
            active,
          },
        });
        showToast({title: 'Conta atualizada com sucesso', tone: 'success'});
      } else {
        await apiFetch('/api/v1/finance/accounts', {
          method: 'POST',
          body: {
            name: name.trim(),
            accountType,
            bankName: bankName.trim() || null,
            agency: agency.trim() || null,
            accountNumber: accountNumber.trim() || null,
            pixKey: pixKey.trim() || null,
            initialBalanceCents,
            openingBalanceDate,
            notes: notes.trim() || null,
            isDefault,
          },
        });
        showToast({title: 'Conta / gaveta cadastrada com sucesso', tone: 'success'});
      }
      onSaved();
      onClose();
    } catch (err) {
      showToast({
        title: 'Erro ao salvar conta financeira',
        description: err instanceof ApiClientError ? err.message : 'Verifique os campos.',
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
      aria-label={isEditing ? 'Editar conta financeira' : 'Nova conta financeira'}
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
    >
      <div className="flex max-h-[92vh] w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4 dark:border-slate-800">
          <div className="flex items-center gap-2.5">
            <Landmark className="h-5 w-5 text-violet-600 dark:text-violet-400" />
            <div>
              <h2 className="text-base font-bold text-slate-900 dark:text-white">
                {isEditing ? 'Editar conta ou gaveta' : 'Nova conta, gaveta ou carteira'}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Exclusivo da ZiNC Decorações & Festas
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
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <FormField label="Nome da conta / caixa" required>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Ex.: Gaveta PDV 01, Conta Banco..."
                className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3.5 text-sm text-slate-900 focus:border-violet-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              />
            </FormField>

            <FormField label="Tipo de conta" required>
              <select
                value={accountType}
                onChange={(e) => setAccountType(e.target.value as FinanceAccountType)}
                className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-violet-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              >
                {(Object.keys(FINANCE_ACCOUNT_TYPE_LABELS) as FinanceAccountType[]).map((key) => (
                  <option key={key} value={key}>
                    {FINANCE_ACCOUNT_TYPE_LABELS[key]}
                  </option>
                ))}
              </select>
            </FormField>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <FormField label="Banco / Instituição">
              <input
                type="text"
                value={bankName}
                onChange={(e) => setBankName(e.target.value)}
                placeholder="Ex.: Itaú, Sicredi, Mercado Pago"
                className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3.5 text-sm text-slate-900 focus:border-violet-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              />
            </FormField>
            <FormField label="Agência">
              <input
                type="text"
                value={agency}
                onChange={(e) => setAgency(e.target.value)}
                placeholder="0001"
                className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3.5 font-mono text-sm text-slate-900 focus:border-violet-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              />
            </FormField>
            <FormField label="Número da conta">
              <input
                type="text"
                value={accountNumber}
                onChange={(e) => setAccountNumber(e.target.value)}
                placeholder="12345-6"
                className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3.5 font-mono text-sm text-slate-900 focus:border-violet-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              />
            </FormField>
          </div>

          <FormField label="Chave Pix vinculada (opcional)">
            <input
              type="text"
              value={pixKey}
              onChange={(e) => setPixKey(e.target.value)}
              placeholder="CNPJ, e-mail, telefone ou chave aleatória"
              className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3.5 text-sm text-slate-900 focus:border-violet-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
            />
          </FormField>

          {!isEditing && (
            <div className="grid grid-cols-1 gap-4 rounded-xl border border-slate-200 bg-slate-50/70 p-4 sm:grid-cols-2 dark:border-slate-800 dark:bg-slate-950/60">
              <FormField
                label="Saldo inicial de abertura"
                hint="Gera lançamento de implantação no extrato desta conta."
              >
                <MoneyInput valueCents={initialBalanceCents} onChangeCents={setInitialBalanceCents} />
              </FormField>
              <FormField label="Data do saldo inicial">
                <DatePicker value={openingBalanceDate} onChange={setOpeningBalanceDate} />
              </FormField>
            </div>
          )}

          <FormField label="Observações">
            <textarea
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              className="w-full rounded-xl border border-slate-300 bg-white p-3 text-sm text-slate-900 focus:border-violet-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
            />
          </FormField>

          <div className="flex flex-wrap items-center gap-6">
            <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-200">
              <input
                type="checkbox"
                checked={isDefault}
                onChange={(e) => setIsDefault(e.target.checked)}
                className="rounded border-slate-300 text-violet-600"
              />
              Definir como conta padrão para baixas rápidas
            </label>
            {isEditing && (
              <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-200">
                <input
                  type="checkbox"
                  checked={active}
                  onChange={(e) => setActive(e.target.checked)}
                  className="rounded border-slate-300 text-violet-600"
                />
                Conta ativa para movimentações
              </label>
            )}
          </div>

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
              {saving ? 'Salvando...' : isEditing ? 'Salvar alterações' : 'Cadastrar conta'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
