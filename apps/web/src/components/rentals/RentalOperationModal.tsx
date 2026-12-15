import {useMutation, useQuery, useQueryClient} from '@tanstack/react-query';
import {
  formatBRL,
  parseBRLToCents,
  RENTAL_CHARGE_TYPE_LABELS,
  RENTAL_DELIVERY_MODE_LABELS,
  RENTAL_OPERATION_FLOW,
  RENTAL_RETURN_CONDITION_LABELS,
  RENTAL_STATUS_META,
  todayIsoDateSP,
  type FinancePaymentMethod,
  type RentalChargeType,
  type RentalMaintenanceKind,
  type RentalReturnCondition,
  type RentalStatus,
} from '@zinc/shared';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  FileSignature,
  Lock,
  ShieldAlert,
  Wrench,
  X,
  XCircle,
} from 'lucide-react';
import {useEffect, useState, type ChangeEvent} from 'react';
import {useNavigate} from 'react-router-dom';
import {useAuth} from '../../context/AuthContext.js';
import {apiFetch} from '../../lib/api.js';
import {ContractFormModal} from '../contracts/ContractFormModal.js';
import {StatusBadge, useToast} from '../ui/index.js';
import {
  compressChecklistPhoto,
  type RentalOrderRecord,
} from './rental-types.js';

interface RentalOperationModalProps {
  rentalId: string | null;
  onClose: () => void;
}

interface ReturnAllocDraft {
  returnCondition: RentalReturnCondition;
  returnNotes: string;
  returnPhotoDataUrl: string | null;
  repairCostText: string;
  cleaningFeeText: string;
  replacementCostText: string;
  openMaintenance: boolean;
  maintenanceKind: RentalMaintenanceKind;
}

export function RentalOperationModal({rentalId, onClose}: RentalOperationModalProps) {
  const {showToast} = useToast();
  const {user, hasPermission} = useAuth();
  const queryClient = useQueryClient();
  const navigate = useNavigate();

  const canOperate =
    Boolean(user?.isOwner) || hasPermission('rentals:edit') || hasPermission('pos:operate');
  const canApproveCharges = Boolean(user?.isOwner) || hasPermission('approvals:manage');
  const canEditContracts = Boolean(user?.isOwner) || hasPermission('contracts:edit');

  const [contractModalOpen, setContractModalOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<'checklist' | 'charges' | 'timeline'>('checklist');
  const [returnDrafts, setReturnDrafts] = useState<Record<string, ReturnAllocDraft>>({});
  const [actualReturnDate, setActualReturnDate] = useState(todayIsoDateSP());
  const [inspectionNotes, setInspectionNotes] = useState('');

  // Nova cobrança manual
  const [newChargeType, setNewChargeType] = useState<RentalChargeType>('DAMAGE_REPAIR');
  const [newChargeDesc, setNewChargeDesc] = useState('');
  const [newChargeAmountText, setNewChargeAmountText] = useState('0,00');
  const [decideAccountId, setDecideAccountId] = useState('');

  // Cancelamento
  const [cancelReason, setCancelReason] = useState('');
  const [showCancelBox, setShowCancelBox] = useState(false);

  const detailQuery = useQuery({
    queryKey: ['rental-detail', rentalId],
    enabled: Boolean(rentalId),
    queryFn: () => apiFetch<{rentalOrder: RentalOrderRecord}>(`/api/v1/rentals/${rentalId}`),
  });

  const accountsQuery = useQuery({
    queryKey: ['finance-accounts-for-charge-decide'],
    enabled: Boolean(rentalId),
    queryFn: () =>
      apiFetch<{accounts: Array<{id: string; name: string; active: boolean}>}>(
        '/api/v1/finance/accounts',
      ),
  });

  const order = detailQuery.data?.rentalOrder;

  useEffect(() => {
    if (!order) return;
    setActualReturnDate(todayIsoDateSP());
    const drafts: Record<string, ReturnAllocDraft> = {};
    for (const a of order.allocations ?? []) {
      drafts[a.id] = {
        returnCondition: a.returnCondition ?? 'NO_DAMAGE',
        returnNotes: a.returnNotes ?? '',
        returnPhotoDataUrl: a.returnPhotoDataUrl ?? null,
        repairCostText: '0,00',
        cleaningFeeText: '0,00',
        replacementCostText: (
          (a.rentalModel?.replacementValueCents ?? 0) / 100
        )
          .toFixed(2)
          .replace('.', ','),
        openMaintenance: true,
        maintenanceKind: 'REPAIR',
      };
    }
    setReturnDrafts(drafts);
  }, [order?.id]);

  const invalidateAll = () => {
    void queryClient.invalidateQueries({queryKey: ['rental-detail', rentalId]});
    void queryClient.invalidateQueries({queryKey: ['rentals-list']});
    void queryClient.invalidateQueries({queryKey: ['rental-agenda']});
    void queryClient.invalidateQueries({queryKey: ['commercial-central']});
    void queryClient.invalidateQueries({queryKey: ['rental-operational-summary']});
    void queryClient.invalidateQueries({queryKey: ['rental-maintenance']});
  };

  const advanceMutation = useMutation({
    mutationFn: (targetStatus: 'SEPARATED' | 'PICKED_UP' | 'IN_RENTAL' | 'RETURNED') =>
      apiFetch(`/api/v1/rentals/${rentalId}/advance-status`, {
        method: 'POST',
        body: {targetStatus},
      }),
    onSuccess: () => {
      invalidateAll();
      showToast({title: 'Etapa operacional atualizada', tone: 'success'});
    },
    onError: (err: Error) => {
      showToast({title: 'Erro ao avançar etapa', description: err.message, tone: 'error'});
    },
  });

  const checkoutPhotoMutation = useMutation({
    mutationFn: (params: {allocId: string; photoDataUrl: string; condition?: string}) =>
      apiFetch(`/api/v1/rentals/${rentalId}/allocations/${params.allocId}/checkout-check`, {
        method: 'POST',
        body: {
          condition: params.condition ?? 'OK',
          photoDataUrl: params.photoDataUrl,
        },
      }),
    onSuccess: () => {
      invalidateAll();
      showToast({title: 'Foto de saída registrada no checklist', tone: 'success'});
    },
    onError: (err: Error) => {
      showToast({title: 'Erro no checklist de saída', description: err.message, tone: 'error'});
    },
  });

  const inspectMutation = useMutation({
    mutationFn: async () => {
      if (!order) return;
      const allocationsPayload = (order.allocations ?? []).map((alloc) => {
        const d: ReturnAllocDraft = returnDrafts[alloc.id] ?? {
          returnCondition: 'NO_DAMAGE',
          returnNotes: '',
          returnPhotoDataUrl: null,
          repairCostText: '0,00',
          cleaningFeeText: '0,00',
          replacementCostText: '0,00',
          openMaintenance: true,
          maintenanceKind: 'REPAIR',
        };
        return {
          allocationId: alloc.id,
          returnCondition: d.returnCondition,
          returnNotes: d.returnNotes || null,
          returnPhotoDataUrl: d.returnPhotoDataUrl || null,
          repairCostCents: Math.max(0, parseBRLToCents(d.repairCostText || '0')),
          cleaningFeeCents: Math.max(0, parseBRLToCents(d.cleaningFeeText || '0')),
          replacementCostCents: Math.max(0, parseBRLToCents(d.replacementCostText || '0')),
          openMaintenance: d.openMaintenance,
          maintenanceKind: d.maintenanceKind,
        };
      });
      return apiFetch(`/api/v1/rentals/${rentalId}/return-inspect`, {
        method: 'POST',
        body: {
          actualReturnDate,
          inspectionNotes: inspectionNotes.trim() || null,
          autoGenerateLateFee: true,
          allocations: allocationsPayload,
        },
      });
    },
    onSuccess: () => {
      invalidateAll();
      showToast({
        title: 'Conferência física concluída',
        description: 'Peças sem avarias liberadas no acervo; avarias/atrasos enviados para aprovação.',
        tone: 'success',
      });
    },
    onError: (err: Error) => {
      showToast({title: 'Erro na conferência de devolução', description: err.message, tone: 'error'});
    },
  });

  const createChargeMutation = useMutation({
    mutationFn: () =>
      apiFetch(`/api/v1/rentals/${rentalId}/charges`, {
        method: 'POST',
        body: {
          chargeType: newChargeType,
          description: newChargeDesc.trim(),
          amountCents: Math.max(1, parseBRLToCents(newChargeAmountText || '0')),
        },
      }),
    onSuccess: () => {
      setNewChargeDesc('');
      setNewChargeAmountText('0,00');
      invalidateAll();
      showToast({title: 'Cobrança registrada para aprovação', tone: 'success'});
    },
    onError: (err: Error) => {
      showToast({title: 'Erro ao lançar cobrança', description: err.message, tone: 'error'});
    },
  });

  const decideChargeMutation = useMutation({
    mutationFn: (params: {chargeId: string; decision: 'APPROVE' | 'WAIVE'; paymentMethod?: FinancePaymentMethod}) =>
      apiFetch(`/api/v1/rentals/${rentalId}/charges/${params.chargeId}/decide`, {
        method: 'POST',
        body: {
          decision: params.decision,
          paymentMethod: params.paymentMethod ?? 'PIX',
          accountId: params.decision === 'APPROVE' && decideAccountId ? decideAccountId : null,
        },
      }),
    onSuccess: () => {
      invalidateAll();
      showToast({title: 'Decisão registrada', description: 'Caução e financeiro atualizados.', tone: 'success'});
    },
    onError: (err: Error) => {
      showToast({title: 'Erro na decisão da cobrança', description: err.message, tone: 'error'});
    },
  });

  const closeMutation = useMutation({
    mutationFn: () =>
      apiFetch(`/api/v1/rentals/${rentalId}/close`, {
        method: 'POST',
        body: {},
      }),
    onSuccess: () => {
      invalidateAll();
      showToast({title: 'Locação encerrada com sucesso', tone: 'success'});
    },
    onError: (err: Error) => {
      showToast({title: 'Não foi possível encerrar', description: err.message, tone: 'error'});
    },
  });

  const cancelMutation = useMutation({
    mutationFn: () =>
      apiFetch(`/api/v1/rentals/${rentalId}/cancel`, {
        method: 'POST',
        body: {reason: cancelReason.trim()},
      }),
    onSuccess: () => {
      invalidateAll();
      setShowCancelBox(false);
      showToast({title: 'Reserva cancelada e unidades liberadas', tone: 'success'});
    },
    onError: (err: Error) => {
      showToast({title: 'Erro ao cancelar reserva', description: err.message, tone: 'error'});
    },
  });

  if (!rentalId) return null;

  const handleCheckoutPhotoUpload = async (allocId: string, e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const dataUrl = await compressChecklistPhoto(file);
      checkoutPhotoMutation.mutate({allocId, photoDataUrl: dataUrl});
    } catch (err) {
      showToast({title: 'Foto inválida', description: (err as Error).message, tone: 'error'});
    }
  };

  const handleReturnPhotoUpload = async (allocId: string, e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const dataUrl = await compressChecklistPhoto(file);
      setReturnDrafts((prev) => ({
        ...prev,
        [allocId]: {...prev[allocId]!, returnPhotoDataUrl: dataUrl},
      }));
    } catch (err) {
      showToast({title: 'Foto inválida', description: (err as Error).message, tone: 'error'});
    }
  };

  const nextStepInfo: Partial<
    Record<RentalStatus, {target: 'SEPARATED' | 'PICKED_UP' | 'IN_RENTAL' | 'RETURNED'; label: string}>
  > = {
    RESERVED: {target: 'SEPARATED', label: 'Marcar como Separado'},
    SEPARATED: {target: 'PICKED_UP', label: 'Registrar Retirada / Entrega'},
    PICKED_UP: {target: 'IN_RENTAL', label: 'Colocar Em Locação'},
    IN_RENTAL: {target: 'RETURNED', label: 'Registrar Devolução Física (aguarda conferência)'},
  };

  const currentNext = order ? nextStepInfo[order.status] : undefined;
  const canInspectNow = Boolean(order && ['PICKED_UP', 'IN_RENTAL', 'RETURNED'].includes(order.status));
  const currentStepIdx = order ? (RENTAL_STATUS_META[order.status]?.stepIndex ?? 0) : 0;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="rental-op-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
    >
      <div className="flex max-h-[90vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4 dark:border-slate-800">
          <div>
            <h2 id="rental-op-title" className="text-lg font-bold text-slate-900 dark:text-white">
              {order ? `Locação ${order.code} · ${order.customerName}` : 'Carregando locação...'}
            </h2>
            {order && (
              <div className="mt-1 flex flex-wrap items-center gap-2 text-xs">
                <StatusBadge
                  tone={RENTAL_STATUS_META[order.status]?.tone ?? 'neutral'}
                  label={RENTAL_STATUS_META[order.status]?.label ?? order.status}
                />
                {order.isOverdue && <StatusBadge tone="danger" label="Devolução Atrasada" />}
                <span className="text-slate-500">
                  {order.pickupDate} ({order.pickupTime}) até {order.returnDate} ({order.returnTime}) ·{' '}
                  {RENTAL_DELIVERY_MODE_LABELS[order.deliveryMode] ?? order.deliveryMode}
                </span>
              </div>
            )}
          </div>
          <div className="flex items-center gap-2">
            {order && (order.contractId || canEditContracts) && (
              <button
                type="button"
                onClick={() => {
                  if (order.contractId) {
                    onClose();
                    navigate(`/contratos?open=${order.contractId}`);
                  } else {
                    setContractModalOpen(true);
                  }
                }}
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-violet-200 bg-violet-50 px-3 text-xs font-semibold text-violet-700 hover:bg-violet-100 dark:border-violet-800 dark:bg-violet-950/40 dark:text-violet-300 cursor-pointer"
              >
                <FileSignature className="h-3.5 w-3.5" />
                {order.contractId ? 'Abrir Contrato' : 'Emitir Contrato'}
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Fechar operação"
              className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 cursor-pointer"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {order && (
          <>
            {/* Barra de fluxo operacional em 7 etapas */}
            <div className="border-b border-slate-200 bg-slate-50/70 px-6 py-3 dark:border-slate-800 dark:bg-slate-950/50">
              <div className="flex flex-wrap items-center gap-1.5">
                {RENTAL_OPERATION_FLOW.map((st, idx) => {
                  const meta = RENTAL_STATUS_META[st];
                  const active = order.status === st;
                  const passed = currentStepIdx > idx && order.status !== 'CANCELLED';
                  return (
                    <div
                      key={st}
                      className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-semibold ${
                        active
                          ? 'border-violet-600 bg-violet-600 text-white'
                          : passed
                            ? 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-300'
                            : 'border-slate-200 bg-white text-slate-500 dark:border-slate-800 dark:bg-slate-900'
                      }`}
                    >
                      <span>{idx + 1}.</span>
                      <span>{meta.label}</span>
                    </div>
                  );
                })}
              </div>

              {canOperate && order.status !== 'CLOSED' && order.status !== 'CANCELLED' && (
                <div className="mt-3 flex flex-wrap items-center gap-2.5">
                  {currentNext && (
                    <button
                      type="button"
                      disabled={advanceMutation.isPending}
                      onClick={() => advanceMutation.mutate(currentNext.target)}
                      className="inline-flex min-h-[38px] items-center gap-2 rounded-xl bg-violet-600 px-4 text-xs font-semibold text-white hover:bg-violet-700 cursor-pointer"
                    >
                      <CheckCircle2 className="h-4 w-4" />
                      {currentNext.label}
                    </button>
                  )}

                  {order.status === 'RESERVED' && (
                    <button
                      type="button"
                      disabled={advanceMutation.isPending}
                      onClick={() => advanceMutation.mutate('PICKED_UP')}
                      className="inline-flex min-h-[38px] items-center gap-2 rounded-xl border border-violet-200 bg-white px-3.5 text-xs font-semibold text-violet-700 hover:bg-violet-50 dark:border-violet-800 dark:bg-slate-900 dark:text-violet-300 cursor-pointer"
                    >
                      Retirar Direto no Balcão
                    </button>
                  )}

                  {order.status === 'INSPECTED' && (
                    <button
                      type="button"
                      disabled={closeMutation.isPending}
                      onClick={() => closeMutation.mutate()}
                      className="inline-flex min-h-[38px] items-center gap-2 rounded-xl bg-emerald-600 px-4 text-xs font-semibold text-white hover:bg-emerald-700 cursor-pointer"
                    >
                      <Lock className="h-4 w-4" />
                      Encerrar Locação e Liberar Saldo de Caução
                    </button>
                  )}

                  {['RESERVED', 'SEPARATED'].includes(order.status) && (
                    <button
                      type="button"
                      onClick={() => setShowCancelBox((v) => !v)}
                      className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-rose-200 px-3 text-xs font-semibold text-rose-600 hover:bg-rose-50 dark:border-rose-900 cursor-pointer"
                    >
                      <XCircle className="h-4 w-4" />
                      Cancelar Reserva
                    </button>
                  )}
                </div>
              )}

              {showCancelBox && (
                <div className="mt-3 flex flex-wrap items-center gap-2 rounded-xl border border-rose-200 bg-rose-50/70 p-3 dark:border-rose-900/50 dark:bg-rose-950/30">
                  <input
                    type="text"
                    value={cancelReason}
                    onChange={(e) => setCancelReason(e.target.value)}
                    placeholder="Motivo obrigatório do cancelamento..."
                    className="flex-1 min-h-[36px] rounded-lg border border-rose-200 bg-white px-3 text-xs dark:border-rose-900 dark:bg-slate-950"
                  />
                  <button
                    type="button"
                    disabled={cancelReason.trim().length < 3 || cancelMutation.isPending}
                    onClick={() => cancelMutation.mutate()}
                    className="min-h-[36px] rounded-lg bg-rose-600 px-4 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-50 cursor-pointer"
                  >
                    Confirmar Cancelamento
                  </button>
                </div>
              )}
            </div>

            {/* Sub-abas */}
            <div className="flex gap-1 border-b border-slate-200 px-6 pt-2 dark:border-slate-800">
              {[
                {id: 'checklist', label: `Checklist & Conferência (${order.allocations?.length ?? 0} un.)`},
                {
                  id: 'charges',
                  label: `Avarias, Atrasos & Caução (${order.charges?.length ?? 0})`,
                },
                {id: 'timeline', label: `Histórico & Responsáveis (${order.events?.length ?? 0})`},
              ].map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setActiveTab(t.id as 'checklist' | 'charges' | 'timeline')}
                  className={`border-b-2 px-4 py-2.5 text-xs font-semibold cursor-pointer ${
                    activeTab === t.id
                      ? 'border-violet-600 text-violet-700 dark:text-violet-300'
                      : 'border-transparent text-slate-500 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>

            <div className="flex-1 overflow-y-auto p-6 space-y-5">
              {activeTab === 'checklist' && (
                <>
                  {order.isOverdue && (
                    <div className="flex items-center justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50/70 p-3 text-xs text-rose-900 dark:border-rose-900/40 dark:bg-rose-950/30 dark:text-rose-200">
                      <span className="flex items-center gap-2 font-semibold">
                        <AlertTriangle className="h-4 w-4 text-rose-600" />
                        Devolução vencida desde {order.returnDate} — peças continuam travadas até a conferência física!
                      </span>
                      {order.lateFeePreview && order.lateFeePreview.suggestedFeeCents > 0 && (
                        <span className="font-mono font-bold">
                          Multa sugerida ({order.lateFeePreview.lateDays}d):{' '}
                          {formatBRL(order.lateFeePreview.suggestedFeeCents)}
                        </span>
                      )}
                    </div>
                  )}

                  {canInspectNow && canOperate && (
                    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-violet-200 bg-violet-50/60 p-3.5 text-xs dark:border-violet-900/50 dark:bg-violet-950/20">
                      <div className="flex flex-wrap items-center gap-3">
                        <span className="font-bold text-violet-900 dark:text-violet-200">
                          Data efetiva da devolução:
                        </span>
                        <input
                          type="date"
                          value={actualReturnDate}
                          onChange={(e) => setActualReturnDate(e.target.value)}
                          className="min-h-[36px] rounded-lg border border-slate-200 bg-white px-2.5 text-xs dark:border-slate-700 dark:bg-slate-950"
                        />
                        <input
                          type="text"
                          value={inspectionNotes}
                          onChange={(e) => setInspectionNotes(e.target.value)}
                          placeholder="Observação geral da conferência..."
                          className="w-64 min-h-[36px] rounded-lg border border-slate-200 bg-white px-3 text-xs dark:border-slate-700 dark:bg-slate-950"
                        />
                      </div>
                      <button
                        type="button"
                        disabled={inspectMutation.isPending}
                        onClick={() => inspectMutation.mutate()}
                        className="inline-flex min-h-[40px] items-center gap-2 rounded-xl bg-emerald-600 px-4 text-xs font-semibold text-white hover:bg-emerald-700 cursor-pointer"
                      >
                        <ClipboardCheck className="h-4 w-4" />
                        {inspectMutation.isPending
                          ? 'Conferindo...'
                          : 'Concluir Conferência Física'}
                      </button>
                    </div>
                  )}

                  <div className="space-y-4">
                    {(order.allocations ?? []).map((alloc) => {
                      const draft = returnDrafts[alloc.id];
                      const modelPhoto = alloc.rentalModel?.photos?.[0]?.dataUrl;
                      return (
                        <div
                          key={alloc.id}
                          className="rounded-2xl border border-slate-200 p-4 space-y-3 dark:border-slate-800"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-3">
                              {modelPhoto && (
                                <img
                                  src={modelPhoto}
                                  alt={alloc.unitAssetCode}
                                  className="h-11 w-11 rounded-lg object-cover"
                                />
                              )}
                              <div>
                                <p className="text-sm font-bold text-slate-900 dark:text-white">
                                  <span className="font-mono text-violet-700 dark:text-violet-300">
                                    {alloc.unitAssetCode}
                                  </span>{' '}
                                  — {alloc.rentalModel?.name ?? 'Peça do Acervo'}
                                </p>
                                <p className="text-[11px] text-slate-500">
                                  Status alocação: {alloc.status}
                                  {alloc.checkoutByName && ` · Saída conferida por ${alloc.checkoutByName}`}
                                  {alloc.returnByName && ` · Devolução conferida por ${alloc.returnByName}`}
                                </p>
                              </div>
                            </div>
                            {alloc.returnCondition && (
                              <StatusBadge
                                tone={
                                  alloc.returnCondition === 'NO_DAMAGE' ? 'success' : 'danger'
                                }
                                label={
                                  RENTAL_RETURN_CONDITION_LABELS[alloc.returnCondition] ??
                                  alloc.returnCondition
                                }
                              />
                            )}
                          </div>

                          {/* Comparação lado a lado: Foto Saída vs Foto Devolução */}
                          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                            <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 space-y-2 dark:border-slate-800 dark:bg-slate-950/40">
                              <div className="flex items-center justify-between">
                                <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                                  Checklist de Saída (Antes)
                                </span>
                                {canOperate && order.status !== 'CLOSED' && order.status !== 'CANCELLED' && (
                                  <label className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 cursor-pointer">
                                    <Camera className="h-3.5 w-3.5 text-violet-600" />
                                    Foto Saída
                                    <input
                                      type="file"
                                      accept="image/*"
                                      className="hidden"
                                      onChange={(e) => void handleCheckoutPhotoUpload(alloc.id, e)}
                                    />
                                  </label>
                                )}
                              </div>
                              {alloc.checkoutPhotoDataUrl ? (
                                <img
                                  src={alloc.checkoutPhotoDataUrl}
                                  alt={`Saída ${alloc.unitAssetCode}`}
                                  className="h-36 w-full rounded-lg object-cover border border-slate-200 dark:border-slate-800"
                                />
                              ) : (
                                <div className="flex h-24 items-center justify-center rounded-lg border border-dashed border-slate-300 text-[11px] text-slate-400 dark:border-slate-700">
                                  Nenhuma foto de saída anexada
                                </div>
                              )}
                            </div>

                            <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 space-y-2 dark:border-slate-800 dark:bg-slate-950/40">
                              <div className="flex items-center justify-between">
                                <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                                  Conferência de Devolução (Depois)
                                </span>
                                {canInspectNow && canOperate && (
                                  <label className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 cursor-pointer">
                                    <Camera className="h-3.5 w-3.5 text-emerald-600" />
                                    Foto Devolução
                                    <input
                                      type="file"
                                      accept="image/*"
                                      className="hidden"
                                      onChange={(e) => void handleReturnPhotoUpload(alloc.id, e)}
                                    />
                                  </label>
                                )}
                              </div>
                              {(draft?.returnPhotoDataUrl || alloc.returnPhotoDataUrl) ? (
                                <img
                                  src={draft?.returnPhotoDataUrl || alloc.returnPhotoDataUrl!}
                                  alt={`Devolução ${alloc.unitAssetCode}`}
                                  className="h-36 w-full rounded-lg object-cover border border-slate-200 dark:border-slate-800"
                                />
                              ) : (
                                <div className="flex h-24 items-center justify-center rounded-lg border border-dashed border-slate-300 text-[11px] text-slate-400 dark:border-slate-700">
                                  Sem foto de devolução anexada
                                </div>
                              )}
                            </div>
                          </div>

                          {/* Controles da conferência de devolução */}
                          {canInspectNow && draft && (
                            <div className="grid grid-cols-1 gap-3 sm:grid-cols-4 rounded-xl border border-slate-200 bg-white p-3 dark:border-slate-800 dark:bg-slate-900">
                              <div>
                                <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                                  Resultado da peça
                                </label>
                                <select
                                  value={draft.returnCondition}
                                  onChange={(e) =>
                                    setReturnDrafts((prev) => ({
                                      ...prev,
                                      [alloc.id]: {
                                        ...draft,
                                        returnCondition: e.target.value as RentalReturnCondition,
                                      },
                                    }))
                                  }
                                  className="w-full min-h-[36px] rounded-lg border border-slate-200 bg-white px-2 text-xs dark:border-slate-700 dark:bg-slate-950"
                                >
                                  <option value="NO_DAMAGE">Sem avarias (liberar ao acervo)</option>
                                  <option value="DAMAGED">Com avaria (bloquear/manutenção)</option>
                                  <option value="MISSING_ITEM">Item faltante / perda</option>
                                </select>
                              </div>

                              <div className="sm:col-span-2">
                                <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                                  Observações da conferência
                                </label>
                                <input
                                  type="text"
                                  value={draft.returnNotes}
                                  onChange={(e) =>
                                    setReturnDrafts((prev) => ({
                                      ...prev,
                                      [alloc.id]: {...draft, returnNotes: e.target.value},
                                    }))
                                  }
                                  placeholder="Detalhes de avaria, mancha, rasgo ou estado..."
                                  className="w-full min-h-[36px] rounded-lg border border-slate-200 bg-white px-2.5 text-xs dark:border-slate-700 dark:bg-slate-950"
                                />
                              </div>

                              {draft.returnCondition === 'DAMAGED' && (
                                <div className="space-y-1.5">
                                  <label className="block text-[11px] font-semibold text-rose-600">
                                    Valor reparo (R$)
                                  </label>
                                  <input
                                    type="text"
                                    value={draft.repairCostText}
                                    onChange={(e) =>
                                      setReturnDrafts((prev) => ({
                                        ...prev,
                                        [alloc.id]: {...draft, repairCostText: e.target.value},
                                      }))
                                    }
                                    className="w-full min-h-[36px] rounded-lg border border-rose-200 px-2 font-mono text-xs dark:border-rose-900 dark:bg-slate-950"
                                  />
                                  <label className="flex items-center gap-1.5 text-[11px] cursor-pointer">
                                    <input
                                      type="checkbox"
                                      checked={draft.openMaintenance}
                                      onChange={(e) =>
                                        setReturnDrafts((prev) => ({
                                          ...prev,
                                          [alloc.id]: {...draft, openMaintenance: e.target.checked},
                                        }))
                                      }
                                    />
                                    <Wrench className="h-3 w-3 text-amber-600" />
                                    Abrir manutenção automática
                                  </label>
                                </div>
                              )}

                              {draft.returnCondition === 'MISSING_ITEM' && (
                                <div>
                                  <label className="mb-1 block text-[11px] font-semibold text-rose-600">
                                    Valor reposição (R$)
                                  </label>
                                  <input
                                    type="text"
                                    value={draft.replacementCostText}
                                    onChange={(e) =>
                                      setReturnDrafts((prev) => ({
                                        ...prev,
                                        [alloc.id]: {...draft, replacementCostText: e.target.value},
                                      }))
                                    }
                                    className="w-full min-h-[36px] rounded-lg border border-rose-200 px-2 font-mono text-xs dark:border-rose-900 dark:bg-slate-950"
                                  />
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </>
              )}

              {activeTab === 'charges' && (
                <div className="space-y-5">
                  {/* Resumo da caução */}
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                    <div className="rounded-xl border border-slate-200 p-3 dark:border-slate-800">
                      <p className="text-[11px] text-slate-500">Caução Retida</p>
                      <p className="mt-1 font-mono text-base font-bold tabular-nums">
                        {formatBRL(order.depositHeldCents)}
                      </p>
                    </div>
                    <div className="rounded-xl border border-slate-200 p-3 dark:border-slate-800">
                      <p className="text-[11px] text-slate-500">Abatido p/ Avarias/Atraso</p>
                      <p className="mt-1 font-mono text-base font-bold tabular-nums text-rose-600">
                        {formatBRL(order.depositDeductedCents)}
                      </p>
                    </div>
                    <div className="rounded-xl border border-slate-200 p-3 dark:border-slate-800">
                      <p className="text-[11px] text-slate-500">Saldo Caução Restante</p>
                      <p className="mt-1 font-mono text-base font-bold tabular-nums text-emerald-600">
                        {formatBRL(Math.max(0, order.depositHeldCents - order.depositDeductedCents))}
                      </p>
                    </div>
                    <div className="rounded-xl border border-slate-200 p-3 dark:border-slate-800">
                      <p className="text-[11px] text-slate-500">Extras Aprovados</p>
                      <p className="mt-1 font-mono text-base font-bold tabular-nums text-violet-700 dark:text-violet-300">
                        {formatBRL(order.extraChargesCents)}
                      </p>
                    </div>
                  </div>

                  {/* Registrar cobrança adicional */}
                  {canOperate && order.status !== 'CLOSED' && order.status !== 'CANCELLED' && (
                    <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-4 space-y-3 dark:border-slate-800 dark:bg-slate-950/40">
                      <h4 className="text-xs font-bold text-slate-900 dark:text-white">
                        Registrar Cobrança de Avaria, Perda, Limpeza ou Atraso
                      </h4>
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-4">
                        <select
                          value={newChargeType}
                          onChange={(e) => setNewChargeType(e.target.value as RentalChargeType)}
                          className="min-h-[38px] rounded-xl border border-slate-200 bg-white px-2.5 text-xs dark:border-slate-700 dark:bg-slate-950"
                        >
                          <option value="DAMAGE_REPAIR">Reparo por avaria</option>
                          <option value="LATE_FEE">Multa / diárias de atraso</option>
                          <option value="MISSING_REPLACEMENT">Reposição por perda</option>
                          <option value="CLEANING_FEE">Taxa de limpeza extra</option>
                        </select>
                        <input
                          type="text"
                          value={newChargeDesc}
                          onChange={(e) => setNewChargeDesc(e.target.value)}
                          placeholder="Descrição da ocorrência..."
                          className="sm:col-span-2 min-h-[38px] rounded-xl border border-slate-200 bg-white px-3 text-xs dark:border-slate-700 dark:bg-slate-950"
                        />
                        <div className="flex gap-1.5">
                          <input
                            type="text"
                            value={newChargeAmountText}
                            onChange={(e) => setNewChargeAmountText(e.target.value)}
                            className="w-full min-h-[38px] rounded-xl border border-slate-200 bg-white px-2.5 font-mono text-xs dark:border-slate-700 dark:bg-slate-950"
                          />
                          <button
                            type="button"
                            disabled={newChargeDesc.trim().length < 3 || createChargeMutation.isPending}
                            onClick={() => createChargeMutation.mutate()}
                            className="min-h-[38px] rounded-xl bg-violet-600 px-3.5 text-xs font-semibold text-white hover:bg-violet-700 disabled:opacity-50 cursor-pointer"
                          >
                            Lançar
                          </button>
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Lista de cobranças e aprovação */}
                  {canApproveCharges && (
                    <div className="flex items-center gap-2 text-xs">
                      <label className="font-semibold text-slate-600 dark:text-slate-300">
                        Conta para baixa imediata ao aprovar (opcional):
                      </label>
                      <select
                        value={decideAccountId}
                        onChange={(e) => setDecideAccountId(e.target.value)}
                        className="min-h-[36px] rounded-lg border border-slate-200 bg-white px-2.5 text-xs dark:border-slate-700 dark:bg-slate-950"
                      >
                        <option value="">Gerar Contas a Receber em aberto</option>
                        {(accountsQuery.data?.accounts ?? [])
                          .filter((a) => a.active)
                          .map((a) => (
                            <option key={a.id} value={a.id}>
                              {a.name}
                            </option>
                          ))}
                      </select>
                    </div>
                  )}

                  <div className="divide-y divide-slate-200 rounded-2xl border border-slate-200 dark:divide-slate-800 dark:border-slate-800">
                    {(order.charges ?? []).length === 0 ? (
                      <p className="p-4 text-center text-xs text-slate-500">
                        Nenhuma cobrança adicional registrada nesta locação.
                      </p>
                    ) : (
                      (order.charges ?? []).map((ch) => (
                        <div key={ch.id} className="flex flex-wrap items-center justify-between gap-3 p-3.5 text-xs">
                          <div>
                            <div className="flex items-center gap-2">
                              <span className="font-bold text-slate-900 dark:text-white">
                                {RENTAL_CHARGE_TYPE_LABELS[ch.chargeType] ?? ch.chargeType}
                              </span>
                              <StatusBadge
                                tone={
                                  ch.status === 'PENDING_APPROVAL'
                                    ? 'warning'
                                    : ch.status === 'WAIVED'
                                      ? 'neutral'
                                      : 'success'
                                }
                                label={
                                  ch.status === 'PENDING_APPROVAL'
                                    ? 'Aguardando aprovação'
                                    : ch.status === 'WAIVED'
                                      ? 'Isentada'
                                      : ch.receivableBalanceCents > 0
                                        ? 'Aprovada & Lançada no Financeiro'
                                        : 'Aprovada (abatida da caução)'
                                }
                              />
                            </div>
                            <p className="mt-0.5 text-slate-600 dark:text-slate-300">{ch.description}</p>
                            {ch.status !== 'PENDING_APPROVAL' && ch.approvedByName && (
                              <p className="text-[11px] text-slate-400">
                                Decidida por {ch.approvedByName} · Caução: {formatBRL(ch.deductedFromDepositCents)} · Financeiro: {formatBRL(ch.receivableBalanceCents)}
                              </p>
                            )}
                          </div>

                          <div className="flex items-center gap-2">
                            <span className="font-mono text-sm font-bold tabular-nums">
                              {formatBRL(ch.amountCents)}
                            </span>
                            {ch.status === 'PENDING_APPROVAL' && canApproveCharges && (
                              <>
                                <button
                                  type="button"
                                  disabled={decideChargeMutation.isPending}
                                  onClick={() =>
                                    decideChargeMutation.mutate({chargeId: ch.id, decision: 'APPROVE'})
                                  }
                                  className="inline-flex min-h-[34px] items-center gap-1 rounded-lg bg-emerald-600 px-3 text-xs font-semibold text-white hover:bg-emerald-700 cursor-pointer"
                                >
                                  <ShieldAlert className="h-3.5 w-3.5" />
                                  Aprovar Cobrança
                                </button>
                                <button
                                  type="button"
                                  disabled={decideChargeMutation.isPending}
                                  onClick={() =>
                                    decideChargeMutation.mutate({chargeId: ch.id, decision: 'WAIVE'})
                                  }
                                  className="min-h-[34px] rounded-lg border border-slate-200 px-3 text-xs font-semibold text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 cursor-pointer"
                                >
                                  Isentar
                                </button>
                              </>
                            )}
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              )}

              {activeTab === 'timeline' && (
                <div className="divide-y divide-slate-200 rounded-2xl border border-slate-200 dark:divide-slate-800 dark:border-slate-800">
                  {(order.events ?? []).map((ev) => (
                    <div key={ev.id} className="flex items-start justify-between gap-3 p-3.5 text-xs">
                      <div className="flex items-start gap-2.5">
                        <Clock className="mt-0.5 h-4 w-4 shrink-0 text-violet-600" />
                        <div>
                          <p className="font-semibold text-slate-900 dark:text-white">
                            {ev.actionLabel}
                          </p>
                          {ev.notes && <p className="text-slate-500">{ev.notes}</p>}
                          <p className="mt-0.5 text-[11px] text-slate-400">
                            Responsável: {ev.actorName ?? 'Sistema'}
                          </p>
                        </div>
                      </div>
                      <span className="font-mono text-[11px] text-slate-400">
                        {new Date(ev.createdAt).toLocaleString('pt-BR')}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </>
        )}
      </div>

      <ContractFormModal
        open={contractModalOpen}
        onClose={() => setContractModalOpen(false)}
        initialRentalOrderId={order?.id ?? null}
        onCreated={(contractId) => {
          invalidateAll();
          onClose();
          navigate(`/contratos?open=${contractId}`);
        }}
      />
    </div>
  );
}
