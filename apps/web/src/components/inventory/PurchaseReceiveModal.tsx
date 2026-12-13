import {formatBRL, todayIsoDateSP} from '@zinc/shared';
import {X} from 'lucide-react';
import {useEffect, useState, type FormEvent} from 'react';
import {DatePicker, FormField, MoneyInput, useToast} from '../ui/index.js';
import {apiFetch} from '../../lib/api.js';
import type {PurchaseOrderRecord} from './inventory-types.js';

interface PurchaseReceiveModalProps {
  order: PurchaseOrderRecord | null;
  onClose: () => void;
  onReceived: () => void;
}

interface ReceiveLineState {
  purchaseOrderItemId: string;
  description: string;
  remaining: number;
  qtyToReceive: number;
  unitCostCents: number;
  targetLocation: string;
  lotCode: string;
  lotExpiresAt: string;
}

export function PurchaseReceiveModal({
  order,
  onClose,
  onReceived,
}: PurchaseReceiveModalProps) {
  const {showToast} = useToast();
  const [saving, setSaving] = useState(false);

  const [receiptDate, setReceiptDate] = useState(todayIsoDateSP());
  const [invoiceNumber, setInvoiceNumber] = useState('');
  const [generatePayable, setGeneratePayable] = useState(true);
  const [lines, setLines] = useState<ReceiveLineState[]>([]);

  useEffect(() => {
    if (!order) return;
    setReceiptDate(todayIsoDateSP());
    setInvoiceNumber(order.nfeNumber ?? '');
    setGeneratePayable(true);
    setLines(
      order.items.map((it) => {
        const remaining = Math.max(0, it.orderedQty - it.receivedQty);
        return {
          purchaseOrderItemId: it.id,
          description: it.description,
          remaining,
          qtyToReceive: remaining,
          unitCostCents: it.unitCostCents,
          targetLocation: it.targetLocation ?? 'Depósito Loja',
          lotCode: it.lotCode ?? '',
          lotExpiresAt: it.lotExpiresAt ?? '',
        };
      }),
    );
  }, [order]);

  if (!order) return null;

  const totalReceiveCents = lines.reduce(
    (acc, l) => acc + l.qtyToReceive * l.unitCostCents,
    0,
  );

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await apiFetch(`/api/v1/purchases/${order.id}/receive`, {
        method: 'POST',
        body: {
          receiptDate,
          invoiceNumber: invoiceNumber.trim() || null,
          generatePayable,
          items: lines.map((l) => ({
            purchaseOrderItemId: l.purchaseOrderItemId,
            qtyToReceive: l.qtyToReceive,
            unitCostCents: l.unitCostCents,
            targetLocation: l.targetLocation.trim() || null,
            lotCode: l.lotCode.trim() || null,
            lotExpiresAt: l.lotExpiresAt || null,
          })),
        },
      });
      showToast({
        title: `Recebimento do pedido ${order.code} confirmado`,
        tone: 'success',
      });
      onReceived();
      onClose();
    } catch (err) {
      showToast({
        title: 'Erro ao receber pedido',
        description: err instanceof Error ? err.message : 'Verifique as quantidades.',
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
      aria-labelledby="purchase-receive-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4 backdrop-blur-xs"
    >
      <div className="flex max-h-[92vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xl dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4 dark:border-slate-800">
          <div>
            <h2 id="purchase-receive-title" className="text-lg font-bold text-slate-900 dark:text-white">
              Receber Pedido {order.code} — {order.supplierName}
            </h2>
            <p className="text-xs text-slate-500">
              {order.classificationMeta.effectDescription}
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

        <form onSubmit={handleSubmit} className="flex-1 space-y-4 overflow-y-auto p-6">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <FormField label="Data do Recebimento">
              <DatePicker value={receiptDate} onChange={setReceiptDate} />
            </FormField>
            <FormField label="Número da Nota Fiscal">
              <input
                type="text"
                value={invoiceNumber}
                onChange={(e) => setInvoiceNumber(e.target.value)}
                placeholder="NF / Recibo"
                className="min-h-[42px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              />
            </FormField>
          </div>

          <div className="space-y-3">
            {lines.map((line, idx) => (
              <div
                key={line.purchaseOrderItemId}
                className="grid grid-cols-1 gap-3 rounded-xl border border-slate-200 bg-slate-50/60 p-3 sm:grid-cols-12 dark:border-slate-800 dark:bg-slate-950/40"
              >
                <div className="sm:col-span-4">
                  <p className="text-xs font-bold text-slate-900 dark:text-white">{line.description}</p>
                  <p className="text-[11px] text-slate-500">Saldo pendente: {line.remaining}</p>
                </div>
                <div className="sm:col-span-2">
                  <FormField label="Receber">
                    <input
                      type="number"
                      min={0}
                      max={line.remaining}
                      value={line.qtyToReceive}
                      onChange={(e) => {
                        const val = Math.min(
                          line.remaining,
                          Math.max(0, Number(e.target.value) || 0),
                        );
                        setLines((prev) =>
                          prev.map((x, i) => (i === idx ? {...x, qtyToReceive: val} : x)),
                        );
                      }}
                      className="min-h-[40px] w-full rounded-xl border border-slate-300 bg-white px-2.5 text-xs tabular-nums dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                    />
                  </FormField>
                </div>
                <div className="sm:col-span-3">
                  <FormField label="Custo Unit.">
                    <MoneyInput
                      valueCents={line.unitCostCents}
                      onChangeCents={(v) =>
                        setLines((prev) =>
                          prev.map((x, i) => (i === idx ? {...x, unitCostCents: v} : x)),
                        )
                      }
                    />
                  </FormField>
                </div>
                <div className="sm:col-span-3">
                  <FormField label="Lote (se houver)">
                    <input
                      type="text"
                      value={line.lotCode}
                      onChange={(e) =>
                        setLines((prev) =>
                          prev.map((x, i) => (i === idx ? {...x, lotCode: e.target.value} : x)),
                        )
                      }
                      placeholder="Opcional"
                      className="min-h-[40px] w-full rounded-xl border border-slate-300 bg-white px-2.5 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                    />
                  </FormField>
                </div>
              </div>
            ))}
          </div>

          <label className="flex items-center gap-2.5 text-sm font-medium text-slate-700 dark:text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={generatePayable}
              onChange={(e) => setGeneratePayable(e.target.checked)}
              className="h-4 w-4 rounded border-slate-300 text-violet-600"
            />
            Gerar título a pagar automático no Financeiro ({formatBRL(totalReceiveCents)})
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
              className="min-h-[42px] rounded-xl bg-emerald-600 px-5 text-sm font-semibold text-white hover:bg-emerald-700 cursor-pointer"
            >
              {saving ? 'Confirmando...' : 'Confirmar recebimento'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
