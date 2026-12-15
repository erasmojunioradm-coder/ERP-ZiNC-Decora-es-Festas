import {applyPercentAdjustmentCents, formatBRL} from '@zinc/shared';
import {Percent, X} from 'lucide-react';
import {useState, type FormEvent} from 'react';
import {FormField, useToast} from '../ui/index.js';
import {apiFetch, ApiClientError} from '../../lib/api.js';

export interface BulkAdjustPreviewItem {
  id: string;
  code: string;
  name: string;
  currentPriceCents: number;
}

interface BulkPriceAdjustModalProps {
  open: boolean;
  itemType: 'PRODUCT' | 'RENTAL_MODEL' | 'SERVICE';
  items: BulkAdjustPreviewItem[];
  onClose: () => void;
  onSuccess: () => void;
}

export function BulkPriceAdjustModal({
  open,
  itemType,
  items,
  onClose,
  onSuccess,
}: BulkPriceAdjustModalProps) {
  const {showToast} = useToast();
  const [percentText, setPercentText] = useState('10');
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);

  if (!open) return null;

  const numericPct = Number(percentText.replace(',', '.')) || 0;
  const percentDeltaBps = Math.round(numericPct * 100);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (percentDeltaBps === 0) {
      showToast({title: 'Informe um percentual diferente de zero.', tone: 'warning'});
      return;
    }
    setSaving(true);
    try {
      const res = await apiFetch<{updatedCount: number}>('/api/v1/catalog/bulk-adjust', {
        method: 'POST',
        body: {
          itemType,
          ids: items.map((i) => i.id),
          percentDeltaBps,
          reason: reason.trim() || undefined,
        },
      });
      showToast({
        title: `Reajuste aplicado em ${res.updatedCount} item(ns)`,
        description: 'Todas as alterações ficaram registradas no histórico de preços.',
        tone: 'success',
      });
      onSuccess();
      onClose();
    } catch (err) {
      showToast({
        title: 'Erro ao aplicar reajuste em massa',
        description: err instanceof ApiClientError ? err.message : 'Verifique os valores.',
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
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
    >
      <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-start justify-between gap-4 border-b border-slate-200 pb-4 dark:border-slate-800">
          <div className="flex items-center gap-2.5">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-violet-100 text-violet-700 dark:bg-violet-950 dark:text-violet-300">
              <Percent className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-lg font-bold text-slate-900 dark:text-white">
                Reajuste de Preços em Massa ({items.length} selecionado(s))
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Use valores positivos para aumento (ex.: 10) ou negativos para desconto (ex.: -5).
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar"
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="mt-5 space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <FormField label="Percentual de reajuste (%)" required>
              <input
                type="number"
                step="0.5"
                min="-90"
                max="500"
                required
                value={percentText}
                onChange={(e) => setPercentText(e.target.value)}
                className="min-h-[42px] w-full rounded-xl border border-slate-300 bg-white px-3 font-mono text-sm tabular-nums text-slate-900 focus:border-violet-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              />
            </FormField>

            <FormField label="Motivo do reajuste">
              <input
                type="text"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="Ex.: Reajuste tabela temporada 2026"
                className="min-h-[42px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-violet-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              />
            </FormField>
          </div>

          <div className="max-h-60 overflow-auto rounded-xl border border-slate-200 dark:border-slate-800">
            <table className="w-full min-w-[520px] text-left text-xs">
              <thead className="sticky top-0 z-10 bg-slate-50 text-slate-600 dark:bg-slate-950 dark:text-slate-300">
                <tr>
                  <th className="px-3 py-2 font-semibold">Código</th>
                  <th className="px-3 py-2 font-semibold">Item</th>
                  <th className="px-3 py-2 text-right font-semibold">Preço Atual</th>
                  <th className="px-3 py-2 text-right font-semibold">Novo Preço</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {(items ?? []).map((item) => {
                  const nextPrice = applyPercentAdjustmentCents(
                    item.currentPriceCents,
                    percentDeltaBps,
                  );
                  return (
                    <tr key={item.id}>
                      <td className="px-3 py-2 font-mono text-slate-500">{item.code}</td>
                      <td className="px-3 py-2 font-medium text-slate-900 dark:text-white">
                        {item.name}
                      </td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums text-slate-500">
                        {formatBRL(item.currentPriceCents)}
                      </td>
                      <td className="px-3 py-2 text-right font-mono font-semibold tabular-nums text-violet-700 dark:text-violet-300">
                        {formatBRL(nextPrice)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="flex items-center justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[42px] rounded-xl border border-slate-200 px-4 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={saving || percentDeltaBps === 0}
              className="min-h-[42px] rounded-xl bg-violet-600 px-5 text-xs font-semibold text-white hover:bg-violet-700 disabled:opacity-60 cursor-pointer"
            >
              {saving ? 'Aplicando...' : 'Aplicar reajuste'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
