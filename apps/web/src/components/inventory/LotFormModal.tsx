import {X} from 'lucide-react';
import {useEffect, useState, type FormEvent} from 'react';
import {DatePicker, FormField, MoneyInput, useToast} from '../ui/index.js';
import {apiFetch} from '../../lib/api.js';
import type {InventoryConsumableItem, InventoryProductItem} from './inventory-types.js';

interface LotFormModalProps {
  open: boolean;
  products: InventoryProductItem[];
  consumables: InventoryConsumableItem[];
  onClose: () => void;
  onSaved: () => void;
}

export function LotFormModal({
  open,
  products,
  consumables,
  onClose,
  onSaved,
}: LotFormModalProps) {
  const {showToast} = useToast();
  const [saving, setSaving] = useState(false);

  const [itemScope, setItemScope] = useState<'PRODUCT' | 'CONSUMABLE'>('PRODUCT');
  const [productId, setProductId] = useState('');
  const [consumableId, setConsumableId] = useState('');
  const [lotCode, setLotCode] = useState('');
  const [expiresAt, setExpiresAt] = useState('');
  const [initialQty, setInitialQty] = useState(1);
  const [unitCostCents, setUnitCostCents] = useState(0);
  const [location, setLocation] = useState('');
  const [addToStock, setAddToStock] = useState(true);

  useEffect(() => {
    if (!open) return;
    setItemScope('PRODUCT');
    setProductId(products[0]?.id ?? '');
    setConsumableId(consumables[0]?.id ?? '');
    setLotCode('');
    setExpiresAt('');
    setInitialQty(1);
    setUnitCostCents(0);
    setLocation('');
    setAddToStock(true);
  }, [open, products, consumables]);

  if (!open) return null;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await apiFetch('/api/v1/inventory/lots', {
        method: 'POST',
        body: {
          itemScope,
          productId: itemScope === 'PRODUCT' ? productId : null,
          consumableId: itemScope === 'CONSUMABLE' ? consumableId : null,
          lotCode: lotCode.trim(),
          expiresAt: expiresAt || null,
          initialQty,
          unitCostCents,
          location: location.trim() || null,
          addToStock,
        },
      });
      showToast({title: 'Lote cadastrado com sucesso', tone: 'success'});
      onSaved();
      onClose();
    } catch (err) {
      showToast({
        title: 'Erro ao cadastrar lote',
        description: err instanceof Error ? err.message : 'Verifique os campos.',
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
      aria-labelledby="lot-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4 backdrop-blur-xs"
    >
      <div className="w-full max-w-xl rounded-2xl border border-slate-200 bg-white shadow-xl dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4 dark:border-slate-800">
          <h2 id="lot-modal-title" className="text-lg font-bold text-slate-900 dark:text-white">
            Novo Lote com Controle de Validade
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar"
            className="rounded-lg p-2 text-slate-400 hover:bg-slate-100 cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4 p-6">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <FormField label="Classe do Item">
              <select
                value={itemScope}
                onChange={(e) => setItemScope(e.target.value as 'PRODUCT' | 'CONSUMABLE')}
                className="min-h-[42px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              >
                <option value="PRODUCT">Mercadoria para Venda</option>
                <option value="CONSUMABLE">Material Consumível</option>
              </select>
            </FormField>

            {itemScope === 'PRODUCT' ? (
              <FormField label="Produto" required>
                <select
                  required
                  value={productId}
                  onChange={(e) => setProductId(e.target.value)}
                  className="min-h-[42px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                >
                  <option value="">Selecione...</option>
                  {products.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.sku} — {p.name}
                    </option>
                  ))}
                </select>
              </FormField>
            ) : (
              <FormField label="Material Consumível" required>
                <select
                  required
                  value={consumableId}
                  onChange={(e) => setConsumableId(e.target.value)}
                  className="min-h-[42px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                >
                  <option value="">Selecione...</option>
                  {consumables.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.sku} — {c.name}
                    </option>
                  ))}
                </select>
              </FormField>
            )}
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <FormField label="Código do Lote" required>
              <input
                type="text"
                required
                value={lotCode}
                onChange={(e) => setLotCode(e.target.value.toUpperCase())}
                placeholder="LOTE-2026A"
                className="min-h-[42px] w-full rounded-xl border border-slate-300 bg-white px-3 font-mono text-sm uppercase dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              />
            </FormField>
            <FormField label="Validade">
              <DatePicker value={expiresAt} onChange={setExpiresAt} />
            </FormField>
            <FormField label="Quantidade Inicial" required>
              <input
                type="number"
                min={1}
                required
                value={initialQty}
                onChange={(e) => setInitialQty(Math.max(1, Number(e.target.value) || 1))}
                className="min-h-[42px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm tabular-nums dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              />
            </FormField>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <FormField label="Custo Unitário">
              <MoneyInput valueCents={unitCostCents} onChangeCents={setUnitCostCents} />
            </FormField>
            <FormField label="Local / Prateleira">
              <input
                type="text"
                value={location}
                onChange={(e) => setLocation(e.target.value)}
                placeholder="Ex.: Corredor B"
                className="min-h-[42px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              />
            </FormField>
          </div>

          <label className="flex items-center gap-2.5 text-sm font-medium text-slate-700 dark:text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={addToStock}
              onChange={(e) => setAddToStock(e.target.checked)}
              className="h-4 w-4 rounded border-slate-300 text-violet-600"
            />
            Somar quantidade ao saldo atual e gerar movimentação de entrada no livro-razão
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
              {saving ? 'Salvando...' : 'Registrar lote'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
