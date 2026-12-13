import {X} from 'lucide-react';
import {useEffect, useState, type FormEvent} from 'react';
import {FormField, useToast} from '../ui/index.js';
import {apiFetch} from '../../lib/api.js';
import type {InventoryProductItem} from './inventory-types.js';

interface ProductStockParamsModalProps {
  product: InventoryProductItem | null;
  onClose: () => void;
  onSaved: () => void;
}

export function ProductStockParamsModal({
  product,
  onClose,
  onSaved,
}: ProductStockParamsModalProps) {
  const {showToast} = useToast();
  const [saving, setSaving] = useState(false);

  const [minStockQty, setMinStockQty] = useState(0);
  const [reorderPointQty, setReorderPointQty] = useState(0);
  const [targetMaxQty, setTargetMaxQty] = useState(0);
  const [storeLocation, setStoreLocation] = useState('');
  const [trackLots, setTrackLots] = useState(false);

  useEffect(() => {
    if (!product) return;
    setMinStockQty(product.minStockQty);
    setReorderPointQty(product.reorderPointQty);
    setTargetMaxQty(product.targetMaxQty);
    setStoreLocation(product.storeLocation ?? '');
    setTrackLots(product.trackLots);
  }, [product]);

  if (!product) return null;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await apiFetch(`/api/v1/inventory/products/${product.id}/params`, {
        method: 'PATCH',
        body: {
          minStockQty,
          reorderPointQty,
          targetMaxQty,
          storeLocation: storeLocation.trim() || null,
          trackLots,
        },
      });
      showToast({title: 'Parâmetros de reposição salvos', tone: 'success'});
      onSaved();
      onClose();
    } catch (err) {
      showToast({
        title: 'Erro ao salvar parâmetros',
        description: err instanceof Error ? err.message : 'Tente novamente.',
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
      aria-labelledby="product-params-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4 backdrop-blur-xs"
    >
      <div className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white shadow-xl dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4 dark:border-slate-800">
          <div>
            <h2 id="product-params-title" className="text-base font-bold text-slate-900 dark:text-white">
              Parâmetros de Estoque — {product.sku}
            </h2>
            <p className="text-xs text-slate-500">{product.name}</p>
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

        <form onSubmit={handleSubmit} className="space-y-4 p-6">
          <div className="grid grid-cols-3 gap-3">
            <FormField label="Estoque Mínimo">
              <input
                type="number"
                min={0}
                value={minStockQty}
                onChange={(e) => setMinStockQty(Math.max(0, Number(e.target.value) || 0))}
                className="min-h-[42px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm tabular-nums dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              />
            </FormField>
            <FormField label="Ponto de Reposição">
              <input
                type="number"
                min={0}
                value={reorderPointQty}
                onChange={(e) => setReorderPointQty(Math.max(0, Number(e.target.value) || 0))}
                className="min-h-[42px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm tabular-nums dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              />
            </FormField>
            <FormField label="Estoque Alvo Máx.">
              <input
                type="number"
                min={0}
                value={targetMaxQty}
                onChange={(e) => setTargetMaxQty(Math.max(0, Number(e.target.value) || 0))}
                className="min-h-[42px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm tabular-nums dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              />
            </FormField>
          </div>

          <FormField label="Local na Loja (Corredor / Prateleira)">
            <input
              type="text"
              value={storeLocation}
              onChange={(e) => setStoreLocation(e.target.value)}
              placeholder="Ex.: Corredor A · Prateleira 2"
              className="min-h-[42px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-white"
            />
          </FormField>

          <label className="flex items-center gap-2.5 text-sm font-medium text-slate-700 dark:text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={trackLots}
              onChange={(e) => setTrackLots(e.target.checked)}
              className="h-4 w-4 rounded border-slate-300 text-violet-600"
            />
            Exigir rastreio por lote/validade neste produto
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
              {saving ? 'Salvando...' : 'Salvar parâmetros'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
