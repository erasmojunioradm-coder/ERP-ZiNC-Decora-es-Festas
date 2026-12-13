import {
  FINANCE_PAYMENT_METHOD_LABELS,
  FIXED_ASSET_CATEGORY_LABELS,
  formatBRL,
  PURCHASE_CLASSIFICATION_META,
  todayIsoDateSP,
  type FinancePaymentMethod,
  type FixedAssetCategory,
  type PurchaseClassification,
} from '@zinc/shared';
import {Plus, Trash2, X} from 'lucide-react';
import {useEffect, useState, type FormEvent} from 'react';
import {DatePicker, FormField, MoneyInput, useToast} from '../ui/index.js';
import {apiFetch} from '../../lib/api.js';
import type {
  InventoryConsumableItem,
  InventoryProductItem,
  InventoryRentalModelItem,
} from './inventory-types.js';

export interface PurchaseItemDraft {
  key: string;
  classification: PurchaseClassification;
  productId: string;
  consumableId: string;
  rentalModelId: string;
  fixedAssetCategory: FixedAssetCategory;
  description: string;
  skuOrCode: string;
  unit: string;
  orderedQty: number;
  unitCostCents: number;
  targetLocation: string;
  lotCode: string;
  lotExpiresAt: string;
}

export interface PurchaseOrderInitialDraft {
  supplierId?: string;
  supplierName?: string;
  classification?: PurchaseClassification;
  nfeNumber?: string;
  nfeSeries?: string;
  nfeAccessKey?: string;
  orderDate?: string;
  items?: Array<Partial<PurchaseItemDraft>>;
}

interface PurchaseOrderModalProps {
  open: boolean;
  initialDraft?: PurchaseOrderInitialDraft | null;
  suppliers: Array<{id: string; name: string}>;
  products: InventoryProductItem[];
  consumables: InventoryConsumableItem[];
  rentalModels: InventoryRentalModelItem[];
  onClose: () => void;
  onSaved: () => void;
}

function makeEmptyLine(classification: PurchaseClassification): PurchaseItemDraft {
  return {
    key: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    classification,
    productId: '',
    consumableId: '',
    rentalModelId: '',
    fixedAssetCategory: 'OUTRO',
    description: '',
    skuOrCode: '',
    unit: 'UNIDADE',
    orderedQty: 1,
    unitCostCents: 0,
    targetLocation: 'Depósito Loja',
    lotCode: '',
    lotExpiresAt: '',
  };
}

export function PurchaseOrderModal({
  open,
  initialDraft,
  suppliers,
  products,
  consumables,
  rentalModels,
  onClose,
  onSaved,
}: PurchaseOrderModalProps) {
  const {showToast} = useToast();
  const [saving, setSaving] = useState(false);

  const [classification, setClassification] = useState<PurchaseClassification>('RESALE_PRODUCT');
  const [supplierId, setSupplierId] = useState('');
  const [supplierName, setSupplierName] = useState('');
  const [orderDate, setOrderDate] = useState(todayIsoDateSP());
  const [paymentMethod, setPaymentMethod] = useState<FinancePaymentMethod>('BOLETO');
  const [installmentCount, setInstallmentCount] = useState(1);
  const [firstDueDate, setFirstDueDate] = useState(todayIsoDateSP());
  const [nfeNumber, setNfeNumber] = useState('');
  const [nfeAccessKey, setNfeAccessKey] = useState('');
  const [receiveImmediately, setReceiveImmediately] = useState(false);
  const [notes, setNotes] = useState('');
  const [items, setItems] = useState<PurchaseItemDraft[]>([makeEmptyLine('RESALE_PRODUCT')]);

  useEffect(() => {
    if (!open) return;
    const baseCls = initialDraft?.classification ?? 'RESALE_PRODUCT';
    setClassification(baseCls);
    setSupplierId(initialDraft?.supplierId ?? '');
    setSupplierName(initialDraft?.supplierName ?? '');
    setOrderDate(initialDraft?.orderDate ?? todayIsoDateSP());
    setPaymentMethod('BOLETO');
    setInstallmentCount(1);
    setFirstDueDate(initialDraft?.orderDate ?? todayIsoDateSP());
    setNfeNumber(initialDraft?.nfeNumber ?? '');
    setNfeAccessKey(initialDraft?.nfeAccessKey ?? '');
    setReceiveImmediately(false);
    setNotes('');
    if (initialDraft?.items && initialDraft.items.length > 0) {
      setItems(
        initialDraft.items.map((it) => ({
          ...makeEmptyLine(it.classification ?? baseCls),
          ...it,
          key: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        })),
      );
    } else {
      setItems([makeEmptyLine(baseCls)]);
    }
  }, [open, initialDraft]);

  if (!open) return null;

  const totalCents = items.reduce((acc, it) => acc + it.orderedQty * it.unitCostCents, 0);

  const updateLine = (key: string, patch: Partial<PurchaseItemDraft>) => {
    setItems((prev) => prev.map((it) => (it.key === key ? {...it, ...patch} : it)));
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await apiFetch('/api/v1/purchases', {
        method: 'POST',
        body: {
          supplierId: supplierId || null,
          supplierName: supplierName.trim(),
          classification,
          orderDate,
          paymentMethod,
          installmentCount,
          firstDueDate,
          nfeNumber: nfeNumber.trim() || null,
          nfeAccessKey: nfeAccessKey.trim() || null,
          receiveImmediately,
          notes: notes.trim() || null,
          items: items.map((it) => ({
            classification: it.classification,
            productId: it.productId || null,
            consumableId: it.consumableId || null,
            rentalModelId: it.rentalModelId || null,
            fixedAssetCategory:
              it.classification === 'FIXED_ASSET' ? it.fixedAssetCategory : null,
            description: it.description.trim(),
            skuOrCode: it.skuOrCode.trim() || null,
            unit: it.unit || 'UNIDADE',
            orderedQty: it.orderedQty,
            unitCostCents: it.unitCostCents,
            targetLocation: it.targetLocation.trim() || null,
            lotCode: it.lotCode.trim() || null,
            lotExpiresAt: it.lotExpiresAt || null,
          })),
        },
      });
      showToast({
        title: receiveImmediately
          ? 'Compra recebida, estoque atualizado e conta a pagar gerada'
          : 'Pedido de compra registrado',
        tone: 'success',
      });
      onSaved();
      onClose();
    } catch (err) {
      showToast({
        title: 'Erro ao salvar pedido de compra',
        description: err instanceof Error ? err.message : 'Verifique os itens informados.',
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
      aria-labelledby="purchase-order-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4 backdrop-blur-xs"
    >
      <div className="flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xl dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4 dark:border-slate-800">
          <div>
            <h2
              id="purchase-order-modal-title"
              className="text-lg font-bold text-slate-900 dark:text-white"
            >
              Novo Pedido / Entrada de Compra
            </h2>
            <p className="text-xs text-slate-500">
              {PURCHASE_CLASSIFICATION_META[classification].effectDescription}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar"
            className="rounded-lg p-2 text-slate-400 hover:bg-slate-100 cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 space-y-5 overflow-y-auto p-6">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <FormField label="Classificação da Compra" required>
              <select
                value={classification}
                onChange={(e) => {
                  const next = e.target.value as PurchaseClassification;
                  setClassification(next);
                  setItems((prev) => prev.map((it) => ({...it, classification: next})));
                }}
                className="min-h-[42px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              >
                {Object.entries(PURCHASE_CLASSIFICATION_META).map(([k, m]) => (
                  <option key={k} value={k}>
                    {m.label}
                  </option>
                ))}
              </select>
            </FormField>

            <FormField label="Fornecedor Cadastrado">
              <select
                value={supplierId}
                onChange={(e) => {
                  const sid = e.target.value;
                  setSupplierId(sid);
                  const found = suppliers.find((s) => s.id === sid);
                  if (found) setSupplierName(found.name);
                }}
                className="min-h-[42px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              >
                <option value="">Informar manualmente</option>
                {suppliers.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </FormField>

            <FormField label="Nome do Fornecedor" required>
              <input
                type="text"
                required
                value={supplierName}
                onChange={(e) => setSupplierName(e.target.value)}
                placeholder="Razão Social / Fornecedor"
                className="min-h-[42px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              />
            </FormField>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-4">
            <FormField label="Data do Pedido">
              <DatePicker value={orderDate} onChange={setOrderDate} />
            </FormField>
            <FormField label="Forma de Pagamento">
              <select
                value={paymentMethod}
                onChange={(e) => setPaymentMethod(e.target.value as FinancePaymentMethod)}
                className="min-h-[42px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              >
                {Object.entries(FINANCE_PAYMENT_METHOD_LABELS).map(([k, lbl]) => (
                  <option key={k} value={k}>
                    {lbl}
                  </option>
                ))}
              </select>
            </FormField>
            <FormField label="Parcelas (A Pagar)">
              <input
                type="number"
                min={1}
                max={36}
                value={installmentCount}
                onChange={(e) => setInstallmentCount(Math.max(1, Number(e.target.value) || 1))}
                className="min-h-[42px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm tabular-nums dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              />
            </FormField>
            <FormField label="1º Vencimento">
              <DatePicker value={firstDueDate} onChange={setFirstDueDate} />
            </FormField>
          </div>

          <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50/60 p-4 dark:border-slate-800 dark:bg-slate-950/50">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">Itens do Pedido</h3>
              <button
                type="button"
                onClick={() => setItems((prev) => [...prev, makeEmptyLine(classification)])}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" />
                Adicionar item
              </button>
            </div>

            <div className="space-y-3">
              {items.map((it) => (
                <div
                  key={it.key}
                  className="grid grid-cols-1 gap-3 rounded-xl border border-slate-200 bg-white p-3 sm:grid-cols-12 dark:border-slate-800 dark:bg-slate-900"
                >
                  {it.classification === 'RESALE_PRODUCT' && (
                    <div className="sm:col-span-4">
                      <FormField label="Produto existente (ou deixe em branco para criar)">
                        <select
                          value={it.productId}
                          onChange={(e) => {
                            const pid = e.target.value;
                            const found = products.find((p) => p.id === pid);
                            updateLine(it.key, {
                              productId: pid,
                              description: found ? found.name : it.description,
                              skuOrCode: found ? found.sku : it.skuOrCode,
                              unit: found ? found.unit : it.unit,
                              unitCostCents: found ? found.costCents : it.unitCostCents,
                              targetLocation: found?.storeLocation ?? it.targetLocation,
                            });
                          }}
                          className="min-h-[40px] w-full rounded-xl border border-slate-300 bg-white px-2.5 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                        >
                          <option value="">Novo produto / descrição livre</option>
                          {products.map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.sku} — {p.name}
                            </option>
                          ))}
                        </select>
                      </FormField>
                    </div>
                  )}

                  {it.classification === 'CONSUMABLE' && (
                    <div className="sm:col-span-4">
                      <FormField label="Consumível existente">
                        <select
                          value={it.consumableId}
                          onChange={(e) => {
                            const cid = e.target.value;
                            const found = consumables.find((c) => c.id === cid);
                            updateLine(it.key, {
                              consumableId: cid,
                              description: found ? found.name : it.description,
                              skuOrCode: found ? found.sku : it.skuOrCode,
                              unit: found ? found.unit : it.unit,
                              unitCostCents: found ? found.costCents : it.unitCostCents,
                              targetLocation: found?.location ?? it.targetLocation,
                            });
                          }}
                          className="min-h-[40px] w-full rounded-xl border border-slate-300 bg-white px-2.5 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                        >
                          <option value="">Novo consumível / descrição livre</option>
                          {consumables.map((c) => (
                            <option key={c.id} value={c.id}>
                              {c.sku} — {c.name} ({c.unit})
                            </option>
                          ))}
                        </select>
                      </FormField>
                    </div>
                  )}

                  {it.classification === 'RENTAL_ASSET_ACQUISITION' && (
                    <div className="sm:col-span-4">
                      <FormField label="Modelo de Acervo">
                        <select
                          value={it.rentalModelId}
                          onChange={(e) => {
                            const rid = e.target.value;
                            const found = rentalModels.find((r) => r.id === rid);
                            updateLine(it.key, {
                              rentalModelId: rid,
                              description: found ? found.name : it.description,
                              unitCostCents: found ? found.costCents : it.unitCostCents,
                            });
                          }}
                          className="min-h-[40px] w-full rounded-xl border border-slate-300 bg-white px-2.5 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                        >
                          <option value="">Novo modelo de acervo</option>
                          {rentalModels.map((r) => (
                            <option key={r.id} value={r.id}>
                              {r.code} — {r.name}
                            </option>
                          ))}
                        </select>
                      </FormField>
                    </div>
                  )}

                  {it.classification === 'FIXED_ASSET' && (
                    <div className="sm:col-span-4">
                      <FormField label="Categoria Patrimonial">
                        <select
                          value={it.fixedAssetCategory}
                          onChange={(e) =>
                            updateLine(it.key, {
                              fixedAssetCategory: e.target.value as FixedAssetCategory,
                            })
                          }
                          className="min-h-[40px] w-full rounded-xl border border-slate-300 bg-white px-2.5 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                        >
                          {Object.entries(FIXED_ASSET_CATEGORY_LABELS).map(([k, lbl]) => (
                            <option key={k} value={k}>
                              {lbl}
                            </option>
                          ))}
                        </select>
                      </FormField>
                    </div>
                  )}

                  {it.classification === 'OPERATIONAL_EXPENSE' && (
                    <div className="sm:col-span-4">
                      <FormField label="Referência / Serviço">
                        <input
                          type="text"
                          value={it.skuOrCode}
                          onChange={(e) => updateLine(it.key, {skuOrCode: e.target.value})}
                          placeholder="Ex.: FRETE / SERVICO"
                          className="min-h-[40px] w-full rounded-xl border border-slate-300 bg-white px-2.5 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                        />
                      </FormField>
                    </div>
                  )}

                  <div className="sm:col-span-4">
                    <FormField label="Descrição do Item" required>
                      <input
                        type="text"
                        required
                        value={it.description}
                        onChange={(e) => updateLine(it.key, {description: e.target.value})}
                        placeholder="Descrição completa"
                        className="min-h-[40px] w-full rounded-xl border border-slate-300 bg-white px-2.5 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                      />
                    </FormField>
                  </div>

                  <div className="sm:col-span-2">
                    <FormField label="Qtd." required>
                      <input
                        type="number"
                        min={1}
                        required
                        value={it.orderedQty}
                        onChange={(e) =>
                          updateLine(it.key, {orderedQty: Math.max(1, Number(e.target.value) || 1)})
                        }
                        className="min-h-[40px] w-full rounded-xl border border-slate-300 bg-white px-2.5 text-xs tabular-nums dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                      />
                    </FormField>
                  </div>

                  <div className="sm:col-span-2 flex items-end gap-1.5">
                    <div className="flex-1">
                      <FormField label="Custo Unit.">
                        <MoneyInput
                          valueCents={it.unitCostCents}
                          onChangeCents={(v) => updateLine(it.key, {unitCostCents: v})}
                        />
                      </FormField>
                    </div>
                    {items.length > 1 && (
                      <button
                        type="button"
                        onClick={() => setItems((prev) => prev.filter((x) => x.key !== it.key))}
                        aria-label="Remover item"
                        className="mb-1 rounded-lg p-2 text-rose-600 hover:bg-rose-50 cursor-pointer"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>

            <div className="flex items-center justify-between pt-1 text-sm font-bold text-slate-900 dark:text-white">
              <span>Total do Pedido ({items.length} linha(s))</span>
              <span className="font-mono tabular-nums text-violet-700 dark:text-violet-300">
                {formatBRL(totalCents)}
              </span>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <FormField label="Número da NF-e (se já emitida)">
              <input
                type="text"
                value={nfeNumber}
                onChange={(e) => setNfeNumber(e.target.value)}
                placeholder="Ex.: 0004512"
                className="min-h-[42px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              />
            </FormField>
            <FormField label="Observações">
              <input
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Prazo, entrega ou referência"
                className="min-h-[42px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              />
            </FormField>
          </div>

          <label className="flex items-center gap-2.5 text-sm font-medium text-slate-700 dark:text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={receiveImmediately}
              onChange={(e) => setReceiveImmediately(e.target.checked)}
              className="h-4 w-4 rounded border-slate-300 text-violet-600"
            />
            Receber tudo agora (atualiza estoque/acervo/patrimônio imediatamente e lança Conta a Pagar no Financeiro)
          </label>

          <div className="flex justify-end gap-3 border-t border-slate-200 pt-4 dark:border-slate-800">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[42px] rounded-xl border border-slate-200 px-4 text-sm font-semibold cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={saving}
              className="min-h-[42px] rounded-xl bg-violet-600 px-5 text-sm font-semibold text-white hover:bg-violet-700 cursor-pointer"
            >
              {saving
                ? 'Processando...'
                : receiveImmediately
                  ? 'Registrar e receber compra'
                  : 'Emitir pedido de compra'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
