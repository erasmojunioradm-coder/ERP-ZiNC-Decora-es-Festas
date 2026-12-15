import {useQuery, useQueryClient} from '@tanstack/react-query';
import {
  CUSTOM_ORDER_DELIVERY_MODE_LABELS,
  CUSTOM_ORDER_KANBAN_STAGES,
  CUSTOM_ORDER_STAGE_META,
  CUSTOM_ORDER_TYPE_LABELS,
  formatBRL,
  formatDateBR,
  type CustomOrderKanbanStage,
  type CustomOrderStage,
  type CustomOrderType,
} from '@zinc/shared';
import {
  AlertTriangle,
  ArrowRight,
  Clock,
  Download,
  Eye,
  Kanban,
  List,
  Plus,
  Search,
  User,
} from 'lucide-react';
import {useMemo, useState} from 'react';
import {CustomOrderDetailModal} from '../../components/custom-orders/CustomOrderDetailModal.js';
import {CustomOrderFormModal} from '../../components/custom-orders/CustomOrderFormModal.js';
import {
  downloadCustomOrderPdf,
  type CustomOrderListResponse,
  type CustomOrderSummary,
} from '../../components/custom-orders/custom-order-types.js';
import {
  EmptyState,
  PageHeader,
  SectionCard,
  StatCard,
  StatusBadge,
  useToast,
} from '../../components/ui/index.js';
import {useAuth} from '../../context/AuthContext.js';
import {apiFetch, ApiClientError} from '../../lib/api.js';

export function EncomendasPage() {
  const {hasPermission} = useAuth();
  const {showToast} = useToast();
  const queryClient = useQueryClient();

  const canEdit = hasPermission('orders:edit');

  const [viewMode, setViewMode] = useState<'KANBAN' | 'LIST'>('KANBAN');
  const [search, setSearch] = useState('');
  const [orderTypeFilter, setOrderTypeFilter] = useState<'ALL' | CustomOrderType>('ALL');
  const [stageFilter, setStageFilter] = useState<'ALL' | CustomOrderStage>('ALL');
  const [onlyOverdue, setOnlyOverdue] = useState(false);
  const [includeCancelled, setIncludeCancelled] = useState(false);

  const [formOpen, setFormOpen] = useState(false);
  const [editingOrder, setEditingOrder] = useState<CustomOrderSummary | null>(null);
  const [detailOrderId, setDetailOrderId] = useState<string | null>(null);

  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [dropTargetStage, setDropTargetStage] = useState<CustomOrderKanbanStage | null>(null);

  const listQuery = useQuery({
    queryKey: [
      'custom-orders-list',
      orderTypeFilter,
      viewMode === 'LIST' ? stageFilter : 'ALL',
      onlyOverdue,
      includeCancelled,
      search,
    ],
    queryFn: () => {
      const qs = new URLSearchParams();
      if (orderTypeFilter !== 'ALL') qs.set('orderType', orderTypeFilter);
      if (viewMode === 'LIST' && stageFilter !== 'ALL') qs.set('stage', stageFilter);
      if (onlyOverdue) qs.set('onlyOverdue', 'true');
      if (includeCancelled) qs.set('includeCancelled', 'true');
      if (search.trim()) qs.set('search', search.trim());
      return apiFetch<CustomOrderListResponse>(`/api/v1/custom-orders?${qs.toString()}`);
    },
  });

  const orders = listQuery.data?.customOrders ?? [];
  const summary = listQuery.data?.summary;

  const groupedByKanbanStage = useMemo(() => {
    const map: Record<CustomOrderKanbanStage, CustomOrderSummary[]> = {
      RECEIVED: [],
      IN_PRODUCTION: [],
      READY: [],
      DELIVERED: [],
      CLOSED: [],
    };
    for (const order of orders) {
      if (order.stage in map) {
        map[order.stage as CustomOrderKanbanStage].push(order);
      }
    }
    return map;
  }, [orders]);

  const cancelledOrders = useMemo(
    () => orders.filter((o) => o.stage === 'CANCELLED'),
    [orders],
  );

  async function refreshOrders() {
    await Promise.all([
      queryClient.invalidateQueries({queryKey: ['custom-orders-list']}),
      queryClient.invalidateQueries({queryKey: ['rental-operational-summary']}),
      queryClient.invalidateQueries({queryKey: ['commercial-central']}),
      queryClient.invalidateQueries({queryKey: ['pos-bootstrap']}),
    ]);
  }

  async function handleQuickMove(order: CustomOrderSummary, toStage: CustomOrderKanbanStage) {
    if (!canEdit || order.stage === toStage) return;
    try {
      await apiFetch(`/api/v1/custom-orders/${order.id}/move-stage`, {
        method: 'POST',
        body: {toStage},
      });
      showToast({
        tone: 'success',
        title: `${order.code} movida para "${CUSTOM_ORDER_STAGE_META[toStage].label}".`,
      });
      await refreshOrders();
    } catch (err) {
      showToast({
        tone: 'error',
        title: err instanceof ApiClientError ? err.message : 'Erro ao mover encomenda.',
      });
    }
  }

  async function handleQuickDownload(
    order: CustomOrderSummary,
    kind: 'RECEIPT' | 'DELIVERY_PROOF',
  ) {
    try {
      await downloadCustomOrderPdf(order.id, order.code, kind);
    } catch (err) {
      showToast({
        tone: 'error',
        title: err instanceof ApiClientError ? err.message : 'Erro ao gerar PDF.',
      });
    }
  }

  return (
    <div className="min-w-0 space-y-4">
      <PageHeader
        title="Encomendas e Produção Sob Medida"
        subtitle="Arcos de balões, painéis sublimados, topos de bolo e kits temáticos com Kanban, baixa de insumos, margem real e financeiro integrado."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex rounded-xl border border-slate-200 bg-slate-100 p-1 dark:border-slate-800 dark:bg-slate-900">
              <button
                type="button"
                onClick={() => setViewMode('KANBAN')}
                className={`inline-flex min-h-[34px] items-center gap-1.5 rounded-lg px-3 text-xs font-bold cursor-pointer ${
                  viewMode === 'KANBAN'
                    ? 'bg-white text-violet-700 shadow-2xs dark:bg-slate-800 dark:text-violet-300'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                <Kanban className="h-3.5 w-3.5" />
                Quadro Kanban
              </button>
              <button
                type="button"
                onClick={() => setViewMode('LIST')}
                className={`inline-flex min-h-[34px] items-center gap-1.5 rounded-lg px-3 text-xs font-bold cursor-pointer ${
                  viewMode === 'LIST'
                    ? 'bg-white text-violet-700 shadow-2xs dark:bg-slate-800 dark:text-violet-300'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                <List className="h-3.5 w-3.5" />
                Lista Geral
              </button>
            </div>

            {canEdit && (
              <button
                type="button"
                onClick={() => {
                  setEditingOrder(null);
                  setFormOpen(true);
                }}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-violet-600 px-4 text-xs font-bold text-white shadow-xs hover:bg-violet-700 cursor-pointer"
              >
                <Plus className="h-4 w-4" />
                Nova Encomenda
              </button>
            )}
          </div>
        }
      />

      {/* KPIs */}
      <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label="Em Produção / Recebidas"
          value={String((summary?.receivedCount ?? 0) + (summary?.inProductionCount ?? 0))}
          hint={`${summary?.receivedCount ?? 0} recebidas · ${summary?.inProductionCount ?? 0} em bancada`}
          tone="violet"
        />
        <StatCard
          label="Prontas p/ Entrega"
          value={String(summary?.readyCount ?? 0)}
          hint={`${summary?.dueTodayCount ?? 0} vencem hoje`}
          tone="emerald"
        />
        <StatCard
          label="Em Atraso"
          value={String(summary?.overdueCount ?? 0)}
          hint={
            (summary?.overdueCount ?? 0) > 0
              ? 'Prioridade imediata na bancada'
              : 'Nenhuma encomenda atrasada'
          }
          tone={(summary?.overdueCount ?? 0) > 0 ? 'rose' : 'neutral'}
        />
        <StatCard
          label="Saldo a Receber / Margem"
          value={formatBRL(summary?.pendingReceivableCents ?? 0)}
          hint={`Margem média real: ${(((Number.isFinite(summary?.avgMarginBps) ? summary?.avgMarginBps : 0) ?? 0) / 100).toFixed(1)}%`}
          tone="amber"
        />
      </div>

      {/* Filtros */}
      <SectionCard title="Filtros de Produção">
        <div className="grid grid-cols-1 gap-3 md:grid-cols-12 md:items-center">
          <div className="relative md:col-span-5">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar por código ENC-, cliente, tema, cor ou responsável..."
              className="min-h-[40px] w-full rounded-xl border border-slate-300 bg-white pl-9 pr-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-violet-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
            />
          </div>

          <div className="md:col-span-3">
            <select
              value={orderTypeFilter}
              onChange={(e) => setOrderTypeFilter(e.target.value as 'ALL' | CustomOrderType)}
              className="min-h-[40px] w-full rounded-xl border border-slate-300 bg-white px-3 text-xs dark:border-slate-700 dark:bg-slate-950"
            >
              <option value="ALL">Todos os tipos sob medida</option>
              {(Object.keys(CUSTOM_ORDER_TYPE_LABELS) as CustomOrderType[]).map((key) => (
                <option key={key} value={key}>
                  {CUSTOM_ORDER_TYPE_LABELS[key]}
                </option>
              ))}
            </select>
          </div>

          {viewMode === 'LIST' && (
            <div className="md:col-span-2">
              <select
                value={stageFilter}
                onChange={(e) => setStageFilter(e.target.value as 'ALL' | CustomOrderStage)}
                className="min-h-[40px] w-full rounded-xl border border-slate-300 bg-white px-3 text-xs dark:border-slate-700 dark:bg-slate-950"
              >
                <option value="ALL">Todas as etapas</option>
                {(Object.keys(CUSTOM_ORDER_STAGE_META) as CustomOrderStage[]).map((st) => (
                  <option key={st} value={st}>
                    {CUSTOM_ORDER_STAGE_META[st].label}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div
            className={`flex flex-wrap items-center gap-4 ${
              viewMode === 'LIST' ? 'md:col-span-2' : 'md:col-span-4'
            }`}
          >
            <label className="flex items-center gap-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={onlyOverdue}
                onChange={(e) => setOnlyOverdue(e.target.checked)}
              />
              Somente atrasadas
            </label>
            <label className="flex items-center gap-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={includeCancelled}
                onChange={(e) => setIncludeCancelled(e.target.checked)}
              />
              Incluir canceladas
            </label>
          </div>
        </div>
      </SectionCard>

      {/* Conteúdo: Kanban ou Lista */}
      {listQuery.isLoading ? (
        <SectionCard title="Produção Sob Medida">
          <p className="py-6 text-center text-sm text-slate-500">Carregando encomendas...</p>
        </SectionCard>
      ) : orders.length === 0 ? (
        <SectionCard title="Produção Sob Medida">
          <EmptyState
            title="Nenhuma encomenda encontrada"
            description="Cadastre arcos de balões, painéis sublimados, topos de bolo ou kits temáticos sob medida para acompanhar produção e margem."
          />
        </SectionCard>
      ) : viewMode === 'KANBAN' ? (
        <div className="space-y-4">
          <div className="grid min-w-0 grid-cols-1 gap-3.5 xl:grid-cols-5">
            {CUSTOM_ORDER_KANBAN_STAGES.map((stage, stageIdx) => {
              const meta = CUSTOM_ORDER_STAGE_META[stage];
              const columnOrders = groupedByKanbanStage[stage] ?? [];
              const nextStage =
                stageIdx < CUSTOM_ORDER_KANBAN_STAGES.length - 1
                  ? CUSTOM_ORDER_KANBAN_STAGES[stageIdx + 1]!
                  : null;
              const isDropActive = dropTargetStage === stage;

              return (
                <div
                  key={stage}
                  onDragOver={(e) => {
                    if (!canEdit) return;
                    e.preventDefault();
                    setDropTargetStage(stage);
                  }}
                  onDragLeave={() => {
                    if (dropTargetStage === stage) setDropTargetStage(null);
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    setDropTargetStage(null);
                    if (!canEdit || !draggingId) return;
                    const draggedOrder = orders.find((o) => o.id === draggingId);
                    setDraggingId(null);
                    if (draggedOrder && draggedOrder.stage !== stage) {
                      void handleQuickMove(draggedOrder, stage);
                    }
                  }}
                  className={`flex min-h-[340px] min-w-0 flex-col rounded-2xl border bg-slate-50/70 transition-colors dark:bg-slate-950/60 ${
                    isDropActive
                      ? 'border-violet-500 ring-2 ring-violet-500/20'
                      : 'border-slate-200 dark:border-slate-800'
                  }`}
                >
                  <div className="flex items-center justify-between border-b border-slate-200 px-3.5 py-2.5 dark:border-slate-800">
                    <div className="flex items-center gap-2">
                      <StatusBadge label={meta.label} tone={meta.tone} />
                    </div>
                    <span className="font-mono text-xs font-bold tabular-nums text-slate-600 dark:text-slate-300">
                      {columnOrders.length}
                    </span>
                  </div>

                  <div className="max-h-[60vh] flex-1 space-y-2.5 overflow-y-auto p-2.5">
                    {columnOrders.length === 0 ? (
                      <div className="rounded-xl border border-dashed border-slate-200 px-3 py-6 text-center text-[11px] text-slate-400 dark:border-slate-800">
                        Sem pedidos nesta etapa
                      </div>
                    ) : (
                      columnOrders.map((order) => (
                        <div
                          key={order.id}
                          draggable={canEdit}
                          onDragStart={() => setDraggingId(order.id)}
                          onDragEnd={() => {
                            setDraggingId(null);
                            setDropTargetStage(null);
                          }}
                          className="rounded-xl border border-slate-200 bg-white p-3 shadow-2xs transition hover:border-violet-300 dark:border-slate-800 dark:bg-slate-900 dark:hover:border-violet-700"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-mono text-[11px] font-bold text-violet-700 dark:text-violet-300">
                              {order.code}
                            </span>
                            {order.delay?.isOverdue ? (
                              <span className="inline-flex items-center gap-1 rounded-md bg-rose-50 px-1.5 py-0.5 text-[10px] font-bold text-rose-700 dark:bg-rose-950/70 dark:text-rose-300">
                                <AlertTriangle className="h-3 w-3" />
                                {order.delay?.alertLabel ?? 'Em atraso'}
                              </span>
                            ) : order.delay?.isDueToday ? (
                              <span className="inline-flex items-center gap-1 rounded-md bg-amber-50 px-1.5 py-0.5 text-[10px] font-bold text-amber-700 dark:bg-amber-950/70 dark:text-amber-300">
                                <Clock className="h-3 w-3" />
                                Hoje {order.dueTime}
                              </span>
                            ) : (
                              <span className="font-mono text-[10px] text-slate-500">
                                {formatDateBR(order.dueDate)} {order.dueTime}
                              </span>
                            )}
                          </div>

                          <button
                            type="button"
                            onClick={() => setDetailOrderId(order.id)}
                            className="mt-1.5 block w-full text-left cursor-pointer"
                          >
                            <p className="line-clamp-2 text-xs font-bold text-slate-900 hover:text-violet-700 dark:text-white dark:hover:text-violet-300">
                              {order.title}
                            </p>
                          </button>

                          <p className="mt-0.5 truncate text-[11px] text-slate-500 dark:text-slate-400">
                            {order.customerName} · {CUSTOM_ORDER_TYPE_LABELS[order.orderType] ?? order.orderType}
                          </p>

                          <div className="mt-2 flex flex-wrap items-center justify-between gap-1 text-[11px]">
                            <span className="inline-flex items-center gap-1 text-slate-600 dark:text-slate-400">
                              <User className="h-3 w-3" />
                              {order.assignedName || 'Sem resp.'}
                            </span>
                            <span className="font-mono font-semibold tabular-nums text-slate-700 dark:text-slate-300">
                              Mg {((Number.isFinite(order.marginBps) ? order.marginBps : 0) / 100).toFixed(0)}%
                            </span>
                          </div>

                          <div className="mt-2 flex items-center justify-between border-t border-slate-100 pt-2 text-[11px] dark:border-slate-800">
                            <span className="font-mono tabular-nums text-slate-700 dark:text-slate-300">
                              {(order.remainingCents ?? 0) > 0 ? (
                                <span className="font-semibold text-amber-600 dark:text-amber-400">
                                  Resta {formatBRL(order.remainingCents ?? 0)}
                                </span>
                              ) : (
                                <span className="font-semibold text-emerald-600 dark:text-emerald-400">
                                  Quitado ({formatBRL(order.totalCents ?? 0)})
                                </span>
                              )}
                            </span>

                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => setDetailOrderId(order.id)}
                                title="Abrir detalhes"
                                className="rounded-lg p-1 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                              >
                                <Eye className="h-3.5 w-3.5" />
                              </button>
                              {canEdit && nextStage && (
                                <button
                                  type="button"
                                  onClick={() => void handleQuickMove(order, nextStage)}
                                  title={`Avançar para ${CUSTOM_ORDER_STAGE_META[nextStage].label}`}
                                  className="inline-flex items-center gap-0.5 rounded-lg border border-violet-200 bg-violet-50 px-2 py-0.5 text-[10px] font-bold text-violet-700 hover:bg-violet-100 dark:border-violet-800 dark:bg-violet-950/60 dark:text-violet-300 cursor-pointer"
                                >
                                  Avançar
                                  <ArrowRight className="h-3 w-3" />
                                </button>
                              )}
                            </div>
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {includeCancelled && cancelledOrders.length > 0 && (
            <SectionCard title={`Canceladas (${cancelledOrders.length})`}>
              <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                {cancelledOrders.map((order) => (
                  <button
                    key={order.id}
                    type="button"
                    onClick={() => setDetailOrderId(order.id)}
                    className="rounded-xl border border-rose-200 bg-rose-50/40 p-3 text-left dark:border-rose-900 dark:bg-rose-950/20 cursor-pointer"
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-mono text-xs font-bold text-rose-700 dark:text-rose-300">
                        {order.code}
                      </span>
                      <StatusBadge label="Cancelada" tone="danger" />
                    </div>
                    <p className="mt-1 text-xs font-bold text-slate-900 dark:text-white">
                      {order.title}
                    </p>
                    <p className="text-[11px] text-slate-500">
                      {order.customerName} · {order.cancellationReason || 'Sem motivo registrado'}
                    </p>
                  </button>
                ))}
              </div>
            </SectionCard>
          )}
        </div>
      ) : (
        <SectionCard title="Lista de Encomendas">
          <div className="max-h-[60vh] overflow-auto">
            <table className="w-full min-w-[860px] text-left text-xs">
              <thead className="sticky top-0 z-10 border-b border-slate-200 bg-slate-50/95 text-slate-500 backdrop-blur-xs dark:border-slate-800 dark:bg-slate-950/95 dark:text-slate-400">
                <tr>
                  <th className="px-3 py-2.5 font-semibold">Código</th>
                  <th className="px-3 py-2.5 font-semibold">Encomenda / Cliente</th>
                  <th className="px-3 py-2.5 font-semibold">Etapa</th>
                  <th className="px-3 py-2.5 font-semibold">Prazo / Entrega</th>
                  <th className="px-3 py-2.5 font-semibold">Responsável</th>
                  <th className="px-3 py-2.5 text-right font-semibold">Total / Saldo</th>
                  <th className="px-3 py-2.5 text-right font-semibold">Lucro / Margem</th>
                  <th className="px-3 py-2.5 text-right font-semibold">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {orders.map((order) => {
                  const stageMeta = CUSTOM_ORDER_STAGE_META[order.stage] ?? CUSTOM_ORDER_STAGE_META.RECEIVED;
                  const marginBps = Number.isFinite(order.marginBps) ? order.marginBps : 0;
                  return (
                  <tr key={order.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-950/50">
                    <td className="px-3 py-3 font-mono font-bold text-violet-700 dark:text-violet-300">
                      {order.code}
                    </td>
                    <td className="px-3 py-3">
                      <p className="font-bold text-slate-900 dark:text-white">{order.title}</p>
                      <p className="text-[11px] text-slate-500">
                        {order.customerName} · {CUSTOM_ORDER_TYPE_LABELS[order.orderType] ?? order.orderType}
                      </p>
                    </td>
                    <td className="px-3 py-3">
                      <div className="flex flex-col items-start gap-1">
                        <StatusBadge
                          label={stageMeta.label}
                          tone={stageMeta.tone}
                        />
                        {order.delay?.isOverdue && (
                          <StatusBadge label={order.delay?.alertLabel ?? 'Em atraso'} tone="danger" />
                        )}
                      </div>
                    </td>
                    <td className="px-3 py-3">
                      <p className="font-mono font-semibold text-slate-800 dark:text-slate-200">
                        {formatDateBR(order.dueDate)} {order.dueTime}
                      </p>
                      <p className="text-[11px] text-slate-500">
                        {CUSTOM_ORDER_DELIVERY_MODE_LABELS[order.deliveryMode] ?? order.deliveryMode}
                      </p>
                    </td>
                    <td className="px-3 py-3 text-slate-700 dark:text-slate-300">
                      {order.assignedName || '—'}
                    </td>
                    <td className="px-3 py-3 text-right font-mono tabular-nums">
                      <p className="font-bold text-slate-900 dark:text-white">
                        {formatBRL(order.totalCents ?? 0)}
                      </p>
                      <p
                        className={
                          (order.remainingCents ?? 0) > 0
                            ? 'text-amber-600 dark:text-amber-400'
                            : 'text-emerald-600 dark:text-emerald-400'
                        }
                      >
                        {(order.remainingCents ?? 0) > 0
                          ? `Resta ${formatBRL(order.remainingCents ?? 0)}`
                          : 'Quitado'}
                      </p>
                    </td>
                    <td className="px-3 py-3 text-right font-mono tabular-nums">
                      <p
                        className={
                          (order.profitCents ?? 0) >= 0
                            ? 'font-bold text-emerald-600 dark:text-emerald-400'
                            : 'font-bold text-rose-600 dark:text-rose-400'
                        }
                      >
                        {formatBRL(order.profitCents ?? 0)}
                      </p>
                      <p className="text-[11px] text-slate-500">
                        {(marginBps / 100).toFixed(1)}%
                      </p>
                    </td>
                    <td className="px-3 py-3 text-right">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => setDetailOrderId(order.id)}
                          className="rounded-lg border border-slate-200 px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 cursor-pointer"
                        >
                          Abrir
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleQuickDownload(order, 'RECEIPT')}
                          title="Recibo PDF"
                          className="rounded-lg border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800 cursor-pointer"
                        >
                          <Download className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </SectionCard>
      )}

      <CustomOrderFormModal
        open={formOpen}
        editingOrder={editingOrder}
        onClose={() => {
          setFormOpen(false);
          setEditingOrder(null);
        }}
        onSaved={(saved, createdNew) => {
          void refreshOrders();
          if (createdNew) {
            setDetailOrderId(saved.id);
          }
        }}
      />

      <CustomOrderDetailModal
        orderId={detailOrderId}
        onClose={() => setDetailOrderId(null)}
        onEdit={(ord) => {
          setDetailOrderId(null);
          setEditingOrder(ord);
          setFormOpen(true);
        }}
        onChanged={() => {
          void refreshOrders();
        }}
      />
    </div>
  );
}
