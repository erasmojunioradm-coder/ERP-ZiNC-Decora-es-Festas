import {
  FISCAL_MODEL_LABELS,
  formatBRL,
  type FiscalDocumentModel,
} from '@zinc/shared';
import {Plus, Trash2, X} from 'lucide-react';
import {useEffect, useMemo, useState} from 'react';
import {FormField, MoneyInput, useToast} from '../ui/index.js';
import {apiFetch, ApiClientError} from '../../lib/api.js';
import type {FiscalConfigItem, PaymentsBootstrapResponse} from './payments-types.js';

interface Props {
  open: boolean;
  fiscalConfig: FiscalConfigItem;
  customers: PaymentsBootstrapResponse['customers'];
  recentPosSales: PaymentsBootstrapResponse['recentPosSales'];
  onClose: () => void;
  onIssued: () => void;
}

interface DraftLineItem {
  code: string;
  name: string;
  ncm: string;
  cfop: string;
  unit: string;
  quantity: number;
  unitPriceCents: number;
}

export function FiscalDocumentModal({
  open,
  fiscalConfig,
  customers,
  recentPosSales,
  onClose,
  onIssued,
}: Props) {
  const {showToast} = useToast();

  const [sourceMode, setSourceMode] = useState<'POS_SALE' | 'STANDALONE'>('POS_SALE');
  const [model, setModel] = useState<FiscalDocumentModel>(fiscalConfig.defaultModel);
  const [posSaleId, setPosSaleId] = useState('');
  const [customerId, setCustomerId] = useState('');
  const [customerName, setCustomerName] = useState('');
  const [customerDocument, setCustomerDocument] = useState('');
  const [natureOfOperation, setNatureOfOperation] = useState(fiscalConfig.natureOfOperation);
  const [paymentSummaryLabel, setPaymentSummaryLabel] = useState('PIX / BALCÃO');
  const [globalDiscountCents, setGlobalDiscountCents] = useState(0);
  const [items, setItems] = useState<DraftLineItem[]>([
    {
      code: 'ITEM-001',
      name: 'Kit Decoração / Festa ZiNC',
      ncm: fiscalConfig.defaultNcm,
      cfop: fiscalConfig.defaultCfopSale,
      unit: 'UN',
      quantity: 1,
      unitPriceCents: 15000,
    },
  ]);
  const [submitting, setSubmitting] = useState(false);

  const eligibleSales = useMemo(
    () => recentPosSales.filter((s) => !s.activeFiscalDocCode),
    [recentPosSales],
  );

  useEffect(() => {
    if (!open) return;
    setModel(fiscalConfig.defaultModel);
    setNatureOfOperation(fiscalConfig.natureOfOperation);
    setGlobalDiscountCents(0);
    setCustomerId('');
    setCustomerName('');
    setCustomerDocument('');
    setPaymentSummaryLabel('PIX / BALCÃO');
    if (eligibleSales.length > 0) {
      setSourceMode('POS_SALE');
      setPosSaleId(eligibleSales[0]!.id);
    } else {
      setSourceMode('STANDALONE');
      setPosSaleId('');
    }
    setItems([
      {
        code: 'ITEM-001',
        name: 'Artigos de Festa / Serviço de Decoração',
        ncm: fiscalConfig.defaultNcm,
        cfop: fiscalConfig.defaultCfopSale,
        unit: 'UN',
        quantity: 1,
        unitPriceCents: 15000,
      },
    ]);
  }, [open, fiscalConfig, eligibleSales]);

  if (!open) return null;

  const standaloneTotal = Math.max(
    0,
    items.reduce((s, item) => s + item.quantity * item.unitPriceCents, 0) - globalDiscountCents,
  );

  const handleSelectCustomer = (nextId: string) => {
    setCustomerId(nextId);
    const found = customers.find((c) => c.id === nextId);
    if (found) {
      setCustomerName(found.name);
      setCustomerDocument(found.document ?? '');
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (sourceMode === 'POS_SALE' && !posSaleId) {
      showToast({title: 'Selecione uma venda do PDV', tone: 'warning'});
      return;
    }
    if (sourceMode === 'STANDALONE' && items.some((i) => !i.name.trim() || i.quantity < 1)) {
      showToast({title: 'Preencha todos os itens da nota', tone: 'warning'});
      return;
    }

    setSubmitting(true);
    try {
      const payload =
        sourceMode === 'POS_SALE'
          ? {
              model,
              posSaleId,
              natureOfOperation: natureOfOperation.trim() || undefined,
            }
          : {
              model,
              customerId: customerId || null,
              customerName: customerName.trim() || null,
              customerDocument: customerDocument.trim() || null,
              natureOfOperation: natureOfOperation.trim() || undefined,
              paymentSummaryLabel: paymentSummaryLabel.trim() || 'DINHEIRO',
              globalDiscountCents,
              items: items.map((i) => ({
                code: i.code.trim() || 'ITEM',
                name: i.name.trim(),
                ncm: i.ncm.trim() || fiscalConfig.defaultNcm,
                cfop: i.cfop.trim() || fiscalConfig.defaultCfopSale,
                csosn: fiscalConfig.defaultCsosn,
                unit: i.unit.trim() || 'UN',
                quantity: i.quantity,
                unitPriceCents: i.unitPriceCents,
                discountCents: 0,
              })),
            };

      const res = await apiFetch<{document: {code: string; documentNumber: number}}>(
        '/api/v1/fiscal/documents',
        {
          method: 'POST',
          body: payload,
        },
      );
      showToast({
        title: `Documento ${res.document.code} emitido`,
        description: `Nº ${res.document.documentNumber} gravado com XML e Chave de Acesso de 44 dígitos.`,
        tone: 'success',
      });
      onIssued();
      onClose();
    } catch (err) {
      const msg = err instanceof ApiClientError ? err.message : 'Erro ao emitir documento fiscal.';
      showToast({title: 'Falha na emissão fiscal', description: msg, tone: 'error'});
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Emitir Documento Fiscal"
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
              Emitir Documento Fiscal (NFC-e / NF-e / NFS-e)
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Ambiente ativo:{' '}
              {fiscalConfig.environment === 'PRODUCTION' ? 'Produção Oficial' : 'Homologação (Teste)'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar"
            className="rounded-xl p-2 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </header>

        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto px-6 py-5 space-y-5">
          <div className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-slate-100/70 p-1 dark:border-slate-800 dark:bg-slate-950">
            <button
              type="button"
              onClick={() => setSourceMode('POS_SALE')}
              className={`min-h-[38px] flex-1 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                sourceMode === 'POS_SALE'
                  ? 'bg-white text-violet-700 shadow-sm dark:bg-slate-900 dark:text-violet-300'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400'
              }`}
            >
              A partir de Venda do PDV ({eligibleSales.length})
            </button>
            <button
              type="button"
              onClick={() => setSourceMode('STANDALONE')}
              className={`min-h-[38px] flex-1 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                sourceMode === 'STANDALONE'
                  ? 'bg-white text-violet-700 shadow-sm dark:bg-slate-900 dark:text-violet-300'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400'
              }`}
            >
              Emissão Avulsa / Serviços
            </button>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <FormField label="Modelo Fiscal" required>
              <select
                value={model}
                onChange={(e) => setModel(e.target.value as FiscalDocumentModel)}
                className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-violet-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              >
                <option value="NFCE">{FISCAL_MODEL_LABELS.NFCE}</option>
                <option value="NFE">{FISCAL_MODEL_LABELS.NFE}</option>
                <option value="NFSE">{FISCAL_MODEL_LABELS.NFSE}</option>
              </select>
            </FormField>

            <FormField label="Natureza da Operação">
              <input
                type="text"
                value={natureOfOperation}
                onChange={(e) => setNatureOfOperation(e.target.value)}
                className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3.5 text-sm text-slate-900 focus:border-violet-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              />
            </FormField>
          </div>

          {sourceMode === 'POS_SALE' ? (
            <FormField
              label="Selecione a Venda do PDV"
              required
              hint="Vendas que ainda não possuem documento fiscal ativo."
            >
              {eligibleSales.length === 0 ? (
                <p className="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-3 text-xs text-slate-600 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-400">
                  Todas as vendas recentes do PDV já possuem documento fiscal emitido. Use a opção
                  &ldquo;Emissão Avulsa / Serviços&rdquo; acima para emitir uma nota manual.
                </p>
              ) : (
                <select
                  value={posSaleId}
                  onChange={(e) => setPosSaleId(e.target.value)}
                  className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-violet-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                >
                  {eligibleSales.map((sale) => (
                    <option key={sale.id} value={sale.id}>
                      {sale.code} · {sale.customerName || 'Consumidor Final'} ·{' '}
                      {formatBRL(sale.totalCents)}
                    </option>
                  ))}
                </select>
              )}
            </FormField>
          ) : (
            <div className="space-y-4">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <FormField label="Cliente Cadastrado">
                  <select
                    value={customerId}
                    onChange={(e) => handleSelectCustomer(e.target.value)}
                    className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-violet-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                  >
                    <option value="">Consumidor Final</option>
                    {customers.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </FormField>
                <FormField label="Nome / Razão Social">
                  <input
                    type="text"
                    value={customerName}
                    onChange={(e) => setCustomerName(e.target.value)}
                    placeholder="CONSUMIDOR FINAL"
                    className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3.5 text-sm text-slate-900 focus:border-violet-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                  />
                </FormField>
                <FormField label="CPF / CNPJ Destinatário">
                  <input
                    type="text"
                    value={customerDocument}
                    onChange={(e) => setCustomerDocument(e.target.value)}
                    placeholder="Opcional"
                    className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3.5 font-mono text-sm text-slate-900 focus:border-violet-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                  />
                </FormField>
              </div>

              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <p className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                    Itens / Serviços da Nota
                  </p>
                  <button
                    type="button"
                    onClick={() =>
                      setItems((prev) => [
                        ...prev,
                        {
                          code: `ITEM-00${prev.length + 1}`,
                          name: '',
                          ncm: fiscalConfig.defaultNcm,
                          cfop: fiscalConfig.defaultCfopSale,
                          unit: 'UN',
                          quantity: 1,
                          unitPriceCents: 0,
                        },
                      ])
                    }
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-300 px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>Adicionar Item</span>
                  </button>
                </div>

                {items.map((item, idx) => (
                  <div
                    key={idx}
                    className="grid grid-cols-1 gap-2 rounded-xl border border-slate-200 p-3 sm:grid-cols-12 dark:border-slate-800"
                  >
                    <div className="sm:col-span-5">
                      <input
                        type="text"
                        value={item.name}
                        onChange={(e) =>
                          setItems((prev) =>
                            prev.map((row, i) => (i === idx ? {...row, name: e.target.value} : row)),
                          )
                        }
                        placeholder="Descrição do produto ou serviço"
                        className="min-h-[40px] w-full rounded-lg border border-slate-300 bg-white px-3 text-xs text-slate-900 focus:border-violet-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <input
                        type="text"
                        value={item.ncm}
                        onChange={(e) =>
                          setItems((prev) =>
                            prev.map((row, i) => (i === idx ? {...row, ncm: e.target.value} : row)),
                          )
                        }
                        placeholder="NCM"
                        className="min-h-[40px] w-full rounded-lg border border-slate-300 bg-white px-2.5 font-mono text-xs text-slate-900 focus:border-violet-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                      />
                    </div>
                    <div className="sm:col-span-1">
                      <input
                        type="number"
                        min={1}
                        value={item.quantity}
                        onChange={(e) =>
                          setItems((prev) =>
                            prev.map((row, i) =>
                              i === idx ? {...row, quantity: Math.max(1, Number(e.target.value) || 1)} : row,
                            ),
                          )
                        }
                        className="min-h-[40px] w-full rounded-lg border border-slate-300 bg-white px-2 font-mono text-xs tabular-nums text-slate-900 focus:border-violet-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                      />
                    </div>
                    <div className="sm:col-span-3">
                      <MoneyInput
                        valueCents={item.unitPriceCents}
                        onChangeCents={(cents) =>
                          setItems((prev) =>
                            prev.map((row, i) => (i === idx ? {...row, unitPriceCents: cents} : row)),
                          )
                        }
                      />
                    </div>
                    <div className="flex items-center justify-end sm:col-span-1">
                      <button
                        type="button"
                        disabled={items.length === 1}
                        onClick={() => setItems((prev) => prev.filter((_, i) => i !== idx))}
                        aria-label="Remover item"
                        className="rounded-lg p-2 text-rose-500 hover:bg-rose-50 disabled:opacity-30 dark:hover:bg-rose-950/40 cursor-pointer"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <FormField label="Forma de Pagamento na Nota">
                  <input
                    type="text"
                    value={paymentSummaryLabel}
                    onChange={(e) => setPaymentSummaryLabel(e.target.value)}
                    className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3.5 text-sm text-slate-900 focus:border-violet-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                  />
                </FormField>
                <FormField label="Desconto Global">
                  <MoneyInput valueCents={globalDiscountCents} onChangeCents={setGlobalDiscountCents} />
                </FormField>
              </div>
            </div>
          )}
        </form>

        <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 bg-slate-50 px-6 py-4 dark:border-slate-800 dark:bg-slate-950">
          <div className="text-xs text-slate-600 dark:text-slate-300">
            {sourceMode === 'STANDALONE' ? (
              <span>
                Total da Nota:{' '}
                <strong className="font-mono text-sm tabular-nums text-slate-900 dark:text-white">
                  {formatBRL(standaloneTotal)}
                </strong>
              </span>
            ) : (
              <span>Os itens e tributos estimados serão importados diretamente da venda selecionada.</span>
            )}
          </div>
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[44px] rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="button"
              disabled={submitting || (sourceMode === 'POS_SALE' && eligibleSales.length === 0)}
              onClick={handleSubmit}
              className="min-h-[44px] rounded-xl bg-violet-600 px-5 py-2 text-sm font-semibold text-white hover:bg-violet-700 disabled:opacity-60 whitespace-nowrap shrink-0 cursor-pointer"
            >
              {submitting ? 'Emitindo...' : 'Gerar Documento Fiscal'}
            </button>
          </div>
        </footer>
      </div>
    </div>
  );
}
