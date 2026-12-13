import {STOCK_MOVEMENT_TYPE_LABELS, type StockMovementType} from '@zinc/shared';
import {X} from 'lucide-react';
import {useEffect, useMemo, useState, type FormEvent} from 'react';
import {FormField, useToast} from '../ui/index.js';
import {apiFetch} from '../../lib/api.js';
import type {
  InventoryConsumableItem,
  InventoryLotRecord,
  InventoryProductItem,
  InventoryRentalModelItem,
} from './inventory-types.js';

interface StockMovementModalProps {
  open: boolean;
  canAdjust: boolean;
  products: InventoryProductItem[];
  consumables: InventoryConsumableItem[];
  rentalModels: InventoryRentalModelItem[];
  lots: InventoryLotRecord[];
  onClose: () => void;
  onSaved: () => void;
}

export function StockMovementModal({
  open,
  canAdjust,
  products,
  consumables,
  rentalModels,
  lots,
  onClose,
  onSaved,
}: StockMovementModalProps) {
  const {showToast} = useToast();
  const [saving, setSaving] = useState(false);

  const [itemScope, setItemScope] = useState<'PRODUCT' | 'CONSUMABLE' | 'RENTAL_UNIT'>('PRODUCT');
  const [productId, setProductId] = useState('');
  const [consumableId, setConsumableId] = useState('');
  const [rentalUnitId, setRentalUnitId] = useState('');
  const [lotId, setLotId] = useState('');
  const [movementType, setMovementType] = useState<StockMovementType>('ENTRY');
  const [quantity, setQuantity] = useState(1);
  const [consumableInputMode, setConsumableInputMode] = useState<'USAGE_UNIT' | 'PURCHASE_UNIT'>(
    'USAGE_UNIT',
  );
  const [toLocation, setToLocation] = useState('');
  const [reason, setReason] = useState('');
  const [documentRef, setDocumentRef] = useState('');

  const allRentalUnits = useMemo(
    () =>
      rentalModels.flatMap((rm) =>
        rm.units.map((u) => ({
          id: u.id,
          label: `${u.assetCode} — ${rm.name} (${u.status})`,
        })),
      ),
    [rentalModels],
  );

  useEffect(() => {
    if (!open) return;
    setItemScope('PRODUCT');
    setProductId(products[0]?.id ?? '');
    setConsumableId(consumables[0]?.id ?? '');
    setRentalUnitId(allRentalUnits[0]?.id ?? '');
    setLotId('');
    setMovementType('ENTRY');
    setQuantity(1);
    setConsumableInputMode('USAGE_UNIT');
    setToLocation('');
    setReason('');
    setDocumentRef('');
  }, [open, products, consumables, allRentalUnits]);

  if (!open) return null;

  const filteredLots = lots.filter((l) =>
    itemScope === 'PRODUCT'
      ? l.productId === productId
      : itemScope === 'CONSUMABLE'
        ? l.consumableId === consumableId
        : false,
  );

  const selectedConsumable = consumables.find((c) => c.id === consumableId);

  const availableTypes: StockMovementType[] =
    itemScope === 'RENTAL_UNIT'
      ? ['MAINTENANCE_OUT', 'MAINTENANCE_RETURN', 'TRANSFER', 'LOSS', 'DAMAGE']
      : ([
          'ENTRY',
          'EXIT',
          'TRANSFER',
          'RETURN',
          ...(canAdjust ? (['LOSS', 'DAMAGE', 'ADJUSTMENT', 'OPENING_BALANCE'] as const) : []),
        ] as StockMovementType[]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await apiFetch('/api/v1/inventory/movements', {
        method: 'POST',
        body: {
          itemScope,
          productId: itemScope === 'PRODUCT' ? productId : null,
          consumableId: itemScope === 'CONSUMABLE' ? consumableId : null,
          rentalUnitId: itemScope === 'RENTAL_UNIT' ? rentalUnitId : null,
          lotId: lotId || null,
          movementType,
          quantity,
          consumableInputMode,
          targetBalanceQty:
            movementType === 'ADJUSTMENT' || movementType === 'OPENING_BALANCE'
              ? quantity
              : undefined,
          toLocation: toLocation.trim() || null,
          reason: reason.trim(),
          documentRef: documentRef.trim() || null,
        },
      });
      showToast({title: 'Movimentação registrada no ledger de estoque', tone: 'success'});
      onSaved();
      onClose();
    } catch (err) {
      showToast({
        title: 'Não foi possível registrar a movimentação',
        description: err instanceof Error ? err.message : 'Verifique os dados.',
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
      aria-labelledby="stock-mov-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4 backdrop-blur-xs"
    >
      <div className="w-full max-w-2xl rounded-2xl border border-slate-200 bg-white shadow-xl dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4 dark:border-slate-800">
          <div>
            <h2 id="stock-mov-modal-title" className="text-lg font-bold text-slate-900 dark:text-white">
              Nova Movimentação de Estoque
            </h2>
            <p className="text-xs text-slate-500">
              Todo saldo deriva das movimentações auditadas com motivo, data e usuário.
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

        <form onSubmit={handleSubmit} className="space-y-4 p-6">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <FormField label="Classe Separada do Item">
              <select
                value={itemScope}
                onChange={(e) => {
                  const next = e.target.value as 'PRODUCT' | 'CONSUMABLE' | 'RENTAL_UNIT';
                  setItemScope(next);
                  setMovementType(next === 'RENTAL_UNIT' ? 'MAINTENANCE_OUT' : 'ENTRY');
                  setLotId('');
                }}
                className="min-h-[42px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              >
                <option value="PRODUCT">Mercadorias para Venda</option>
                <option value="CONSUMABLE">Materiais Consumíveis</option>
                <option value="RENTAL_UNIT">Acervo Físico de Locação (Peça QR)</option>
              </select>
            </FormField>

            <FormField label="Tipo de Movimentação">
              <select
                value={movementType}
                onChange={(e) => setMovementType(e.target.value as StockMovementType)}
                className="min-h-[42px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              >
                {availableTypes.map((t) => (
                  <option key={t} value={t}>
                    {STOCK_MOVEMENT_TYPE_LABELS[t]}
                  </option>
                ))}
              </select>
            </FormField>
          </div>

          {itemScope === 'PRODUCT' && (
            <FormField label="Mercadoria" required>
              <select
                required
                value={productId}
                onChange={(e) => setProductId(e.target.value)}
                className="min-h-[42px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              >
                <option value="">Selecione...</option>
                {products.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.sku} — {p.name} (saldo atual: {p.currentStockQty} {p.unit})
                  </option>
                ))}
              </select>
            </FormField>
          )}

          {itemScope === 'CONSUMABLE' && (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <FormField label="Material Consumível" required className="sm:col-span-2">
                <select
                  required
                  value={consumableId}
                  onChange={(e) => setConsumableId(e.target.value)}
                  className="min-h-[42px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                >
                  <option value="">Selecione...</option>
                  {consumables.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.sku} — {c.name} (saldo: {c.currentStockQty} {c.usageUnit})
                    </option>
                  ))}
                </select>
              </FormField>
              <FormField label="Unidade informada">
                <select
                  value={consumableInputMode}
                  onChange={(e) =>
                    setConsumableInputMode(e.target.value as 'USAGE_UNIT' | 'PURCHASE_UNIT')
                  }
                  className="min-h-[42px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                >
                  <option value="USAGE_UNIT">
                    Uso ({selectedConsumable?.usageUnit ?? 'UNIDADE'})
                  </option>
                  <option value="PURCHASE_UNIT">
                    Embalagem ({selectedConsumable?.unit ?? 'PACOTE'} · x
                    {selectedConsumable?.conversionFactor ?? 1})
                  </option>
                </select>
              </FormField>
            </div>
          )}

          {itemScope === 'RENTAL_UNIT' && (
            <FormField label="Peça Física do Acervo (QR Code)" required>
              <select
                required
                value={rentalUnitId}
                onChange={(e) => setRentalUnitId(e.target.value)}
                className="min-h-[42px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              >
                <option value="">Selecione...</option>
                {allRentalUnits.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.label}
                  </option>
                ))}
              </select>
            </FormField>
          )}

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            {itemScope !== 'RENTAL_UNIT' && movementType !== 'TRANSFER' && (
              <FormField
                label={
                  movementType === 'ADJUSTMENT' || movementType === 'OPENING_BALANCE'
                    ? 'Saldo Final Desejado'
                    : 'Quantidade'
                }
                required
              >
                <input
                  type="number"
                  min={movementType === 'ADJUSTMENT' || movementType === 'OPENING_BALANCE' ? 0 : 1}
                  required
                  value={quantity}
                  onChange={(e) => setQuantity(Math.max(0, Number(e.target.value) || 0))}
                  className="min-h-[42px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm tabular-nums dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                />
              </FormField>
            )}

            {filteredLots.length > 0 && (
              <FormField label="Lote (opcional)">
                <select
                  value={lotId}
                  onChange={(e) => setLotId(e.target.value)}
                  className="min-h-[42px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                >
                  <option value="">Sem lote específico</option>
                  {filteredLots.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.lotCode} (restam {l.remainingQty})
                    </option>
                  ))}
                </select>
              </FormField>
            )}

            <FormField
              label={
                movementType === 'TRANSFER'
                  ? 'Novo Local na Loja *'
                  : 'Localização / Corredor'
              }
            >
              <input
                type="text"
                required={movementType === 'TRANSFER'}
                value={toLocation}
                onChange={(e) => setToLocation(e.target.value)}
                placeholder="Ex.: Depósito Fundo / Bancada"
                className="min-h-[42px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              />
            </FormField>

            <FormField label="Documento / NF (opcional)">
              <input
                type="text"
                value={documentRef}
                onChange={(e) => setDocumentRef(e.target.value)}
                placeholder="NF ou ordem"
                className="min-h-[42px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              />
            </FormField>
          </div>

          <FormField label="Motivo Obrigatório da Movimentação" required>
            <input
              type="text"
              required
              minLength={3}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Ex.: Uso em montagem de arco orgânico ou avaria durante transporte"
              className="min-h-[42px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-white"
            />
          </FormField>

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
              {saving ? 'Registrando...' : 'Gravar movimentação'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
