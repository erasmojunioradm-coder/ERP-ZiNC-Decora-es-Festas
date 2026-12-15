import {
  normalizeCreditInstallmentFeesBps,
  TERMINAL_PROVIDER_LABELS,
  TERMINAL_PROVIDER_PRESETS,
  type PaymentTerminalProvider,
} from '@zinc/shared';
import {KeyRound, Sparkles, X} from 'lucide-react';
import {useEffect, useState} from 'react';
import {FormField, useToast} from '../ui/index.js';
import {apiFetch, ApiClientError} from '../../lib/api.js';
import type {PaymentTerminalItem, PaymentsBootstrapResponse} from './payments-types.js';

interface Props {
  open: boolean;
  editing: PaymentTerminalItem | null;
  accounts: PaymentsBootstrapResponse['accounts'];
  onClose: () => void;
  onSaved: () => void;
}

function bpsToPercentInput(bps: number): string {
  return (bps / 100).toFixed(2).replace('.', ',');
}

function percentInputToBps(raw: string, fallbackBps = 0): number {
  const normalized = raw.replace(/\./g, '').replace(',', '.').trim();
  const num = Number(normalized);
  if (!Number.isFinite(num) || num < 0) return fallbackBps;
  return Math.min(5000, Math.round(num * 100));
}

const PROVIDERS = Object.keys(TERMINAL_PROVIDER_LABELS) as PaymentTerminalProvider[];

export function PaymentTerminalModal({open, editing, accounts, onClose, onSaved}: Props) {
  const {showToast} = useToast();

  const [name, setName] = useState('');
  const [provider, setProvider] = useState<PaymentTerminalProvider>('SUMUP');
  const [serialNumber, setSerialNumber] = useState('');
  const [identifierCode, setIdentifierCode] = useState('');
  const [destinationAccountId, setDestinationAccountId] = useState('');
  const [debitRate, setDebitRate] = useState('1,90');
  const [credit1xRate, setCredit1xRate] = useState('4,60');
  const [installmentRates, setInstallmentRates] = useState<Record<string, string>>({});
  const [anticipationRate, setAnticipationRate] = useState('0,00');
  const [settlementDaysDebit, setSettlementDaysDebit] = useState('1');
  const [settlementDaysCredit, setSettlementDaysCredit] = useState('1');
  const [passFeeToCustomer, setPassFeeToCustomer] = useState(false);
  const [isDefault, setIsDefault] = useState(false);
  const [apiKey, setApiKey] = useState('');
  const [clearApiKey, setClearApiKey] = useState(false);
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const applyPreset = (selectedProvider: PaymentTerminalProvider, overwriteName = false) => {
    const preset = TERMINAL_PROVIDER_PRESETS[selectedProvider];
    setProvider(selectedProvider);
    if (overwriteName) {
      setName(preset.defaultName);
    }
    setDebitRate(bpsToPercentInput(preset.debitFeeBps));
    setCredit1xRate(bpsToPercentInput(preset.credit1xFeeBps));
    const table: Record<string, string> = {};
    for (let n = 2; n <= 12; n++) {
      table[String(n)] = bpsToPercentInput(preset.creditInstallmentFeesBps[String(n)] ?? preset.credit1xFeeBps);
    }
    setInstallmentRates(table);
    setAnticipationRate(bpsToPercentInput(preset.anticipationFeeBps));
    setSettlementDaysDebit(String(preset.settlementDaysDebit));
    setSettlementDaysCredit(String(preset.settlementDaysCredit));
    setNotes(preset.notes);
  };

  useEffect(() => {
    if (!open) return;
    if (editing) {
      setName(editing.name);
      setProvider(editing.provider);
      setSerialNumber(editing.serialNumber ?? '');
      setIdentifierCode(editing.identifierCode ?? '');
      setDestinationAccountId(editing.destinationAccountId ?? '');
      setDebitRate(bpsToPercentInput(editing.debitFeeBps));
      setCredit1xRate(bpsToPercentInput(editing.credit1xFeeBps));
      const normalized = normalizeCreditInstallmentFeesBps(
        editing.creditInstallmentFeesBps,
        editing.credit1xFeeBps,
      );
      const table: Record<string, string> = {};
      for (let n = 2; n <= 12; n++) {
        table[String(n)] = bpsToPercentInput(normalized[String(n)] ?? editing.credit1xFeeBps);
      }
      setInstallmentRates(table);
      setAnticipationRate(bpsToPercentInput(editing.anticipationFeeBps));
      setSettlementDaysDebit(String(editing.settlementDaysDebit));
      setSettlementDaysCredit(String(editing.settlementDaysCredit));
      setPassFeeToCustomer(editing.passFeeToCustomer);
      setIsDefault(editing.isDefault);
      setApiKey('');
      setClearApiKey(false);
      setNotes(editing.notes ?? '');
    } else {
      applyPreset('SUMUP', true);
      const defaultAccount = accounts.find((a) => a.isDefault) ?? accounts[0];
      setSerialNumber('');
      setIdentifierCode('');
      setDestinationAccountId(defaultAccount?.id ?? '');
      setPassFeeToCustomer(false);
      setIsDefault(false);
      setApiKey('');
      setClearApiKey(false);
    }
  }, [open, editing, accounts]);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (name.trim().length < 2) {
      showToast({
        title: 'Informe o nome da maquininha',
        description: 'Use um apelido curto para identificar no balcão do PDV.',
        tone: 'warning',
      });
      return;
    }

    const debitFeeBps = percentInputToBps(debitRate, 190);
    const credit1xFeeBps = percentInputToBps(credit1xRate, 460);
    const creditInstallmentFeesBps: Record<string, number> = {};
    for (let n = 2; n <= 12; n++) {
      creditInstallmentFeesBps[String(n)] = percentInputToBps(
        installmentRates[String(n)] ?? '',
        credit1xFeeBps,
      );
    }

    const payload = {
      name: name.trim(),
      provider,
      serialNumber: serialNumber.trim() || null,
      identifierCode: identifierCode.trim() || null,
      destinationAccountId: destinationAccountId || null,
      debitFeeBps,
      credit1xFeeBps,
      creditInstallmentFeesBps,
      anticipationFeeBps: percentInputToBps(anticipationRate, 0),
      settlementDaysDebit: Math.max(0, Math.min(60, Number(settlementDaysDebit) || 0)),
      settlementDaysCredit: Math.max(0, Math.min(90, Number(settlementDaysCredit) || 0)),
      passFeeToCustomer,
      isDefault,
      notes: notes.trim() || null,
      ...(apiKey.trim() ? {apiKey: apiKey.trim()} : {}),
      ...(editing && clearApiKey ? {clearApiKey: true} : {}),
    };

    setSubmitting(true);
    try {
      if (editing) {
        await apiFetch(`/api/v1/payments/terminals/${editing.id}`, {
          method: 'PATCH',
          body: payload,
        });
        showToast({title: 'Maquininha atualizada', tone: 'success'});
      } else {
        await apiFetch('/api/v1/payments/terminals', {
          method: 'POST',
          body: payload,
        });
        showToast({title: 'Maquininha cadastrada', tone: 'success'});
      }
      onSaved();
      onClose();
    } catch (err) {
      const msg = err instanceof ApiClientError ? err.message : 'Erro ao salvar maquininha.';
      showToast({title: 'Não foi possível salvar', description: msg, tone: 'error'});
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={editing ? 'Editar Maquininha' : 'Nova Maquininha'}
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        className="flex max-h-[92vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="flex items-center justify-between border-b border-slate-200 px-6 py-4 dark:border-slate-800">
          <div>
            <h2 className="text-lg font-bold text-slate-900 dark:text-white">
              {editing ? `Editar Maquininha · ${editing.name}` : 'Nova Maquininha / Adquirente'}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Presets SumUp e outras operadoras com tabela MDR de débito e crédito de 1x a 12x.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar janela"
            className="rounded-xl p-2 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </header>

        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto px-6 py-5 space-y-5">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <FormField label="Operadora / Adquirente" required>
              <div className="flex gap-2">
                <select
                  value={provider}
                  onChange={(e) => {
                    const next = e.target.value as PaymentTerminalProvider;
                    if (!editing) {
                      applyPreset(next, true);
                    } else {
                      setProvider(next);
                    }
                  }}
                  className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-violet-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                >
                  {PROVIDERS.map((p) => (
                    <option key={p} value={p}>
                      {TERMINAL_PROVIDER_LABELS[p]}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => applyPreset(provider, false)}
                  title="Aplicar taxas padrão desta operadora"
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-slate-300 px-3 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Sparkles className="h-3.5 w-3.5 text-violet-600 dark:text-violet-400" />
                  <span>Aplicar Preset</span>
                </button>
              </div>
            </FormField>

            <FormField label="Nome / Apelido no Balcão" required>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Ex.: SumUp Balcão Principal"
                className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3.5 text-sm text-slate-900 focus:border-violet-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              />
            </FormField>

            <FormField label="Conta de Destino (Financeiro)">
              <select
                value={destinationAccountId}
                onChange={(e) => setDestinationAccountId(e.target.value)}
                className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-violet-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              >
                <option value="">Usar conta padrão da loja</option>
                {accounts.map((acc) => (
                  <option key={acc.id} value={acc.id}>
                    {acc.name}
                  </option>
                ))}
              </select>
            </FormField>

            <div className="grid grid-cols-2 gap-3">
              <FormField label="Número de Série">
                <input
                  type="text"
                  value={serialNumber}
                  onChange={(e) => setSerialNumber(e.target.value)}
                  placeholder="Opcional"
                  className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 font-mono text-sm text-slate-900 focus:border-violet-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                />
              </FormField>
              <FormField label="Código Terminal / TID">
                <input
                  type="text"
                  value={identifierCode}
                  onChange={(e) => setIdentifierCode(e.target.value)}
                  placeholder="Opcional"
                  className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 font-mono text-sm text-slate-900 focus:border-violet-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                />
              </FormField>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
            <FormField label="Débito (%)">
              <input
                type="text"
                inputMode="decimal"
                value={debitRate}
                onChange={(e) => setDebitRate(e.target.value)}
                className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 font-mono text-sm tabular-nums text-slate-900 focus:border-violet-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              />
            </FormField>
            <FormField label="Crédito 1x (%)">
              <input
                type="text"
                inputMode="decimal"
                value={credit1xRate}
                onChange={(e) => setCredit1xRate(e.target.value)}
                className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 font-mono text-sm tabular-nums text-slate-900 focus:border-violet-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              />
            </FormField>
            <FormField label="Antecipação (%)">
              <input
                type="text"
                inputMode="decimal"
                value={anticipationRate}
                onChange={(e) => setAnticipationRate(e.target.value)}
                className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 font-mono text-sm tabular-nums text-slate-900 focus:border-violet-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              />
            </FormField>
            <FormField label="Prazo Débito (D+)">
              <input
                type="number"
                min={0}
                max={60}
                value={settlementDaysDebit}
                onChange={(e) => setSettlementDaysDebit(e.target.value)}
                className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 font-mono text-sm tabular-nums text-slate-900 focus:border-violet-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              />
            </FormField>
            <FormField label="Prazo Crédito (D+)">
              <input
                type="number"
                min={0}
                max={90}
                value={settlementDaysCredit}
                onChange={(e) => setSettlementDaysCredit(e.target.value)}
                className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 font-mono text-sm tabular-nums text-slate-900 focus:border-violet-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              />
            </FormField>
          </div>

          <div className="space-y-2 border-t border-slate-200 pt-4 dark:border-slate-800">
            <p className="text-xs font-semibold text-slate-700 dark:text-slate-200">
              Tabela de Taxas Parceladas — Crédito 2x a 12x (%)
            </p>
            <div className="grid grid-cols-3 gap-2.5 sm:grid-cols-6">
              {Array.from({length: 11}, (_, idx) => String(idx + 2)).map((instKey) => (
                <label key={instKey} className="space-y-1">
                  <span className="block font-mono text-[11px] font-medium text-slate-500 dark:text-slate-400">
                    {instKey}x
                  </span>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={installmentRates[instKey] ?? ''}
                    onChange={(e) =>
                      setInstallmentRates((prev) => ({...prev, [instKey]: e.target.value}))
                    }
                    className="min-h-[38px] w-full rounded-lg border border-slate-300 bg-white px-2.5 font-mono text-xs tabular-nums text-slate-900 focus:border-violet-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                  />
                </label>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 border-t border-slate-200 pt-4 sm:grid-cols-2 dark:border-slate-800">
            <FormField
              label="Token / Chave API da Operadora (opcional)"
              hint={
                editing?.hasApiKey
                  ? `Chave criptografada salva (final ${editing.apiKeyLast4 ?? '****'}). Deixe vazio para manter.`
                  : 'Armazenada com criptografia AES-256-GCM local; nunca reexibida em tela.'
              }
            >
              <div className="relative">
                <KeyRound className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  type="password"
                  value={apiKey}
                  onChange={(e) => {
                    setApiKey(e.target.value);
                    setClearApiKey(false);
                  }}
                  placeholder={editing?.hasApiKey ? '•••••••••••• (salva)' : 'Cole o token API se desejar'}
                  className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white pl-9 pr-3.5 font-mono text-xs text-slate-900 focus:border-violet-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                />
              </div>
              {editing?.hasApiKey && (
                <label className="mt-1.5 inline-flex items-center gap-2 text-xs text-rose-600 dark:text-rose-400 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={clearApiKey}
                    onChange={(e) => setClearApiKey(e.target.checked)}
                    className="h-4 w-4 rounded border-slate-300"
                  />
                  <span>Remover chave API salva</span>
                </label>
              )}
            </FormField>

            <FormField label="Observações Contratuais">
              <textarea
                rows={2}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Ex.: Plano SumUp Top D+1, taxa negociada em 01/2026"
                className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-violet-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              />
            </FormField>
          </div>

          <div className="flex flex-wrap items-center gap-6 border-t border-slate-200 pt-4 dark:border-slate-800">
            <label className="inline-flex items-center gap-2.5 text-sm font-medium text-slate-700 dark:text-slate-200 cursor-pointer">
              <input
                type="checkbox"
                checked={passFeeToCustomer}
                onChange={(e) => setPassFeeToCustomer(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-violet-600"
              />
              <span>Repassar taxa da maquininha ao cliente por padrão</span>
            </label>

            <label className="inline-flex items-center gap-2.5 text-sm font-medium text-slate-700 dark:text-slate-200 cursor-pointer">
              <input
                type="checkbox"
                checked={isDefault}
                onChange={(e) => setIsDefault(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-violet-600"
              />
              <span>Definir como maquininha padrão do PDV</span>
            </label>
          </div>
        </form>

        <footer className="flex items-center justify-end gap-3 border-t border-slate-200 bg-slate-50 px-6 py-4 dark:border-slate-800 dark:bg-slate-950">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
          >
            Cancelar
          </button>
          <button
            type="button"
            disabled={submitting}
            onClick={handleSubmit}
            className="min-h-[44px] rounded-xl bg-violet-600 px-5 py-2 text-sm font-semibold text-white hover:bg-violet-700 disabled:opacity-60 whitespace-nowrap shrink-0 cursor-pointer"
          >
            {submitting ? 'Salvando...' : editing ? 'Salvar Alterações' : 'Cadastrar Maquininha'}
          </button>
        </footer>
      </div>
    </div>
  );
}
