import {
  FINANCE_ACCOUNT_TYPE_LABELS,
  formatBRL,
  generateXlsxBytes,
  todayIsoDateSP,
  type FinanceAccountType,
  type FinanceEntryKind,
  type FinancePaymentMethod,
} from '@zinc/shared';
import {Download, FileSpreadsheet, Plus, Trash2, Upload, Wallet, X} from 'lucide-react';
import {useState, type ChangeEvent, type FormEvent} from 'react';
import {apiFetch, ApiClientError} from '../../lib/api.js';
import {DatePicker, FormField, MoneyInput, useToast} from '../ui/index.js';
import type {
  FinanceAccountItem,
  FinanceCategoryItem,
  FinanceCostCenterItem,
  FinanceMetadataResponse,
} from './finance-types.js';

interface DraftOpeningAccount {
  key: string;
  accountId?: string;
  name: string;
  accountType: FinanceAccountType;
  bankName: string;
  initialBalanceCents: number;
  isDefault: boolean;
}

interface DraftOpeningEntry {
  key: string;
  kind: FinanceEntryKind;
  description: string;
  dueDate: string;
  amountCents: number;
  costCenterId: string;
  categoryId: string;
  paymentMethod: FinancePaymentMethod;
}

export function OpeningBalancesModal({
  open,
  metadata,
  onClose,
  onApplied,
}: {
  open: boolean;
  metadata: FinanceMetadataResponse;
  onClose: () => void;
  onApplied: () => void;
}) {
  const {showToast} = useToast();
  const [tab, setTab] = useState<'accounts' | 'titles'>('accounts');
  const [openingBalanceDate, setOpeningBalanceDate] = useState(
    metadata.openingBalanceDate ?? todayIsoDateSP(),
  );

  const [accounts, setAccounts] = useState<DraftOpeningAccount[]>(() =>
    metadata.accounts.length > 0
      ? metadata.accounts.map((a: FinanceAccountItem) => ({
          key: a.id,
          accountId: a.id,
          name: a.name,
          accountType: a.accountType,
          bankName: a.bankName ?? '',
          initialBalanceCents: a.initialBalanceCents,
          isDefault: a.isDefault,
        }))
      : [
          {
            key: 'new-1',
            name: 'Gaveta Caixa PDV 01',
            accountType: 'POS_DRAWER',
            bankName: '',
            initialBalanceCents: 0,
            isDefault: true,
          },
          {
            key: 'new-2',
            name: 'Conta Bancária Principal',
            accountType: 'BANK',
            bankName: '',
            initialBalanceCents: 0,
            isDefault: false,
          },
        ],
  );

  const [openEntries, setOpenEntries] = useState<DraftOpeningEntry[]>([]);
  const [saving, setSaving] = useState(false);
  const [importing, setImporting] = useState(false);

  if (!open) return null;

  const addAccountRow = () => {
    setAccounts((prev) => [
      ...prev,
      {
        key: `acc-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        name: '',
        accountType: 'BANK',
        bankName: '',
        initialBalanceCents: 0,
        isDefault: prev.length === 0,
      },
    ]);
  };

  const addOpenEntryRow = (kind: FinanceEntryKind) => {
    setOpenEntries((prev) => [
      ...prev,
      {
        key: `ent-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        kind,
        description: '',
        dueDate: openingBalanceDate,
        amountCents: 0,
        costCenterId: metadata.costCenters[0]?.id ?? '',
        categoryId: '',
        paymentMethod: 'BOLETO',
      },
    ]);
  };

  const handleDownloadTemplate = () => {
    const headers = [
      'Tipo',
      'Descricao',
      'Vencimento',
      'Valor',
      'Cliente_Fornecedor',
      'Centro_de_Custo',
      'Categoria',
      'Observacao',
    ];
    const sampleRows = [
      [
        'RECEBER',
        'Locação festa 15 anos (saldo restante)',
        openingBalanceDate,
        '450,00',
        'Maria Oliveira',
        'Locações',
        '1.02',
        'Título trazido da implantação',
      ],
      [
        'PAGAR',
        'Parcela fornecedor de balões',
        openingBalanceDate,
        '280,00',
        'Atacado Festas',
        'Vendas Loja',
        '2.01',
        'Boleto em aberto',
      ],
    ];
    const bytes = generateXlsxBytes('SaldosIniciais', headers, sampleRows);
    const blob = new Blob([bytes.buffer as ArrayBuffer], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'modelo-saldos-iniciais-zinc.xlsx';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  };

  const handleImportFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setImporting(true);
    try {
      const isXlsx = file.name.toLowerCase().endsWith('.xlsx');
      if (isXlsx) {
        const buf = await file.arrayBuffer();
        const base64 = btoa(
          new Uint8Array(buf).reduce((acc, byte) => acc + String.fromCharCode(byte), ''),
        );
        const res = await apiFetch<{createdCount: number; warnings: string[]}>(
          '/api/v1/finance/installments/import',
          {
            method: 'POST',
            body: {fileBase64: base64, fileName: file.name, defaultKind: 'RECEIVABLE'},
          },
        );
        showToast({
          title: `${res.createdCount} título(s) importado(s)`,
          description:
            res.warnings.length > 0 ? `${res.warnings.length} aviso(s) na leitura.` : undefined,
          tone: 'success',
        });
      } else {
        const text = await file.text();
        const res = await apiFetch<{createdCount: number; warnings: string[]}>(
          '/api/v1/finance/installments/import',
          {
            method: 'POST',
            body: {rawText: text, fileName: file.name, defaultKind: 'RECEIVABLE'},
          },
        );
        showToast({
          title: `${res.createdCount} título(s) importado(s)`,
          description:
            res.warnings.length > 0 ? `${res.warnings.length} aviso(s) na leitura.` : undefined,
          tone: 'success',
        });
      }
      onApplied();
    } catch (err) {
      showToast({
        title: 'Erro ao importar planilha',
        description: err instanceof ApiClientError ? err.message : 'Verifique o arquivo enviado.',
        tone: 'error',
      });
    } finally {
      setImporting(false);
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const validAccounts = accounts.filter((a) => a.name.trim().length >= 2);
    const validEntries = openEntries.filter((ent) => ent.description.trim() && ent.amountCents > 0);

    if (validAccounts.length === 0 && validEntries.length === 0) {
      showToast({
        title: 'Preencha ao menos uma conta ou título',
        tone: 'warning',
      });
      return;
    }

    setSaving(true);
    try {
      await apiFetch('/api/v1/finance/opening-balances', {
        method: 'POST',
        body: {
          openingBalanceDate,
          accounts: validAccounts.map((a) => ({
            accountId: a.accountId ?? null,
            name: a.name.trim(),
            accountType: a.accountType,
            bankName: a.bankName.trim() || null,
            initialBalanceCents: a.initialBalanceCents,
            isDefault: a.isDefault,
          })),
          openEntries: validEntries.map((ent) => ({
            kind: ent.kind,
            description: ent.description.trim(),
            dueDate: ent.dueDate,
            amountCents: ent.amountCents,
            costCenterId: ent.costCenterId || null,
            categoryId: ent.categoryId || null,
            paymentMethod: ent.paymentMethod,
          })),
        },
      });
      showToast({
        title: 'Saldos iniciais aplicados',
        description: `Implantação gravada com data de corte em ${openingBalanceDate}.`,
        tone: 'success',
      });
      onApplied();
      onClose();
    } catch (err) {
      showToast({
        title: 'Erro na implantação financeira',
        description: err instanceof ApiClientError ? err.message : 'Verifique os valores informados.',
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
      aria-label="Saldos iniciais e implantação financeira"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
    >
      <div className="flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4 dark:border-slate-800">
          <div className="flex items-center gap-2.5">
            <Wallet className="h-5 w-5 text-violet-600 dark:text-violet-400" />
            <div>
              <h2 className="text-base font-bold text-slate-900 dark:text-white">
                Saldos iniciais e implantação financeira
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Defina a data de corte da ZiNC Decorações & Festas, saldos em contas e títulos já
                existentes em aberto.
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

        <form onSubmit={(e) => void handleSubmit(e)} className="flex flex-1 flex-col overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 bg-slate-50/70 px-6 py-3 dark:border-slate-800 dark:bg-slate-950/50">
            <div className="inline-flex rounded-xl border border-slate-200 bg-white p-1 dark:border-slate-800 dark:bg-slate-900">
              <button
                type="button"
                onClick={() => setTab('accounts')}
                className={`min-h-[36px] rounded-lg px-3.5 text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                  tab === 'accounts'
                    ? 'bg-violet-600 text-white'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
                }`}
              >
                1. Contas e Caixas ({accounts.length})
              </button>
              <button
                type="button"
                onClick={() => setTab('titles')}
                className={`min-h-[36px] rounded-lg px-3.5 text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                  tab === 'titles'
                    ? 'bg-violet-600 text-white'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
                }`}
              >
                2. Títulos em Aberto ({openEntries.length})
              </button>
            </div>

            <div className="w-full sm:w-56">
              <FormField label="Data de corte da implantação">
                <DatePicker value={openingBalanceDate} onChange={setOpeningBalanceDate} />
              </FormField>
            </div>
          </div>

          <div className="flex-1 space-y-4 overflow-y-auto p-6">
            {tab === 'accounts' ? (
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs text-slate-600 dark:text-slate-300">
                    Informe quanto há hoje em cada conta bancária, gaveta de caixa ou carteira digital.
                  </p>
                  <button
                    type="button"
                    onClick={addAccountRow}
                    className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Adicionar conta
                  </button>
                </div>

                {accounts.map((acc, idx) => (
                  <div
                    key={acc.key}
                    className="grid grid-cols-1 gap-3 rounded-xl border border-slate-200 p-4 sm:grid-cols-[1.2fr_1fr_1fr_auto] dark:border-slate-800"
                  >
                    <FormField label="Nome da conta / caixa" required>
                      <input
                        type="text"
                        value={acc.name}
                        onChange={(e) =>
                          setAccounts((prev) =>
                            prev.map((item, i) => (i === idx ? {...item, name: e.target.value} : item)),
                          )
                        }
                        placeholder="Ex.: Gaveta PDV, Conta Itaú..."
                        className="min-h-[42px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-violet-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                      />
                    </FormField>

                    <FormField label="Tipo">
                      <select
                        value={acc.accountType}
                        onChange={(e) =>
                          setAccounts((prev) =>
                            prev.map((item, i) =>
                              i === idx
                                ? {...item, accountType: e.target.value as FinanceAccountType}
                                : item,
                            ),
                          )
                        }
                        className="min-h-[42px] w-full rounded-xl border border-slate-300 bg-white px-2.5 text-sm text-slate-900 focus:border-violet-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                      >
                        {(Object.keys(FINANCE_ACCOUNT_TYPE_LABELS) as FinanceAccountType[]).map(
                          (k) => (
                            <option key={k} value={k}>
                              {FINANCE_ACCOUNT_TYPE_LABELS[k]}
                            </option>
                          ),
                        )}
                      </select>
                    </FormField>

                    <FormField label="Saldo inicial na data de corte">
                      <MoneyInput
                        valueCents={acc.initialBalanceCents}
                        onChangeCents={(val) =>
                          setAccounts((prev) =>
                            prev.map((item, i) =>
                              i === idx ? {...item, initialBalanceCents: val} : item,
                            ),
                          )
                        }
                      />
                    </FormField>

                    <div className="flex items-end justify-between gap-2 sm:justify-end">
                      <label className="inline-flex min-h-[42px] cursor-pointer items-center gap-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 whitespace-nowrap">
                        <input
                          type="radio"
                          name="default-opening-account"
                          checked={acc.isDefault}
                          onChange={() =>
                            setAccounts((prev) =>
                              prev.map((item, i) => ({...item, isDefault: i === idx})),
                            )
                          }
                        />
                        Padrão
                      </label>
                      {!acc.accountId && accounts.length > 1 && (
                        <button
                          type="button"
                          onClick={() => setAccounts((prev) => prev.filter((_, i) => i !== idx))}
                          aria-label="Remover linha"
                          className="inline-flex h-[42px] w-[42px] items-center justify-center rounded-xl border border-rose-200 text-rose-600 hover:bg-rose-50 dark:border-rose-900 dark:text-rose-400 cursor-pointer"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      )}
                    </div>
                  </div>
                ))}

                <div className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-xs dark:border-slate-800 dark:bg-slate-950/60">
                  <span className="text-slate-600 dark:text-slate-300">
                    Total consolidado de implantação:{' '}
                  </span>
                  <span className="font-mono font-bold tabular-nums text-slate-900 dark:text-white">
                    {formatBRL(accounts.reduce((sum, a) => sum + a.initialBalanceCents, 0))}
                  </span>
                </div>
              </div>
            ) : (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-dashed border-violet-300 bg-violet-50/40 p-4 dark:border-violet-800 dark:bg-violet-950/20">
                  <div className="flex items-center gap-2.5 text-xs text-slate-700 dark:text-slate-300">
                    <FileSpreadsheet className="h-4 w-4 shrink-0 text-violet-600 dark:text-violet-400" />
                    <span>
                      Importe títulos em aberto via planilha (.xlsx ou .csv) ou adicione manualmente
                      abaixo.
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={handleDownloadTemplate}
                      className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 cursor-pointer whitespace-nowrap"
                    >
                      <Download className="h-3.5 w-3.5" />
                      Modelo .xlsx
                    </button>
                    <label className="inline-flex min-h-[38px] cursor-pointer items-center gap-1.5 rounded-xl bg-violet-600 px-3 text-xs font-semibold text-white hover:bg-violet-700 whitespace-nowrap">
                      <Upload className="h-3.5 w-3.5" />
                      {importing ? 'Importando...' : 'Importar CSV / XLSX'}
                      <input
                        type="file"
                        accept=".csv,.xlsx"
                        disabled={importing}
                        onChange={(e) => void handleImportFile(e)}
                        className="hidden"
                      />
                    </label>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => addOpenEntryRow('RECEIVABLE')}
                    className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50/70 px-3 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-300 cursor-pointer whitespace-nowrap"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    A receber em aberto
                  </button>
                  <button
                    type="button"
                    onClick={() => addOpenEntryRow('PAYABLE')}
                    className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50/70 px-3 text-xs font-semibold text-rose-800 hover:bg-rose-100 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-300 cursor-pointer whitespace-nowrap"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    A pagar em aberto
                  </button>
                </div>

                {openEntries.length === 0 ? (
                  <p className="rounded-xl border border-slate-200 p-4 text-center text-xs text-slate-500 dark:border-slate-800 dark:text-slate-400">
                    Nenhum título em aberto adicionado manualmente nesta tela.
                  </p>
                ) : (
                  <div className="space-y-3">
                    {openEntries.map((ent, idx) => (
                      <div
                        key={ent.key}
                        className="grid grid-cols-1 gap-3 rounded-xl border border-slate-200 p-4 sm:grid-cols-[130px_1.5fr_150px_140px_auto] dark:border-slate-800"
                      >
                        <FormField label="Tipo">
                          <select
                            value={ent.kind}
                            onChange={(e) =>
                              setOpenEntries((prev) =>
                                prev.map((it, i) =>
                                  i === idx ? {...it, kind: e.target.value as FinanceEntryKind} : it,
                                ),
                              )
                            }
                            className="min-h-[40px] w-full rounded-xl border border-slate-300 bg-white px-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                          >
                            <option value="RECEIVABLE">A Receber</option>
                            <option value="PAYABLE">A Pagar</option>
                          </select>
                        </FormField>
                        <FormField label="Descrição" required>
                          <input
                            type="text"
                            value={ent.description}
                            onChange={(e) =>
                              setOpenEntries((prev) =>
                                prev.map((it, i) =>
                                  i === idx ? {...it, description: e.target.value} : it,
                                ),
                              )
                            }
                            placeholder="Ex.: Saldo festa Ana, Boleto fornecedor..."
                            className="min-h-[40px] w-full rounded-xl border border-slate-300 bg-white px-3 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                          />
                        </FormField>
                        <FormField label="Vencimento">
                          <DatePicker
                            value={ent.dueDate}
                            onChange={(val) =>
                              setOpenEntries((prev) =>
                                prev.map((it, i) => (i === idx ? {...it, dueDate: val} : it)),
                              )
                            }
                          />
                        </FormField>
                        <FormField label="Valor em aberto">
                          <MoneyInput
                            valueCents={ent.amountCents}
                            onChangeCents={(val) =>
                              setOpenEntries((prev) =>
                                prev.map((it, i) => (i === idx ? {...it, amountCents: val} : it)),
                              )
                            }
                          />
                        </FormField>
                        <div className="flex items-end gap-2">
                          <select
                            aria-label="Centro de custo"
                            value={ent.costCenterId}
                            onChange={(e) =>
                              setOpenEntries((prev) =>
                                prev.map((it, i) =>
                                  i === idx ? {...it, costCenterId: e.target.value} : it,
                                ),
                              )
                            }
                            className="min-h-[40px] max-w-[130px] rounded-xl border border-slate-300 bg-white px-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                          >
                            <option value="">Sem centro</option>
                            {metadata.costCenters.map((cc: FinanceCostCenterItem) => (
                              <option key={cc.id} value={cc.id}>
                                {cc.name}
                              </option>
                            ))}
                          </select>
                          <select
                            aria-label="Categoria"
                            value={ent.categoryId}
                            onChange={(e) =>
                              setOpenEntries((prev) =>
                                prev.map((it, i) =>
                                  i === idx ? {...it, categoryId: e.target.value} : it,
                                ),
                              )
                            }
                            className="hidden"
                          >
                            <option value="">Sem categoria</option>
                            {metadata.categories.map((c: FinanceCategoryItem) => (
                              <option key={c.id} value={c.id}>
                                {c.name}
                              </option>
                            ))}
                          </select>
                          <button
                            type="button"
                            onClick={() =>
                              setOpenEntries((prev) => prev.filter((_, i) => i !== idx))
                            }
                            aria-label="Remover título"
                            className="inline-flex h-[40px] w-[40px] items-center justify-center rounded-xl border border-rose-200 text-rose-600 hover:bg-rose-50 dark:border-rose-900 dark:text-rose-400 cursor-pointer"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="flex items-center justify-end gap-3 border-t border-slate-200 px-6 py-4 dark:border-slate-800">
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
              {saving ? 'Aplicando implantação...' : 'Salvar saldos iniciais'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
