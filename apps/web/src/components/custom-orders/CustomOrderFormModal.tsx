import {useQuery} from '@tanstack/react-query';
import {
  calculateCustomOrderFinancials,
  CUSTOM_ORDER_DELIVERY_MODE_LABELS,
  CUSTOM_ORDER_TYPE_LABELS,
  formatBRL,
  parseBRLToCents,
  todayIsoDateSP,
  type CustomOrderDeliveryMode,
  type CustomOrderType,
  type FinancePaymentMethod,
} from '@zinc/shared';
import {PackageCheck, Plus, Trash2, X} from 'lucide-react';
import {useEffect, useMemo, useState, type FormEvent} from 'react';
import {apiFetch, ApiClientError} from '../../lib/api.js';
import {
  CustomerQuickSearch,
  type QuickCustomerResult,
} from '../people/CustomerQuickSearch.js';
import {FormField, useToast} from '../ui/index.js';
import {
  CUSTOM_ORDER_PAYMENT_METHODS,
  type CustomOrderBootstrapResponse,
  type CustomOrderSummary,
} from './custom-order-types.js';

function centsToInputBRL(cents: number): string {
  return (cents / 100).toFixed(2).replace('.', ',');
}

interface InitialMaterialDraft {
  key: string;
  consumableId: string;
  lotId: string;
  quantityUsed: number;
}

export function CustomOrderFormModal({
  open,
  editingOrder,
  onClose,
  onSaved,
}: {
  open: boolean;
  editingOrder?: CustomOrderSummary | null;
  onClose: () => void;
  onSaved: (saved: CustomOrderSummary, createdNew: boolean) => void;
}) {
  const {showToast} = useToast();
  const isEditing = Boolean(editingOrder);

  const bootstrapQuery = useQuery({
    queryKey: ['custom-orders-bootstrap'],
    queryFn: () => apiFetch<CustomOrderBootstrapResponse>('/api/v1/custom-orders/bootstrap'),
    enabled: open,
  });

  const [selectedCustomer, setSelectedCustomer] = useState<QuickCustomerResult | null>(null);
  const [orderType, setOrderType] = useState<CustomOrderType>('BALLOON_ARCH');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [theme, setTheme] = useState('');
  const [colorsPalette, setColorsPalette] = useState('');
  const [dimensionsText, setDimensionsText] = useState('');
  const [deliveryMode, setDeliveryMode] = useState<CustomOrderDeliveryMode>('PICKUP_STORE');
  const [deliveryAddress, setDeliveryAddress] = useState('');
  const [dueDate, setDueDate] = useState(todayIsoDateSP());
  const [dueTime, setDueTime] = useState('14:00');
  const [assignedEmployeeId, setAssignedEmployeeId] = useState('');
  const [sellerEmployeeId, setSellerEmployeeId] = useState('');

  const [subtotalInput, setSubtotalInput] = useState('250,00');
  const [discountInput, setDiscountInput] = useState('0,00');
  const [extraFeeInput, setExtraFeeInput] = useState('0,00');
  const [signalPaidInput, setSignalPaidInput] = useState('0,00');
  const [extraCostInput, setExtraCostInput] = useState('0,00');
  const [paymentMethod, setPaymentMethod] = useState<FinancePaymentMethod>('PIX');
  const [accountId, setAccountId] = useState('');
  const [installmentCount, setInstallmentCount] = useState('1');
  const [notes, setNotes] = useState('');
  const [initialMaterials, setInitialMaterials] = useState<InitialMaterialDraft[]>([]);

  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!open) return;
    if (editingOrder) {
      setSelectedCustomer(null);
      setOrderType(editingOrder.orderType);
      setTitle(editingOrder.title);
      setDescription(editingOrder.description);
      setTheme(editingOrder.theme ?? '');
      setColorsPalette(editingOrder.colorsPalette ?? '');
      setDimensionsText(editingOrder.dimensionsText ?? '');
      setDeliveryMode(editingOrder.deliveryMode);
      setDeliveryAddress(editingOrder.deliveryAddress ?? '');
      setDueDate(editingOrder.dueDate);
      setDueTime(editingOrder.dueTime);
      setAssignedEmployeeId(editingOrder.assignedEmployeeId ?? '');
      setSellerEmployeeId(editingOrder.sellerEmployeeId ?? '');
      setSubtotalInput(centsToInputBRL(editingOrder.subtotalCents));
      setDiscountInput(centsToInputBRL(editingOrder.discountCents));
      setExtraFeeInput(centsToInputBRL(editingOrder.extraFeeCents));
      setSignalPaidInput(centsToInputBRL(editingOrder.signalPaidCents));
      setExtraCostInput(centsToInputBRL(editingOrder.extraCostCents));
      setPaymentMethod((editingOrder.paymentMethod as FinancePaymentMethod) || 'PIX');
      setAccountId(editingOrder.accountId ?? '');
      setInstallmentCount(String(editingOrder.installmentCount || 1));
      setNotes(editingOrder.notes ?? '');
      setInitialMaterials([]);
    } else {
      setSelectedCustomer(null);
      setOrderType('BALLOON_ARCH');
      setTitle('');
      setDescription('');
      setTheme('');
      setColorsPalette('');
      setDimensionsText('');
      setDeliveryMode('PICKUP_STORE');
      setDeliveryAddress('');
      setDueDate(todayIsoDateSP());
      setDueTime('14:00');
      setAssignedEmployeeId('');
      setSellerEmployeeId('');
      setSubtotalInput('250,00');
      setDiscountInput('0,00');
      setExtraFeeInput('0,00');
      setSignalPaidInput('0,00');
      setExtraCostInput('0,00');
      setPaymentMethod('PIX');
      setAccountId('');
      setInstallmentCount('1');
      setNotes('');
      setInitialMaterials([]);
    }
  }, [open, editingOrder]);

  useEffect(() => {
    if (!open || accountId) return;
    const accounts = bootstrapQuery.data?.accounts ?? [];
    if (accounts.length > 0) {
      const def = accounts.find((a) => a.isDefault) ?? accounts[0];
      if (def) setAccountId(def.id);
    }
  }, [open, accountId, bootstrapQuery.data]);

  const consumables = bootstrapQuery.data?.consumables ?? [];
  const employees = bootstrapQuery.data?.employees ?? [];
  const accounts = bootstrapQuery.data?.accounts ?? [];

  const estimatedMaterialCostCents = useMemo(() => {
    return initialMaterials.reduce((acc, row) => {
      const item = consumables.find((c) => c.id === row.consumableId);
      if (!item) return acc;
      return acc + item.usageUnitCostCents * Math.max(1, row.quantityUsed);
    }, 0);
  }, [initialMaterials, consumables]);

  const previewFin = useMemo(() => {
    const subtotalCents = Math.max(0, parseBRLToCents(subtotalInput) || 0);
    const discountCents = Math.max(0, parseBRLToCents(discountInput) || 0);
    const extraFeeCents = Math.max(0, parseBRLToCents(extraFeeInput) || 0);
    const signalPaidCents = isEditing
      ? editingOrder?.signalPaidCents ?? 0
      : Math.max(0, parseBRLToCents(signalPaidInput) || 0);
    const extraCostCents = Math.max(0, parseBRLToCents(extraCostInput) || 0);
    const matCost = isEditing ? editingOrder?.materialCostCents ?? 0 : estimatedMaterialCostCents;
    return calculateCustomOrderFinancials({
      subtotalCents,
      discountCents,
      extraFeeCents,
      signalPaidCents,
      materialsCostCents: matCost,
      extraCostCents,
    });
  }, [
    subtotalInput,
    discountInput,
    extraFeeInput,
    signalPaidInput,
    extraCostInput,
    estimatedMaterialCostCents,
    isEditing,
    editingOrder,
  ]);

  if (!open) return null;

  function handleSelectCustomer(customer: QuickCustomerResult) {
    setSelectedCustomer(customer);
    if (!deliveryAddress && customer.addresses.length > 0) {
      const addr = customer.addresses[0]!;
      setDeliveryAddress(
        `${addr.street}, ${addr.number} - ${addr.neighborhood}, ${addr.city}/${addr.state}`,
      );
    }
  }

  function handleAddMaterialRow() {
    if (consumables.length === 0) {
      showToast({
        tone: 'error',
        title: 'Nenhum consumível ativo cadastrado no estoque de consumo.',
      });
      return;
    }
    const first = consumables[0]!;
    setInitialMaterials((prev) => [
      ...prev,
      {
        key: `${Date.now()}-${prev.length}`,
        consumableId: first.id,
        lotId: first.lots[0]?.id ?? '',
        quantityUsed: 1,
      },
    ]);
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!isEditing && !selectedCustomer) {
      showToast({tone: 'error', title: 'Selecione o cliente da encomenda.'});
      return;
    }
    if (!title.trim() || title.trim().length < 2) {
      showToast({tone: 'error', title: 'Informe um título claro para a encomenda.'});
      return;
    }
    if (!description.trim() || description.trim().length < 3) {
      showToast({tone: 'error', title: 'Descreva os detalhes da encomenda sob medida.'});
      return;
    }

    const subtotalCents = Math.max(0, parseBRLToCents(subtotalInput) || 0);
    const discountCents = Math.max(0, parseBRLToCents(discountInput) || 0);
    const extraFeeCents = Math.max(0, parseBRLToCents(extraFeeInput) || 0);
    const signalPaidCents = Math.max(0, parseBRLToCents(signalPaidInput) || 0);
    const extraCostCents = Math.max(0, parseBRLToCents(extraCostInput) || 0);
    const parsedInst = Math.max(1, Math.min(24, Number.parseInt(installmentCount, 10) || 1));

    setSubmitting(true);
    try {
      if (isEditing && editingOrder) {
        const res = await apiFetch<{customOrder: CustomOrderSummary}>(
          `/api/v1/custom-orders/${editingOrder.id}`,
          {
            method: 'PATCH',
            body: {
              orderType,
              assignedEmployeeId: assignedEmployeeId || null,
              sellerEmployeeId: sellerEmployeeId || null,
              title: title.trim(),
              description: description.trim(),
              colorsPalette: colorsPalette.trim() || null,
              theme: theme.trim() || null,
              dimensionsText: dimensionsText.trim() || null,
              deliveryMode,
              deliveryAddress: deliveryAddress.trim() || null,
              dueDate,
              dueTime,
              subtotalCents,
              discountCents,
              extraFeeCents,
              extraCostCents,
              paymentMethod,
              installmentCount: parsedInst,
              notes: notes.trim() || null,
            },
          },
        );
        showToast({tone: 'success', title: `Encomenda ${res.customOrder.code} atualizada.`});
        onSaved(res.customOrder, false);
        onClose();
      } else {
        const res = await apiFetch<{customOrder: CustomOrderSummary}>('/api/v1/custom-orders', {
          method: 'POST',
          body: {
            orderType,
            customerId: selectedCustomer!.id,
            assignedEmployeeId: assignedEmployeeId || null,
            sellerEmployeeId: sellerEmployeeId || null,
            title: title.trim(),
            description: description.trim(),
            colorsPalette: colorsPalette.trim() || null,
            theme: theme.trim() || null,
            dimensionsText: dimensionsText.trim() || null,
            deliveryMode,
            deliveryAddress: deliveryAddress.trim() || null,
            dueDate,
            dueTime,
            subtotalCents,
            discountCents,
            extraFeeCents,
            signalPaidCents,
            paymentMethod,
            accountId: accountId || null,
            installmentCount: parsedInst,
            extraCostCents,
            notes: notes.trim() || null,
            materials: initialMaterials.map((m) => ({
              consumableId: m.consumableId,
              lotId: m.lotId || null,
              quantityUsed: Math.max(1, m.quantityUsed),
            })),
          },
        });
        showToast({
          tone: 'success',
          title: `Encomenda ${res.customOrder.code} criada com lançamento financeiro!`,
        });
        onSaved(res.customOrder, true);
        onClose();
      }
    } catch (err) {
      const msg =
        err instanceof ApiClientError
          ? err.message
          : 'Não foi possível salvar a encomenda.';
      showToast({tone: 'error', title: msg});
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={isEditing ? 'Editar encomenda sob medida' : 'Nova encomenda sob medida'}
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/65 p-4 backdrop-blur-xs"
    >
      <div className="flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4 dark:border-slate-800">
          <div>
            <h2 className="text-lg font-bold text-slate-900 dark:text-white">
              {isEditing
                ? `Editar Encomenda ${editingOrder?.code}`
                : 'Nova Encomenda Sob Medida'}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Arcos de balões, painéis sublimados, topos de bolo e kits personalizados com baixa de insumos e financeiro automático.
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
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="flex-1 space-y-5 overflow-y-auto p-6">
          {/* Cliente */}
          {!isEditing ? (
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                Cliente da Encomenda *
              </label>
              <CustomerQuickSearch
                selectedCustomer={selectedCustomer}
                onSelectCustomer={handleSelectCustomer}
              />
            </div>
          ) : (
            <div className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-2.5 text-xs dark:border-slate-800 dark:bg-slate-950">
              <span className="text-slate-500">Cliente:</span>{' '}
              <strong className="text-slate-900 dark:text-white">{editingOrder?.customerName}</strong>
              {editingOrder?.customerPhone ? (
                <span className="ml-2 font-mono text-slate-500">{editingOrder.customerPhone}</span>
              ) : null}
            </div>
          )}

          {/* Tipo, Titulo e Tema */}
          <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
            <FormField label="Tipo de Produção *" htmlFor="co-type">
              <select
                id="co-type"
                value={orderType}
                onChange={(e) => setOrderType(e.target.value as CustomOrderType)}
                className="min-h-[42px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-violet-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              >
                {(Object.keys(CUSTOM_ORDER_TYPE_LABELS) as CustomOrderType[]).map((key) => (
                  <option key={key} value={key}>
                    {CUSTOM_ORDER_TYPE_LABELS[key]}
                  </option>
                ))}
              </select>
            </FormField>

            <div className="md:col-span-2">
              <FormField label="Título do Pedido *" htmlFor="co-title">
                <input
                  id="co-title"
                  type="text"
                  required
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="Ex.: Arco Desconstruído 3m Rose Gold + Painel Redondo"
                  className="min-h-[42px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-violet-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                />
              </FormField>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
            <FormField label="Tema da Festa" htmlFor="co-theme">
              <input
                id="co-theme"
                type="text"
                value={theme}
                onChange={(e) => setTheme(e.target.value)}
                placeholder="Ex.: Jardim Encantado / Stitch / 15 Anos"
                className="min-h-[42px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-violet-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              />
            </FormField>

            <FormField label="Paleta de Cores" htmlFor="co-colors">
              <input
                id="co-colors"
                type="text"
                value={colorsPalette}
                onChange={(e) => setColorsPalette(e.target.value)}
                placeholder="Ex.: Rose Gold, Branco Areia e Dourado Cromado"
                className="min-h-[42px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-violet-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              />
            </FormField>

            <FormField label="Dimensões / Medidas" htmlFor="co-dim">
              <input
                id="co-dim"
                type="text"
                value={dimensionsText}
                onChange={(e) => setDimensionsText(e.target.value)}
                placeholder="Ex.: Arco 3,2m · Painel 1,50m diâmetro"
                className="min-h-[42px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-violet-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              />
            </FormField>
          </div>

          <FormField label="Especificação Detalhada para Produção *" htmlFor="co-desc">
            <textarea
              id="co-desc"
              rows={3}
              required
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Detalhe modelos de balões, apliques, texto do topo/painel, acabamento e recomendações da cliente..."
              className="w-full rounded-xl border border-slate-300 bg-white p-3 text-sm text-slate-900 focus:border-violet-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
            />
          </FormField>

          {/* Prazo, Entrega e Equipe */}
          <div className="grid grid-cols-1 gap-4 md:grid-cols-4">
            <FormField label="Data de Entrega / Retirada *" htmlFor="co-due-date">
              <input
                id="co-due-date"
                type="date"
                required
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
                className="min-h-[42px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm font-mono text-slate-900 focus:border-violet-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              />
            </FormField>

            <FormField label="Horário *" htmlFor="co-due-time">
              <input
                id="co-due-time"
                type="time"
                required
                value={dueTime}
                onChange={(e) => setDueTime(e.target.value)}
                className="min-h-[42px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm font-mono text-slate-900 focus:border-violet-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              />
            </FormField>

            <FormField label="Modo de Entrega" htmlFor="co-delivery-mode">
              <select
                id="co-delivery-mode"
                value={deliveryMode}
                onChange={(e) => setDeliveryMode(e.target.value as CustomOrderDeliveryMode)}
                className="min-h-[42px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-violet-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              >
                {(Object.keys(CUSTOM_ORDER_DELIVERY_MODE_LABELS) as CustomOrderDeliveryMode[]).map(
                  (mode) => (
                    <option key={mode} value={mode}>
                      {CUSTOM_ORDER_DELIVERY_MODE_LABELS[mode]}
                    </option>
                  ),
                )}
              </select>
            </FormField>

            <FormField label="Responsável Produção" htmlFor="co-assigned">
              <select
                id="co-assigned"
                value={assignedEmployeeId}
                onChange={(e) => setAssignedEmployeeId(e.target.value)}
                className="min-h-[42px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-violet-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              >
                <option value="">A definir na fila</option>
                {employees.map((emp) => (
                  <option key={emp.id} value={emp.id}>
                    {emp.name} {emp.jobTitle ? `(${emp.jobTitle})` : ''}
                  </option>
                ))}
              </select>
            </FormField>
          </div>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
            <div className="md:col-span-2">
              <FormField label="Endereço de Entrega / Montagem (se aplicável)" htmlFor="co-address">
                <input
                  id="co-address"
                  type="text"
                  value={deliveryAddress}
                  onChange={(e) => setDeliveryAddress(e.target.value)}
                  placeholder="Preenchido automaticamente pelo cadastro do cliente ou informe aqui"
                  className="min-h-[42px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-violet-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                />
              </FormField>
            </div>

            <FormField label="Vendedora / Atendente" htmlFor="co-seller">
              <select
                id="co-seller"
                value={sellerEmployeeId}
                onChange={(e) => setSellerEmployeeId(e.target.value)}
                className="min-h-[42px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-violet-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              >
                <option value="">Usuário logado</option>
                {employees.map((emp) => (
                  <option key={emp.id} value={emp.id}>
                    {emp.name}
                  </option>
                ))}
              </select>
            </FormField>
          </div>

          {/* Valores, Sinal, Custo Extra e Margem Preview */}
          <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-950/60">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                Valores, Sinal Financeiro e Margem Prevista
              </h3>
              <div className="flex flex-wrap items-center gap-3 font-mono text-xs tabular-nums">
                <span className="text-slate-600 dark:text-slate-300">
                  Total:{' '}
                  <strong className="text-slate-900 dark:text-white">
                    {formatBRL(previewFin.totalCents)}
                  </strong>
                </span>
                <span className="text-slate-600 dark:text-slate-300">
                  Saldo Restante:{' '}
                  <strong className="text-amber-600 dark:text-amber-400">
                    {formatBRL(previewFin.remainingCents)}
                  </strong>
                </span>
                <span className="text-slate-600 dark:text-slate-300">
                  Lucro Est.:{' '}
                  <strong
                    className={
                      previewFin.profitCents >= 0
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-rose-600 dark:text-rose-400'
                    }
                  >
                    {formatBRL(previewFin.profitCents)} ({(previewFin.marginBps / 100).toFixed(1)}%)
                  </strong>
                </span>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
              <FormField label="Valor Base (R$)" htmlFor="co-subtotal">
                <input
                  id="co-subtotal"
                  type="text"
                  value={subtotalInput}
                  onChange={(e) => setSubtotalInput(e.target.value)}
                  className="min-h-[40px] w-full rounded-xl border border-slate-300 bg-white px-3 font-mono text-sm tabular-nums dark:border-slate-700 dark:bg-slate-900"
                />
              </FormField>

              <FormField label="Desconto (R$)" htmlFor="co-discount">
                <input
                  id="co-discount"
                  type="text"
                  value={discountInput}
                  onChange={(e) => setDiscountInput(e.target.value)}
                  className="min-h-[40px] w-full rounded-xl border border-slate-300 bg-white px-3 font-mono text-sm tabular-nums dark:border-slate-700 dark:bg-slate-900"
                />
              </FormField>

              <FormField label="Taxa Entrega/Extra (R$)" htmlFor="co-extra-fee">
                <input
                  id="co-extra-fee"
                  type="text"
                  value={extraFeeInput}
                  onChange={(e) => setExtraFeeInput(e.target.value)}
                  className="min-h-[40px] w-full rounded-xl border border-slate-300 bg-white px-3 font-mono text-sm tabular-nums dark:border-slate-700 dark:bg-slate-900"
                />
              </FormField>

              <FormField
                label={isEditing ? 'Já Recebido (R$)' : 'Sinal Pago Agora (R$)'}
                htmlFor="co-signal"
              >
                <input
                  id="co-signal"
                  type="text"
                  disabled={isEditing}
                  value={signalPaidInput}
                  onChange={(e) => setSignalPaidInput(e.target.value)}
                  className="min-h-[40px] w-full rounded-xl border border-slate-300 bg-white px-3 font-mono text-sm tabular-nums disabled:opacity-60 dark:border-slate-700 dark:bg-slate-900"
                />
              </FormField>

              <FormField label="Custo Extra / Mão de Obra (R$)" htmlFor="co-extra-cost">
                <input
                  id="co-extra-cost"
                  type="text"
                  value={extraCostInput}
                  onChange={(e) => setExtraCostInput(e.target.value)}
                  className="min-h-[40px] w-full rounded-xl border border-slate-300 bg-white px-3 font-mono text-sm tabular-nums dark:border-slate-700 dark:bg-slate-900"
                />
              </FormField>
            </div>

            <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-3">
              <FormField label="Forma de Pagamento Principal" htmlFor="co-pay-method">
                <select
                  id="co-pay-method"
                  value={paymentMethod}
                  onChange={(e) => setPaymentMethod(e.target.value as FinancePaymentMethod)}
                  className="min-h-[40px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm dark:border-slate-700 dark:bg-slate-900"
                >
                  {CUSTOM_ORDER_PAYMENT_METHODS.map((pm) => (
                    <option key={pm.value} value={pm.value}>
                      {pm.label}
                    </option>
                  ))}
                </select>
              </FormField>

              {!isEditing && (
                <FormField label="Conta de Entrada do Sinal" htmlFor="co-account">
                  <select
                    id="co-account"
                    value={accountId}
                    onChange={(e) => setAccountId(e.target.value)}
                    className="min-h-[40px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm dark:border-slate-700 dark:bg-slate-900"
                  >
                    <option value="">Conta padrão ativa</option>
                    {accounts.map((acc) => (
                      <option key={acc.id} value={acc.id}>
                        {acc.name} ({formatBRL(acc.currentBalanceCents)})
                      </option>
                    ))}
                  </select>
                </FormField>
              )}

              <FormField label="Parcelas do Saldo Restante" htmlFor="co-installments">
                <input
                  id="co-installments"
                  type="number"
                  min={1}
                  max={24}
                  value={installmentCount}
                  onChange={(e) => setInstallmentCount(e.target.value)}
                  className="min-h-[40px] w-full rounded-xl border border-slate-300 bg-white px-3 font-mono text-sm tabular-nums dark:border-slate-700 dark:bg-slate-900"
                />
              </FormField>
            </div>
          </div>

          {/* Baixa inicial opcional de consumiveis (apenas na criacao) */}
          {!isEditing && (
            <div className="rounded-2xl border border-slate-200 p-4 dark:border-slate-800">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="flex items-center gap-1.5 text-sm font-bold text-slate-900 dark:text-white">
                    <PackageCheck className="h-4 w-4 text-violet-600" />
                    Insumos Iniciais da Produção (opcional)
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Baixe pacotes de balões, fitas, gás hélio ou papéis agora — ou faça no painel de insumos depois.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleAddMaterialRow}
                  className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-violet-300 bg-violet-50 px-3 text-xs font-bold text-violet-700 hover:bg-violet-100 dark:border-violet-800 dark:bg-violet-950/60 dark:text-violet-300 cursor-pointer"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Adicionar Insumo
                </button>
              </div>

              {initialMaterials.length > 0 && (
                <div className="mt-3 space-y-2">
                  {initialMaterials.map((row) => {
                    const item = consumables.find((c) => c.id === row.consumableId);
                    const estCost = item
                      ? item.usageUnitCostCents * Math.max(1, row.quantityUsed)
                      : 0;
                    return (
                      <div
                        key={row.key}
                        className="grid grid-cols-1 items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 p-2.5 md:grid-cols-12 dark:border-slate-800 dark:bg-slate-950"
                      >
                        <div className="md:col-span-5">
                          <select
                            value={row.consumableId}
                            onChange={(e) => {
                              const nextItem = consumables.find((c) => c.id === e.target.value);
                              setInitialMaterials((prev) =>
                                prev.map((it) =>
                                  it.key === row.key
                                    ? {
                                        ...it,
                                        consumableId: e.target.value,
                                        lotId: nextItem?.lots[0]?.id ?? '',
                                      }
                                    : it,
                                ),
                              );
                            }}
                            className="min-h-[36px] w-full rounded-lg border border-slate-300 bg-white px-2.5 text-xs dark:border-slate-700 dark:bg-slate-900"
                          >
                            {consumables.map((c) => (
                              <option key={c.id} value={c.id}>
                                {c.name} (Disp: {c.currentStockQty} {c.usageUnit} ·{' '}
                                {formatBRL(c.usageUnitCostCents)}/{c.usageUnit})
                              </option>
                            ))}
                          </select>
                        </div>

                        <div className="md:col-span-3">
                          <select
                            value={row.lotId}
                            onChange={(e) =>
                              setInitialMaterials((prev) =>
                                prev.map((it) =>
                                  it.key === row.key ? {...it, lotId: e.target.value} : it,
                                ),
                              )
                            }
                            className="min-h-[36px] w-full rounded-lg border border-slate-300 bg-white px-2.5 text-xs dark:border-slate-700 dark:bg-slate-900"
                          >
                            <option value="">Sem lote específico</option>
                            {(item?.lots ?? []).map((lot) => (
                              <option key={lot.id} value={lot.id}>
                                {lot.lotCode} (Rest: {lot.remainingQty})
                              </option>
                            ))}
                          </select>
                        </div>

                        <div className="md:col-span-2">
                          <input
                            type="number"
                            min={1}
                            value={row.quantityUsed}
                            onChange={(e) =>
                              setInitialMaterials((prev) =>
                                prev.map((it) =>
                                  it.key === row.key
                                    ? {
                                        ...it,
                                        quantityUsed: Math.max(
                                          1,
                                          Number.parseInt(e.target.value, 10) || 1,
                                        ),
                                      }
                                    : it,
                                ),
                              )
                            }
                            className="min-h-[36px] w-full rounded-lg border border-slate-300 bg-white px-2.5 font-mono text-xs tabular-nums dark:border-slate-700 dark:bg-slate-900"
                          />
                        </div>

                        <div className="flex items-center justify-between gap-2 md:col-span-2">
                          <span className="font-mono text-xs font-semibold tabular-nums text-slate-700 dark:text-slate-300">
                            {formatBRL(estCost)}
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              setInitialMaterials((prev) => prev.filter((it) => it.key !== row.key))
                            }
                            aria-label="Remover insumo"
                            className="rounded-lg p-1.5 text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/50 cursor-pointer"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          <FormField label="Observações Gerais" htmlFor="co-notes">
            <textarea
              id="co-notes"
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Anotações internas ou combinações especiais com o cliente..."
              className="w-full rounded-xl border border-slate-300 bg-white p-3 text-sm text-slate-900 focus:border-violet-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
            />
          </FormField>

          <div className="flex flex-wrap items-center justify-end gap-3 border-t border-slate-200 pt-4 dark:border-slate-800">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[42px] rounded-xl border border-slate-300 px-5 text-sm font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="min-h-[42px] rounded-xl bg-violet-600 px-6 text-sm font-bold text-white shadow-xs hover:bg-violet-700 disabled:opacity-50 cursor-pointer"
            >
              {submitting
                ? 'Salvando...'
                : isEditing
                  ? 'Salvar Alterações'
                  : 'Registrar Encomenda'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
