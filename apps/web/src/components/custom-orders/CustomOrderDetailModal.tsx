import {useQuery, useQueryClient} from '@tanstack/react-query';
import {
  CUSTOM_ORDER_DELIVERY_MODE_LABELS,
  CUSTOM_ORDER_KANBAN_STAGES,
  CUSTOM_ORDER_STAGE_META,
  CUSTOM_ORDER_TYPE_LABELS,
  formatBRL,
  formatDateBR,
  formatDateTimeBR,
  parseBRLToCents,
  type CustomOrderStage,
  type FinancePaymentMethod,
} from '@zinc/shared';
import {
  ArrowRight,
  Ban,
  CreditCard,
  Download,
  Edit3,
  FileSignature,
  Image as ImageIcon,
  MessageCircle,
  PackageMinus,
  RotateCcw,
  Truck,
  X,
} from 'lucide-react';
import {useEffect, useState, type FormEvent} from 'react';
import {useNavigate} from 'react-router-dom';
import {useAuth} from '../../context/AuthContext.js';
import {apiFetch, ApiClientError} from '../../lib/api.js';
import {AttachmentsPanel} from '../people/AttachmentsPanel.js';
import {StatusBadge, useToast} from '../ui/index.js';
import {
  CUSTOM_ORDER_PAYMENT_METHODS,
  downloadCustomOrderPdf,
  type CustomOrderBootstrapResponse,
  type CustomOrderDetail,
  type CustomOrderSummary,
} from './custom-order-types.js';

type DetailTab = 'PRODUCTION' | 'MATERIALS' | 'FINANCE' | 'PHOTOS';

export function CustomOrderDetailModal({
  orderId,
  onClose,
  onEdit,
  onChanged,
}: {
  orderId: string | null;
  onClose: () => void;
  onEdit?: (order: CustomOrderSummary) => void;
  onChanged?: () => void;
}) {
  const {hasPermission} = useAuth();
  const {showToast} = useToast();
  const queryClient = useQueryClient();
  const navigate = useNavigate();

  const canEdit = hasPermission('orders:edit');
  const canReceivePayment =
    hasPermission('orders:edit') ||
    hasPermission('finance:settle') ||
    hasPermission('pos:operate');
  const canEmitContract =
    hasPermission('orders:edit') || hasPermission('contracts:edit');

  const [activeTab, setActiveTab] = useState<DetailTab>('PRODUCTION');
  const [busyAction, setBusyAction] = useState(false);

  // Mudança de etapa / entrega / cancelamento
  const [assignedEmployeeId, setAssignedEmployeeId] = useState('');
  const [deliveredToName, setDeliveredToName] = useState('');
  const [deliveryNotes, setDeliveryNotes] = useState('');
  const [cancelPanelOpen, setCancelPanelOpen] = useState(false);
  const [cancellationReason, setCancellationReason] = useState('');
  const [cancelOpenFinance, setCancelOpenFinance] = useState(true);

  // Baixa de insumos
  const [matConsumableId, setMatConsumableId] = useState('');
  const [matLotId, setMatLotId] = useState('');
  const [matQty, setMatQty] = useState('1');
  const [matNotes, setMatNotes] = useState('');

  // Pagamento direto na encomenda
  const [payAmountInput, setPayAmountInput] = useState('');
  const [payMethod, setPayMethod] = useState<FinancePaymentMethod>('PIX');
  const [payAccountId, setPayAccountId] = useState('');
  const [payNotes, setPayNotes] = useState('');

  const detailQuery = useQuery({
    queryKey: ['custom-order-detail', orderId],
    queryFn: () =>
      apiFetch<{customOrder: CustomOrderDetail}>(`/api/v1/custom-orders/${orderId}`),
    enabled: Boolean(orderId),
  });

  const bootstrapQuery = useQuery({
    queryKey: ['custom-orders-bootstrap'],
    queryFn: () => apiFetch<CustomOrderBootstrapResponse>('/api/v1/custom-orders/bootstrap'),
    enabled: Boolean(orderId),
  });

  const order = detailQuery.data?.customOrder ?? null;
  const consumables = bootstrapQuery.data?.consumables ?? [];
  const employees = bootstrapQuery.data?.employees ?? [];
  const accounts = bootstrapQuery.data?.accounts ?? [];

  useEffect(() => {
    if (!order) return;
    setAssignedEmployeeId(order.assignedEmployeeId ?? '');
    setDeliveredToName(order.deliveredToName ?? order.customerName);
    setDeliveryNotes(order.deliveryNotes ?? '');
    setPayAmountInput(
      order.remainingCents > 0
        ? (order.remainingCents / 100).toFixed(2).replace('.', ',')
        : '0,00',
    );
    setPayAccountId(order.accountId ?? accounts[0]?.id ?? '');
    setCancelPanelOpen(false);
    setCancellationReason('');
  }, [order?.id, order?.remainingCents]);

  useEffect(() => {
    if (!matConsumableId && consumables.length > 0) {
      setMatConsumableId(consumables[0]!.id);
      setMatLotId((consumables[0]?.lots ?? [])[0]?.id ?? '');
    }
  }, [consumables, matConsumableId]);

  if (!orderId) return null;

  async function refreshAll() {
    await Promise.all([
      queryClient.invalidateQueries({queryKey: ['custom-order-detail', orderId]}),
      queryClient.invalidateQueries({queryKey: ['custom-orders-list']}),
      queryClient.invalidateQueries({queryKey: ['custom-orders-bootstrap']}),
      queryClient.invalidateQueries({queryKey: ['rental-operational-summary']}),
      queryClient.invalidateQueries({queryKey: ['commercial-central']}),
      queryClient.invalidateQueries({queryKey: ['pos-bootstrap']}),
    ]);
    onChanged?.();
  }

  async function handleMoveStage(toStage: CustomOrderStage) {
    if (!order) return;
    if (toStage === 'CANCELLED' && !cancellationReason.trim()) {
      showToast({tone: 'error', title: 'Informe o motivo do cancelamento.'});
      return;
    }

    setBusyAction(true);
    try {
      await apiFetch(`/api/v1/custom-orders/${order.id}/move-stage`, {
        method: 'POST',
        body: {
          toStage,
          assignedEmployeeId: assignedEmployeeId || null,
          deliveredToName:
            toStage === 'DELIVERED' || toStage === 'CLOSED'
              ? deliveredToName.trim() || order.customerName
              : undefined,
          deliveryNotes:
            toStage === 'DELIVERED' || toStage === 'CLOSED'
              ? deliveryNotes.trim() || null
              : undefined,
          cancellationReason:
            toStage === 'CANCELLED' ? cancellationReason.trim() : undefined,
          cancelOpenFinance: toStage === 'CANCELLED' ? cancelOpenFinance : true,
        },
      });
      showToast({
        tone: 'success',
        title: `Etapa atualizada para "${CUSTOM_ORDER_STAGE_META[toStage].label}".`,
      });
      setCancelPanelOpen(false);
      await refreshAll();
    } catch (err) {
      showToast({
        tone: 'error',
        title: err instanceof ApiClientError ? err.message : 'Erro ao mover etapa.',
      });
    } finally {
      setBusyAction(false);
    }
  }

  async function handleAddMaterial(e: FormEvent) {
    e.preventDefault();
    if (!order || !matConsumableId) return;
    const qty = Math.max(1, Number.parseInt(matQty, 10) || 1);
    setBusyAction(true);
    try {
      await apiFetch(`/api/v1/custom-orders/${order.id}/materials`, {
        method: 'POST',
        body: {
          consumableId: matConsumableId,
          lotId: matLotId || null,
          quantityUsed: qty,
          notes: matNotes.trim() || null,
        },
      });
      setMatQty('1');
      setMatNotes('');
      showToast({tone: 'success', title: 'Insumo baixado do estoque e margem recalculada!'});
      await refreshAll();
    } catch (err) {
      showToast({
        tone: 'error',
        title: err instanceof ApiClientError ? err.message : 'Erro ao baixar material.',
      });
    } finally {
      setBusyAction(false);
    }
  }

  async function handleReverseMaterial(materialId: string) {
    if (!order) return;
    setBusyAction(true);
    try {
      await apiFetch(`/api/v1/custom-orders/${order.id}/materials/${materialId}`, {
        method: 'DELETE',
      });
      showToast({tone: 'success', title: 'Material estornado para o estoque com sucesso.'});
      await refreshAll();
    } catch (err) {
      showToast({
        tone: 'error',
        title: err instanceof ApiClientError ? err.message : 'Erro ao estornar material.',
      });
    } finally {
      setBusyAction(false);
    }
  }

  async function handleRegisterPayment(e: FormEvent) {
    e.preventDefault();
    if (!order) return;
    const amountCents = Math.max(0, parseBRLToCents(payAmountInput) || 0);
    if (amountCents <= 0) {
      showToast({tone: 'error', title: 'Informe um valor de recebimento maior que zero.'});
      return;
    }
    setBusyAction(true);
    try {
      await apiFetch(`/api/v1/custom-orders/${order.id}/payments`, {
        method: 'POST',
        body: {
          amountCents,
          paymentMethod: payMethod,
          accountId: payAccountId || null,
          notes: payNotes.trim() || null,
        },
      });
      setPayNotes('');
      showToast({tone: 'success', title: `Recebimento de ${formatBRL(amountCents)} registrado!`});
      await refreshAll();
    } catch (err) {
      showToast({
        tone: 'error',
        title: err instanceof ApiClientError ? err.message : 'Erro ao registrar pagamento.',
      });
    } finally {
      setBusyAction(false);
    }
  }

  async function handleGenerateContract() {
    if (!order) return;
    setBusyAction(true);
    try {
      const res = await apiFetch<{contract: {id: string; code: string}}>(
        `/api/v1/custom-orders/${order.id}/generate-contract`,
        {method: 'POST', body: {}},
      );
      showToast({
        tone: 'success',
        title: `Contrato ${res.contract.code} gerado e vinculado à encomenda!`,
      });
      await refreshAll();
    } catch (err) {
      showToast({
        tone: 'error',
        title: err instanceof ApiClientError ? err.message : 'Erro ao gerar contrato.',
      });
    } finally {
      setBusyAction(false);
    }
  }

  async function handleDownloadPdf(kind: 'RECEIPT' | 'DELIVERY_PROOF') {
    if (!order) return;
    try {
      await downloadCustomOrderPdf(order.id, order.code, kind);
    } catch (err) {
      showToast({
        tone: 'error',
        title: err instanceof ApiClientError ? err.message : 'Falha ao gerar PDF.',
      });
    }
  }

  const selectedConsumable = consumables.find((c) => c.id === matConsumableId);
  const currentStageIndex = order
    ? CUSTOM_ORDER_KANBAN_STAGES.indexOf(order.stage as (typeof CUSTOM_ORDER_KANBAN_STAGES)[number])
    : -1;
  const nextStage =
    currentStageIndex >= 0 && currentStageIndex < CUSTOM_ORDER_KANBAN_STAGES.length - 1
      ? CUSTOM_ORDER_KANBAN_STAGES[currentStageIndex + 1]!
      : null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Detalhes da encomenda sob medida"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/65 p-4 backdrop-blur-xs"
    >
      <div className="flex max-h-[90vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900">
        {detailQuery.isLoading || !order ? (
          <div className="flex items-center justify-between p-6">
            <span className="text-sm text-slate-500">Carregando detalhes da encomenda...</span>
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        ) : (
          <>
            {/* Header */}
            <div className="border-b border-slate-200 px-6 py-4 dark:border-slate-800">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-xs font-bold text-violet-700 dark:text-violet-300">
                      {order.code}
                    </span>
                    <StatusBadge
                      label={CUSTOM_ORDER_STAGE_META[order.stage]?.label ?? order.stage}
                      tone={CUSTOM_ORDER_STAGE_META[order.stage]?.tone ?? 'neutral'}
                    />
                    <span className="rounded-lg border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] font-semibold text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200">
                      {CUSTOM_ORDER_TYPE_LABELS[order.orderType] ?? order.orderType}
                    </span>
                    {order.delay?.isOverdue && (
                      <StatusBadge label={order.delay?.alertLabel ?? 'Em atraso'} tone="danger" />
                    )}
                    {order.delay?.isDueToday && (
                      <StatusBadge label={order.delay?.alertLabel ?? 'Entrega hoje'} tone="warning" />
                    )}
                  </div>
                  <h2 className="text-lg font-bold text-slate-900 dark:text-white">
                    {order.title}
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Cliente: <strong className="text-slate-800 dark:text-slate-200">{order.customerName}</strong>
                    {order.customerPhone ? ` · ${order.customerPhone}` : ''} · Prazo:{' '}
                    <span className="font-mono font-semibold text-slate-800 dark:text-slate-200">
                      {formatDateBR(order.dueDate)} às {order.dueTime}
                    </span>
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {order.whatsappUrl && (
                    <a
                      href={order.whatsappUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-emerald-300 bg-emerald-50 px-3 text-xs font-bold text-emerald-800 hover:bg-emerald-100 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-200"
                    >
                      <MessageCircle className="h-3.5 w-3.5" />
                      WhatsApp
                    </a>
                  )}
                  <button
                    type="button"
                    onClick={() => void handleDownloadPdf('RECEIPT')}
                    className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 cursor-pointer"
                  >
                    <Download className="h-3.5 w-3.5" />
                    Recibo PDF
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDownloadPdf('DELIVERY_PROOF')}
                    className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 cursor-pointer"
                  >
                    <Truck className="h-3.5 w-3.5" />
                    Comprovante Entrega
                  </button>
                  {canEdit && onEdit && order.stage !== 'CANCELLED' && (
                    <button
                      type="button"
                      onClick={() => onEdit(order)}
                      className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-violet-300 bg-violet-50 px-3 text-xs font-bold text-violet-700 hover:bg-violet-100 dark:border-violet-800 dark:bg-violet-950/60 dark:text-violet-300 cursor-pointer"
                    >
                      <Edit3 className="h-3.5 w-3.5" />
                      Editar
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={onClose}
                    aria-label="Fechar"
                    className="rounded-xl p-1.5 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    <X className="h-5 w-5" />
                  </button>
                </div>
              </div>

              {/* Abas */}
              <div role="tablist" className="mt-4 flex flex-wrap gap-1.5">
                {[
                  {id: 'PRODUCTION' as const, label: 'Produção & Entrega'},
                  {
                    id: 'MATERIALS' as const,
                    label: `Insumos & Margem (${(order.materials ?? []).filter((m) => !m.reversedAt).length})`,
                  },
                  {id: 'FINANCE' as const, label: 'Financeiro & Contrato'},
                  {id: 'PHOTOS' as const, label: `Fotos de Referência (${order.attachmentsCount})`},
                ].map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={activeTab === tab.id}
                    onClick={() => setActiveTab(tab.id)}
                    className={`rounded-xl px-3.5 py-2 text-xs font-bold transition-colors cursor-pointer ${
                      activeTab === tab.id
                        ? 'bg-violet-600 text-white'
                        : 'border border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-300'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Body */}
            <div className="flex-1 space-y-5 overflow-y-auto p-6">
              {activeTab === 'PRODUCTION' && (
                <div className="space-y-5">
                  {/* Barra de Etapas + Avanco */}
                  {canEdit && (
                    <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-950/60">
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="flex flex-wrap items-center gap-2">
                          <label
                            htmlFor="co-detail-assigned"
                            className="text-xs font-semibold text-slate-600 dark:text-slate-300"
                          >
                            Responsável:
                          </label>
                          <select
                            id="co-detail-assigned"
                            value={assignedEmployeeId}
                            onChange={(e) => setAssignedEmployeeId(e.target.value)}
                            className="min-h-[36px] rounded-xl border border-slate-300 bg-white px-2.5 text-xs dark:border-slate-700 dark:bg-slate-900"
                          >
                            <option value="">Sem responsável definido</option>
                            {employees.map((emp) => (
                              <option key={emp.id} value={emp.id}>
                                {emp.name}
                              </option>
                            ))}
                          </select>
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          {nextStage && order.stage !== 'CANCELLED' && (
                            <button
                              type="button"
                              disabled={busyAction}
                              onClick={() => void handleMoveStage(nextStage)}
                              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl bg-violet-600 px-4 text-xs font-bold text-white hover:bg-violet-700 disabled:opacity-50 cursor-pointer"
                            >
                              Avançar para {CUSTOM_ORDER_STAGE_META[nextStage].label}
                              <ArrowRight className="h-3.5 w-3.5" />
                            </button>
                          )}

                          {order.stage !== 'CANCELLED' ? (
                            <button
                              type="button"
                              onClick={() => setCancelPanelOpen((v) => !v)}
                              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-rose-300 bg-rose-50 px-3 text-xs font-bold text-rose-700 hover:bg-rose-100 dark:border-rose-800 dark:bg-rose-950/60 dark:text-rose-300 cursor-pointer"
                            >
                              <Ban className="h-3.5 w-3.5" />
                              Cancelar Encomenda
                            </button>
                          ) : (
                            <button
                              type="button"
                              disabled={busyAction}
                              onClick={() => void handleMoveStage('RECEIVED')}
                              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 text-xs font-bold text-white hover:bg-emerald-700 cursor-pointer"
                            >
                              <RotateCcw className="h-3.5 w-3.5" />
                              Reabrir Encomenda
                            </button>
                          )}
                        </div>
                      </div>

                      {/* Selecao rapida de etapa Kanban + confirmacao de entrega */}
                      {order.stage !== 'CANCELLED' && (
                        <div className="mt-3 flex flex-wrap gap-1.5">
                          {CUSTOM_ORDER_KANBAN_STAGES.map((st) => {
                            const active = order.stage === st;
                            return (
                              <button
                                key={st}
                                type="button"
                                disabled={busyAction || active}
                                onClick={() => void handleMoveStage(st)}
                                className={`rounded-xl px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                                  active
                                    ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900'
                                    : 'border border-slate-200 bg-white text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'
                                }`}
                              >
                                {CUSTOM_ORDER_STAGE_META[st].label}
                              </button>
                            );
                          })}
                        </div>
                      )}

                      {(order.stage === 'READY' || order.stage === 'DELIVERED') && (
                        <div className="mt-3 grid grid-cols-1 gap-3 border-t border-slate-200 pt-3 md:grid-cols-2 dark:border-slate-800">
                          <div>
                            <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                              Recebido / Retirado por (Comprovante de Entrega)
                            </label>
                            <input
                              type="text"
                              value={deliveredToName}
                              onChange={(e) => setDeliveredToName(e.target.value)}
                              className="min-h-[36px] w-full rounded-xl border border-slate-300 bg-white px-3 text-xs dark:border-slate-700 dark:bg-slate-900"
                            />
                          </div>
                          <div>
                            <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                              Observação de Entrega / Montagem
                            </label>
                            <input
                              type="text"
                              value={deliveryNotes}
                              onChange={(e) => setDeliveryNotes(e.target.value)}
                              placeholder="Ex.: Entregue no salão com arco conferido e intacto"
                              className="min-h-[36px] w-full rounded-xl border border-slate-300 bg-white px-3 text-xs dark:border-slate-700 dark:bg-slate-900"
                            />
                          </div>
                        </div>
                      )}

                      {cancelPanelOpen && (
                        <div className="mt-3 space-y-2 rounded-xl border border-rose-300 bg-rose-50/80 p-3 dark:border-rose-800 dark:bg-rose-950/40">
                          <label className="block text-xs font-bold text-rose-800 dark:text-rose-200">
                            Motivo do Cancelamento *
                          </label>
                          <input
                            type="text"
                            value={cancellationReason}
                            onChange={(e) => setCancellationReason(e.target.value)}
                            placeholder="Ex.: Evento adiado pela cliente"
                            className="min-h-[36px] w-full rounded-xl border border-rose-300 bg-white px-3 text-xs dark:border-rose-800 dark:bg-slate-950"
                          />
                          <label className="flex items-center gap-2 text-xs text-rose-800 dark:text-rose-200">
                            <input
                              type="checkbox"
                              checked={cancelOpenFinance}
                              onChange={(e) => setCancelOpenFinance(e.target.checked)}
                            />
                            Cancelar parcelas financeiras ainda em aberto (preserva sinais já pagos)
                          </label>
                          <div className="flex justify-end gap-2">
                            <button
                              type="button"
                              onClick={() => setCancelPanelOpen(false)}
                              className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 cursor-pointer"
                            >
                              Voltar
                            </button>
                            <button
                              type="button"
                              disabled={busyAction}
                              onClick={() => void handleMoveStage('CANCELLED')}
                              className="rounded-lg bg-rose-600 px-3.5 py-1.5 text-xs font-bold text-white hover:bg-rose-700 cursor-pointer"
                            >
                              Confirmar Cancelamento
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Ficha Técnica */}
                  <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                    <div className="space-y-2 rounded-2xl border border-slate-200 p-4 dark:border-slate-800">
                      <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                        Especificações de Produção
                      </h3>
                      <p className="text-sm leading-relaxed text-slate-800 dark:text-slate-200">
                        {order.description}
                      </p>
                      <dl className="grid grid-cols-2 gap-2 pt-2 text-xs">
                        <div>
                          <dt className="text-slate-500">Tema</dt>
                          <dd className="font-semibold text-slate-900 dark:text-white">
                            {order.theme || '—'}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-slate-500">Paleta de Cores</dt>
                          <dd className="font-semibold text-slate-900 dark:text-white">
                            {order.colorsPalette || '—'}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-slate-500">Dimensões</dt>
                          <dd className="font-semibold text-slate-900 dark:text-white">
                            {order.dimensionsText || '—'}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-slate-500">Vendedora</dt>
                          <dd className="font-semibold text-slate-900 dark:text-white">
                            {order.sellerName || '—'}
                          </dd>
                        </div>
                      </dl>
                    </div>

                    <div className="space-y-2 rounded-2xl border border-slate-200 p-4 dark:border-slate-800">
                      <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                        Logística & Entrega
                      </h3>
                      <dl className="space-y-1.5 text-xs">
                        <div className="flex justify-between gap-2">
                          <dt className="text-slate-500">Modalidade:</dt>
                          <dd className="font-semibold text-slate-900 dark:text-white">
                            {CUSTOM_ORDER_DELIVERY_MODE_LABELS[order.deliveryMode] ?? order.deliveryMode}
                          </dd>
                        </div>
                        <div className="flex justify-between gap-2">
                          <dt className="text-slate-500">Data e Hora:</dt>
                          <dd className="font-mono font-semibold text-slate-900 dark:text-white">
                            {formatDateBR(order.dueDate)} às {order.dueTime}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-slate-500">Endereço:</dt>
                          <dd className="font-medium text-slate-800 dark:text-slate-200">
                            {order.deliveryAddress || 'Retirada presencial na ZiNC Decorações & Festas'}
                          </dd>
                        </div>
                        {order.deliveredToName && (
                          <div>
                            <dt className="text-slate-500">Recebido por:</dt>
                            <dd className="font-semibold text-emerald-700 dark:text-emerald-300">
                              {order.deliveredToName}
                            </dd>
                          </div>
                        )}
                        {order.notes && (
                          <div>
                            <dt className="text-slate-500">Observações:</dt>
                            <dd className="text-slate-700 dark:text-slate-300">{order.notes}</dd>
                          </div>
                        )}
                      </dl>
                    </div>
                  </div>

                  {/* Histórico da Produção */}
                  <div className="rounded-2xl border border-slate-200 p-4 dark:border-slate-800">
                    <h3 className="mb-3 text-xs font-bold uppercase tracking-wider text-slate-500">
                      Linha do Tempo da Encomenda
                    </h3>
                    <div className="space-y-2">
                      {(order.events ?? []).map((ev) => (
                        <div
                          key={ev.id}
                          className="flex flex-wrap items-start justify-between gap-2 rounded-xl border border-slate-100 bg-slate-50/70 px-3 py-2 text-xs dark:border-slate-800 dark:bg-slate-950/60"
                        >
                          <div>
                            <p className="font-semibold text-slate-900 dark:text-white">
                              {ev.actionLabel}
                            </p>
                            {ev.notes && <p className="text-slate-600 dark:text-slate-400">{ev.notes}</p>}
                          </div>
                          <div className="text-right font-mono text-[11px] text-slate-500">
                            <div>{formatDateTimeBR(ev.createdAt)}</div>
                            {ev.actorName && <div>{ev.actorName}</div>}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              )}

              {activeTab === 'MATERIALS' && (
                <div className="space-y-5">
                  {/* KPIs de Custo e Margem Real */}
                  <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
                    <div className="rounded-2xl border border-slate-200 bg-slate-50 p-3.5 dark:border-slate-800 dark:bg-slate-950">
                      <p className="text-[11px] text-slate-500">Receita do Pedido</p>
                      <p className="mt-1 font-mono text-base font-bold tabular-nums text-slate-900 dark:text-white">
                        {formatBRL(order.totalCents)}
                      </p>
                    </div>
                    <div className="rounded-2xl border border-slate-200 bg-slate-50 p-3.5 dark:border-slate-800 dark:bg-slate-950">
                      <p className="text-[11px] text-slate-500">Insumos + Custo Extra</p>
                      <p className="mt-1 font-mono text-base font-bold tabular-nums text-slate-900 dark:text-white">
                        {formatBRL(order.totalCostCents)}
                      </p>
                      <p className="font-mono text-[10px] text-slate-500">
                        Insumos: {formatBRL(order.materialCostCents)} · Extra: {formatBRL(order.extraCostCents)}
                      </p>
                    </div>
                    <div className="rounded-2xl border border-slate-200 bg-slate-50 p-3.5 dark:border-slate-800 dark:bg-slate-950">
                      <p className="text-[11px] text-slate-500">Lucro Real Líquido</p>
                      <p
                        className={`mt-1 font-mono text-base font-bold tabular-nums ${
                          order.profitCents >= 0
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-rose-600 dark:text-rose-400'
                        }`}
                      >
                        {formatBRL(order.profitCents)}
                      </p>
                    </div>
                    <div className="rounded-2xl border border-slate-200 bg-slate-50 p-3.5 dark:border-slate-800 dark:bg-slate-950">
                      <p className="text-[11px] text-slate-500">Margem Real</p>
                      <p className="mt-1 font-mono text-base font-bold tabular-nums text-violet-700 dark:text-violet-300">
                        {((Number.isFinite(order.marginBps) ? order.marginBps : 0) / 100).toFixed(1)}%
                      </p>
                    </div>
                  </div>

                  {/* Form baixar insumo */}
                  {canEdit && order.stage !== 'CANCELLED' && (
                    <form
                      onSubmit={(e) => void handleAddMaterial(e)}
                      className="rounded-2xl border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-950/60"
                    >
                      <h3 className="mb-3 flex items-center gap-1.5 text-sm font-bold text-slate-900 dark:text-white">
                        <PackageMinus className="h-4 w-4 text-violet-600" />
                        Baixar Material Consumível da Produção
                      </h3>
                      <div className="grid grid-cols-1 gap-3 md:grid-cols-12">
                        <div className="md:col-span-5">
                          <label className="mb-1 block text-xs font-semibold text-slate-600 dark:text-slate-300">
                            Consumível (Balões, Fitas, Hélio, Papelaria)
                          </label>
                          <select
                            value={matConsumableId}
                            onChange={(e) => {
                              setMatConsumableId(e.target.value);
                              const item = consumables.find((c) => c.id === e.target.value);
                              setMatLotId((item?.lots ?? [])[0]?.id ?? '');
                            }}
                            className="min-h-[40px] w-full rounded-xl border border-slate-300 bg-white px-3 text-xs dark:border-slate-700 dark:bg-slate-900"
                          >
                            {consumables.map((c) => (
                              <option key={c.id} value={c.id}>
                                {c.name} (Est: {c.currentStockQty} {c.usageUnit} ·{' '}
                                {formatBRL(c.usageUnitCostCents)}/{c.usageUnit})
                              </option>
                            ))}
                          </select>
                        </div>

                        <div className="md:col-span-3">
                          <label className="mb-1 block text-xs font-semibold text-slate-600 dark:text-slate-300">
                            Lote / Validade
                          </label>
                          <select
                            value={matLotId}
                            onChange={(e) => setMatLotId(e.target.value)}
                            className="min-h-[40px] w-full rounded-xl border border-slate-300 bg-white px-3 text-xs dark:border-slate-700 dark:bg-slate-900"
                          >
                            <option value="">Sem lote específico</option>
                            {(selectedConsumable?.lots ?? []).map((lot) => (
                              <option key={lot.id} value={lot.id}>
                                {lot.lotCode} (Rest: {lot.remainingQty})
                              </option>
                            ))}
                          </select>
                        </div>

                        <div className="md:col-span-2">
                          <label className="mb-1 block text-xs font-semibold text-slate-600 dark:text-slate-300">
                            Qtd ({selectedConsumable?.usageUnit ?? 'un'})
                          </label>
                          <input
                            type="number"
                            min={1}
                            value={matQty}
                            onChange={(e) => setMatQty(e.target.value)}
                            className="min-h-[40px] w-full rounded-xl border border-slate-300 bg-white px-3 font-mono text-xs tabular-nums dark:border-slate-700 dark:bg-slate-900"
                          />
                        </div>

                        <div className="flex items-end md:col-span-2">
                          <button
                            type="submit"
                            disabled={busyAction || consumables.length === 0}
                            className="min-h-[40px] w-full rounded-xl bg-violet-600 px-3 text-xs font-bold text-white hover:bg-violet-700 disabled:opacity-50 cursor-pointer"
                          >
                            Baixar Insumo
                          </button>
                        </div>
                      </div>
                      <div className="mt-2">
                        <input
                          type="text"
                          value={matNotes}
                          onChange={(e) => setMatNotes(e.target.value)}
                          placeholder="Observação opcional (ex.: balões 9 polegadas para base do arco)"
                          className="min-h-[36px] w-full rounded-xl border border-slate-300 bg-white px-3 text-xs dark:border-slate-700 dark:bg-slate-900"
                        />
                      </div>
                    </form>
                  )}

                  {/* Lista de insumos consumidos */}
                  <div className="max-h-[42vh] overflow-auto rounded-2xl border border-slate-200 dark:border-slate-800">
                    <table className="w-full min-w-[660px] text-left text-xs">
                      <thead className="sticky top-0 z-10 border-b border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-400">
                        <tr>
                          <th className="px-4 py-2.5 font-semibold">Material</th>
                          <th className="px-4 py-2.5 font-semibold">Lote</th>
                          <th className="px-4 py-2.5 text-right font-semibold">Qtd</th>
                          <th className="px-4 py-2.5 text-right font-semibold">Custo Unit.</th>
                          <th className="px-4 py-2.5 text-right font-semibold">Custo Total</th>
                          <th className="px-4 py-2.5 font-semibold">Status</th>
                          <th className="px-4 py-2.5 text-right font-semibold">Ação</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                        {(order.materials ?? []).length === 0 ? (
                          <tr>
                            <td colSpan={7} className="px-4 py-6 text-center text-slate-500">
                              Nenhum insumo baixado ainda nesta encomenda.
                            </td>
                          </tr>
                        ) : (
                          (order.materials ?? []).map((m) => (
                            <tr key={m.id} className={m.reversedAt ? 'opacity-50' : ''}>
                              <td className="px-4 py-2.5">
                                <p className="font-semibold text-slate-900 dark:text-white">{m.name}</p>
                                {m.notes && <p className="text-[11px] text-slate-500">{m.notes}</p>}
                              </td>
                              <td className="px-4 py-2.5 font-mono text-slate-600 dark:text-slate-400">
                                {m.lot?.lotCode ?? '—'}
                              </td>
                              <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                                {m.quantityUsed} {m.usageUnit}
                              </td>
                              <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                                {formatBRL(m.unitCostCents)}
                              </td>
                              <td className="px-4 py-2.5 text-right font-mono font-bold tabular-nums">
                                {formatBRL(m.totalCostCents)}
                              </td>
                              <td className="px-4 py-2.5">
                                {m.reversedAt ? (
                                  <StatusBadge label="Estornado" tone="neutral" />
                                ) : (
                                  <StatusBadge label="Aplicado" tone="success" />
                                )}
                              </td>
                              <td className="px-4 py-2.5 text-right">
                                {!m.reversedAt && canEdit && order.stage !== 'CANCELLED' && (
                                  <button
                                    type="button"
                                    disabled={busyAction}
                                    onClick={() => void handleReverseMaterial(m.id)}
                                    className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 cursor-pointer"
                                  >
                                    <RotateCcw className="h-3 w-3" />
                                    Estornar
                                  </button>
                                )}
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {activeTab === 'FINANCE' && (
                <div className="space-y-5">
                  <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                    <div className="rounded-2xl border border-slate-200 bg-slate-50 p-3.5 dark:border-slate-800 dark:bg-slate-950">
                      <p className="text-[11px] text-slate-500">Valor Total da Encomenda</p>
                      <p className="mt-1 font-mono text-base font-bold tabular-nums text-slate-900 dark:text-white">
                        {formatBRL(order.totalCents)}
                      </p>
                    </div>
                    <div className="rounded-2xl border border-slate-200 bg-slate-50 p-3.5 dark:border-slate-800 dark:bg-slate-950">
                      <p className="text-[11px] text-slate-500">Sinal / Valor Recebido</p>
                      <p className="mt-1 font-mono text-base font-bold tabular-nums text-emerald-600 dark:text-emerald-400">
                        {formatBRL(order.signalPaidCents)}
                      </p>
                    </div>
                    <div className="rounded-2xl border border-slate-200 bg-slate-50 p-3.5 dark:border-slate-800 dark:bg-slate-950">
                      <p className="text-[11px] text-slate-500">Saldo Restante</p>
                      <p className="mt-1 font-mono text-base font-bold tabular-nums text-amber-600 dark:text-amber-400">
                        {formatBRL(order.remainingCents)}
                      </p>
                    </div>
                  </div>

                  {/* Receber pagamento direto ou ir para Caixa PDV */}
                  {order.remainingCents > 0 && canReceivePayment && order.stage !== 'CANCELLED' && (
                    <form
                      onSubmit={(e) => void handleRegisterPayment(e)}
                      className="rounded-2xl border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-950/60"
                    >
                      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                        <h3 className="flex items-center gap-1.5 text-sm font-bold text-slate-900 dark:text-white">
                          <CreditCard className="h-4 w-4 text-violet-600" />
                          Receber Sinal Complementar / Saldo Restante
                        </h3>
                        <button
                          type="button"
                          onClick={() => navigate('/caixa-pdv')}
                          className="text-xs font-bold text-violet-700 hover:underline dark:text-violet-300 cursor-pointer"
                        >
                          Receber na gaveta do Caixa PDV →
                        </button>
                      </div>
                      <div className="grid grid-cols-1 gap-3 md:grid-cols-12">
                        <div className="md:col-span-3">
                          <label className="mb-1 block text-xs font-semibold text-slate-600 dark:text-slate-300">
                            Valor (R$)
                          </label>
                          <input
                            type="text"
                            value={payAmountInput}
                            onChange={(e) => setPayAmountInput(e.target.value)}
                            className="min-h-[40px] w-full rounded-xl border border-slate-300 bg-white px-3 font-mono text-xs tabular-nums dark:border-slate-700 dark:bg-slate-900"
                          />
                        </div>
                        <div className="md:col-span-3">
                          <label className="mb-1 block text-xs font-semibold text-slate-600 dark:text-slate-300">
                            Forma
                          </label>
                          <select
                            value={payMethod}
                            onChange={(e) => setPayMethod(e.target.value as FinancePaymentMethod)}
                            className="min-h-[40px] w-full rounded-xl border border-slate-300 bg-white px-3 text-xs dark:border-slate-700 dark:bg-slate-900"
                          >
                            {CUSTOM_ORDER_PAYMENT_METHODS.map((pm) => (
                              <option key={pm.value} value={pm.value}>
                                {pm.label}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div className="md:col-span-4">
                          <label className="mb-1 block text-xs font-semibold text-slate-600 dark:text-slate-300">
                            Conta Destino
                          </label>
                          <select
                            value={payAccountId}
                            onChange={(e) => setPayAccountId(e.target.value)}
                            className="min-h-[40px] w-full rounded-xl border border-slate-300 bg-white px-3 text-xs dark:border-slate-700 dark:bg-slate-900"
                          >
                            {accounts.map((acc) => (
                              <option key={acc.id} value={acc.id}>
                                {acc.name}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div className="flex items-end md:col-span-2">
                          <button
                            type="submit"
                            disabled={busyAction}
                            className="min-h-[40px] w-full rounded-xl bg-emerald-600 px-3 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-50 cursor-pointer"
                          >
                            Receber
                          </button>
                        </div>
                      </div>
                    </form>
                  )}

                  {/* Parcelas Financeiras */}
                  {order.financeEntry && (
                    <div className="rounded-2xl border border-slate-200 p-4 dark:border-slate-800">
                      <div className="mb-2 flex items-center justify-between">
                        <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                          Título Financeiro ({order.financeEntry.code})
                        </h3>
                        <button
                          type="button"
                          onClick={() => navigate('/contas-receber-pagar')}
                          className="text-xs font-semibold text-violet-700 hover:underline dark:text-violet-300 cursor-pointer"
                        >
                          Ver no Financeiro →
                        </button>
                      </div>
                      <div className="space-y-2">
                        {(order.financeEntry.installments ?? []).map((inst) => (
                          <div
                            key={inst.id}
                            className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-100 px-3 py-2 text-xs dark:border-slate-800"
                          >
                            <div className="flex items-center gap-2">
                              <span className="font-mono font-bold">
                                {inst.installmentNumber}/{inst.totalInstallments}
                              </span>
                              <span className="text-slate-500">Venc. {formatDateBR(inst.dueDate)}</span>
                              <StatusBadge
                                label={
                                  inst.status === 'PAID'
                                    ? 'Quitada'
                                    : inst.status === 'PARTIAL'
                                      ? 'Parcial'
                                      : inst.status === 'CANCELLED'
                                        ? 'Cancelada'
                                        : 'Em Aberto'
                                }
                                tone={
                                  inst.status === 'PAID'
                                    ? 'success'
                                    : inst.status === 'CANCELLED'
                                      ? 'danger'
                                      : 'warning'
                                }
                              />
                            </div>
                            <div className="font-mono tabular-nums">
                              Pago {formatBRL(inst.paidCents)} / {formatBRL(inst.amountCents)}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Contrato Vinculado + Recebimentos PDV */}
                  <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                    <div className="rounded-2xl border border-slate-200 p-4 dark:border-slate-800">
                      <div className="mb-3 flex items-center justify-between">
                        <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                          Contrato de Encomenda
                        </h3>
                        {canEmitContract && order.stage !== 'CANCELLED' && (
                          <button
                            type="button"
                            disabled={busyAction}
                            onClick={() => void handleGenerateContract()}
                            className="inline-flex items-center gap-1 rounded-xl bg-violet-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-violet-700 cursor-pointer"
                          >
                            <FileSignature className="h-3.5 w-3.5" />
                            {(order.contracts ?? []).length > 0 ? 'Gerar Novo Termo' : 'Emitir Contrato'}
                          </button>
                        )}
                      </div>
                      {(order.contracts ?? []).length === 0 ? (
                        <p className="text-xs text-slate-500">
                          Nenhum contrato emitido ainda para esta encomenda.
                        </p>
                      ) : (
                        <div className="space-y-2">
                          {(order.contracts ?? []).map((c) => (
                            <div
                              key={c.id}
                              className="flex items-center justify-between rounded-xl border border-slate-100 px-3 py-2 text-xs dark:border-slate-800"
                            >
                              <div>
                                <span className="font-mono font-bold text-slate-900 dark:text-white">
                                  {c.code}
                                </span>
                                <span className="ml-2 text-slate-500">{formatBRL(c.totalCents)}</span>
                              </div>
                              <button
                                type="button"
                                onClick={() => navigate('/contratos')}
                                className="font-semibold text-violet-700 hover:underline dark:text-violet-300 cursor-pointer"
                              >
                                Abrir em Contratos →
                              </button>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    <div className="rounded-2xl border border-slate-200 p-4 dark:border-slate-800">
                      <h3 className="mb-3 text-xs font-bold uppercase tracking-wider text-slate-500">
                        Recebimentos no Caixa PDV
                      </h3>
                      {(order.posSales ?? []).length === 0 ? (
                        <p className="text-xs text-slate-500">
                          Nenhum recebimento registrado diretamente pelo Caixa PDV ainda.
                        </p>
                      ) : (
                        <div className="space-y-2">
                          {(order.posSales ?? []).map((s) => (
                            <div
                              key={s.id}
                              className="flex items-center justify-between rounded-xl border border-slate-100 px-3 py-2 text-xs dark:border-slate-800"
                            >
                              <span className="font-mono font-bold">{s.code}</span>
                              <span className="font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
                                {formatBRL(s.paidCents)}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              )}

              {activeTab === 'PHOTOS' && (
                <div className="space-y-3">
                  <div className="flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-600 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-300">
                    <ImageIcon className="h-4 w-4 shrink-0 text-violet-600" />
                    <span>
                      Anexe referências enviadas pela cliente (ex.: foto do arco desejado, paleta de cores, arte do painel ou topo de bolo).
                    </span>
                  </div>
                  <AttachmentsPanel
                    entityType="ORDER"
                    entityId={order.id}
                    canEdit={canEdit}
                    defaultCategory="ARCH_ORDER_REFERENCE"
                    title="Fotos de Referência e Modelos da Encomenda"
                  />
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
