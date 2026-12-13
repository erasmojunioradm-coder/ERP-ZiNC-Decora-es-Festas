import {
  CONSUMABLE_UNIT_LABELS,
  formatBRL,
  type ConsumableUnit,
} from '@zinc/shared';
import {X} from 'lucide-react';
import {useEffect, useState, type FormEvent} from 'react';
import {FormField, MoneyInput, useToast} from '../ui/index.js';
import {apiFetch} from '../../lib/api.js';
import type {InventoryConsumableItem} from './inventory-types.js';

interface ConsumableFormModalProps {
  open: boolean;
  editingItem: InventoryConsumableItem | null;
  suppliers: Array<{id: string; name: string}>;
  onClose: () => void;
  onSaved: () => void;
}

export function ConsumableFormModal({
  open,
  editingItem,
  suppliers,
  onClose,
  onSaved,
}: ConsumableFormModalProps) {
  const {showToast} = useToast();
  const [saving, setSaving] = useState(false);

  const [sku, setSku] = useState('');
  const [barcode, setBarcode] = useState('');
  const [name, setName] = useState('');
  const [categoryLabel, setCategoryLabel] = useState('Balões e Produção');
  const [unit, setUnit] = useState<ConsumableUnit>('PACOTE');
  const [usageUnit, setUsageUnit] = useState<ConsumableUnit>('UNIDADE');
  const [conversionFactor, setConversionFactor] = useState(50);
  const [costCents, setCostCents] = useState(0);
  const [minStockQty, setMinStockQty] = useState(100);
  const [reorderPointQty, setReorderPointQty] = useState(150);
  const [targetMaxQty, setTargetMaxQty] = useState(400);
  const [location, setLocation] = useState('Prateleira Insumos');
  const [trackLots, setTrackLots] = useState(false);
  const [preferredSupplierId, setPreferredSupplierId] = useState('');

  useEffect(() => {
    if (!open) return;
    if (editingItem) {
      setSku(editingItem.sku);
      setBarcode(editingItem.barcode ?? '');
      setName(editingItem.name);
      setCategoryLabel(editingItem.categoryLabel);
      setUnit(editingItem.unit);
      setUsageUnit(editingItem.usageUnit);
      setConversionFactor(editingItem.conversionFactor);
      setCostCents(editingItem.costCents);
      setMinStockQty(editingItem.minStockQty);
      setReorderPointQty(editingItem.reorderPointQty);
      setTargetMaxQty(editingItem.targetMaxQty);
      setLocation(editingItem.location ?? '');
      setTrackLots(editingItem.trackLots);
      setPreferredSupplierId(editingItem.preferredSupplierId ?? '');
    } else {
      setSku('');
      setBarcode('');
      setName('');
      setCategoryLabel('Balões e Produção');
      setUnit('PACOTE');
      setUsageUnit('UNIDADE');
      setConversionFactor(50);
      setCostCents(0);
      setMinStockQty(100);
      setReorderPointQty(150);
      setTargetMaxQty(400);
      setLocation('Bancada Produção');
      setTrackLots(false);
      setPreferredSupplierId('');
    }
  }, [open, editingItem]);

  if (!open) return null;

  const unitCostCalc =
    conversionFactor > 1 ? Math.round(costCents / conversionFactor) : costCents;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const payload = {
        sku: editingItem ? undefined : sku.trim() || undefined,
        barcode: barcode.trim() || null,
        name: name.trim(),
        categoryLabel: categoryLabel.trim() || 'Consumíveis',
        unit,
        usageUnit,
        conversionFactor,
        costCents,
        minStockQty,
        reorderPointQty,
        targetMaxQty,
        location: location.trim() || null,
        trackLots,
        preferredSupplierId: preferredSupplierId || null,
      };
      if (editingItem) {
        await apiFetch(`/api/v1/inventory/consumables/${editingItem.id}`, {
          method: 'PATCH',
          body: payload,
        });
        showToast({title: 'Material consumível atualizado', tone: 'success'});
      } else {
        await apiFetch('/api/v1/inventory/consumables', {
          method: 'POST',
          body: payload,
        });
        showToast({title: 'Material consumível cadastrado', tone: 'success'});
      }
      onSaved();
      onClose();
    } catch (err) {
      showToast({
        title: 'Erro ao salvar consumível',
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
      aria-labelledby="consumable-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4 backdrop-blur-xs"
    >
      <div className="w-full max-w-2xl rounded-2xl border border-slate-200 bg-white shadow-xl dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4 dark:border-slate-800">
          <div>
            <h2
              id="consumable-modal-title"
              className="text-lg font-bold text-slate-900 dark:text-white"
            >
              {editingItem ? `Editar ${editingItem.sku}` : 'Novo Material Consumível / Embalagem'}
            </h2>
            <p className="text-xs text-slate-500">
              Controle de consumo interno (ex.: balões de produção, fitas, cola, fitilhos, sacolas).
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar"
            className="rounded-lg p-2 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4 p-6">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <FormField label="Código (SKU)" hint="Vazio gera CSM-0001">
              <input
                type="text"
                disabled={Boolean(editingItem)}
                value={sku}
                onChange={(e) => setSku(e.target.value.toUpperCase())}
                placeholder="CSM-0001"
                className="min-h-[42px] w-full rounded-xl border border-slate-300 bg-white px-3 font-mono text-sm uppercase disabled:opacity-60 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              />
            </FormField>
            <FormField label="Nome do Material" required className="sm:col-span-2">
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Ex.: Balão Látex 9&quot; Branco — Pacote c/ 50 un."
                className="min-h-[42px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              />
            </FormField>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <FormField label="Categoria">
              <input
                type="text"
                value={categoryLabel}
                onChange={(e) => setCategoryLabel(e.target.value)}
                className="min-h-[42px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              />
            </FormField>
            <FormField label="Código de Barras (EAN)">
              <input
                type="text"
                value={barcode}
                onChange={(e) => setBarcode(e.target.value)}
                placeholder="Opcional"
                className="min-h-[42px] w-full rounded-xl border border-slate-300 bg-white px-3 font-mono text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              />
            </FormField>
            <FormField label="Local na Loja">
              <input
                type="text"
                value={location}
                onChange={(e) => setLocation(e.target.value)}
                placeholder="Prateleira / Bancada"
                className="min-h-[42px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              />
            </FormField>
          </div>

          <div className="grid grid-cols-1 gap-4 rounded-xl border border-slate-200 bg-slate-50/70 p-4 sm:grid-cols-4 dark:border-slate-800 dark:bg-slate-950/60">
            <FormField label="Unid. de Compra">
              <select
                value={unit}
                onChange={(e) => setUnit(e.target.value as ConsumableUnit)}
                className="min-h-[42px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              >
                {Object.entries(CONSUMABLE_UNIT_LABELS).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v.label}
                  </option>
                ))}
              </select>
            </FormField>
            <FormField label="Fator Conversão" hint={`1 ${unit} = ${conversionFactor} ${usageUnit}`}>
              <input
                type="number"
                min={1}
                value={conversionFactor}
                onChange={(e) => setConversionFactor(Math.max(1, Number(e.target.value) || 1))}
                className="min-h-[42px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm tabular-nums dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              />
            </FormField>
            <FormField label="Unid. Consumo">
              <select
                value={usageUnit}
                onChange={(e) => setUsageUnit(e.target.value as ConsumableUnit)}
                className="min-h-[42px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              >
                {Object.entries(CONSUMABLE_UNIT_LABELS).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v.label}
                  </option>
                ))}
              </select>
            </FormField>
            <FormField
              label={`Custo por ${unit}`}
              hint={`Custo unitário: ${formatBRL(unitCostCalc)}`}
            >
              <MoneyInput valueCents={costCents} onChangeCents={setCostCents} />
            </FormField>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-4">
            <FormField label={`Mínimo (${usageUnit})`}>
              <input
                type="number"
                min={0}
                value={minStockQty}
                onChange={(e) => setMinStockQty(Math.max(0, Number(e.target.value) || 0))}
                className="min-h-[42px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm tabular-nums dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              />
            </FormField>
            <FormField label={`Ponto Reposição`}>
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
            <FormField label="Fornecedor Padrão">
              <select
                value={preferredSupplierId}
                onChange={(e) => setPreferredSupplierId(e.target.value)}
                className="min-h-[42px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              >
                <option value="">Sem vínculo fixo</option>
                {suppliers.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </FormField>
          </div>

          <label className="flex items-center gap-2.5 text-sm font-medium text-slate-700 dark:text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={trackLots}
              onChange={(e) => setTrackLots(e.target.checked)}
              className="h-4 w-4 rounded border-slate-300 text-violet-600"
            />
            Controlar lote e data de validade deste material (tintas, sprays, fitas adesivas, doces)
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
              {saving ? 'Salvando...' : editingItem ? 'Salvar alterações' : 'Cadastrar consumível'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
