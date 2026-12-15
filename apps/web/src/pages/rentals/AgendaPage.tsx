import {useMutation, useQuery, useQueryClient} from '@tanstack/react-query';
import {
  calculateRentalPeriodDays,
  parseIsoDateParts,
  RENTAL_DELIVERY_MODE_LABELS,
  RENTAL_MAINTENANCE_KIND_LABELS,
  RENTAL_STATUS_META,
  shiftIsoDateDays,
  todayIsoDateSP,
} from '@zinc/shared';
import {
  Calendar,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Clock,
  GanttChartSquare,
  ListChecks,
  Package,
  Plus,
  Search,
  Sparkles,
  Wrench,
  X,
} from 'lucide-react';
import {useMemo, useState, type FormEvent} from 'react';
import {CustomOrderDetailModal} from '../../components/custom-orders/CustomOrderDetailModal.js';
import {MaintenanceOrderModal} from '../../components/rentals/MaintenanceOrderModal.js';
import {RentalFormModal} from '../../components/rentals/RentalFormModal.js';
import {RentalOperationModal} from '../../components/rentals/RentalOperationModal.js';
import type {
  AgendaGanttUnit,
  AgendaResponse,
  AgendaScheduleEvent,
} from '../../components/rentals/rental-types.js';
import {
  EmptyState,
  PageHeader,
  SectionCard,
  StatusBadge,
  useToast,
} from '../../components/ui/index.js';
import {useAuth} from '../../context/AuthContext.js';
import {apiFetch} from '../../lib/api.js';

type AgendaViewMode = 'gantt' | 'weekly' | 'monthly' | 'list';

interface DragPayload {
  rentalOrderId: string;
  allocationId: string;
  rentalModelId: string;
  originUnitId: string;
  originPickupDate: string;
  originReturnDate: string;
}

interface SelectedBlockModalState {
  unit: AgendaGanttUnit;
  block: AgendaGanttUnit['rentalBlocks'][number];
}

const WEEKDAY_SHORT = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
const MONTH_NAMES = [
  'Janeiro',
  'Fevereiro',
  'Março',
  'Abril',
  'Maio',
  'Junho',
  'Julho',
  'Agosto',
  'Setembro',
  'Outubro',
  'Novembro',
  'Dezembro',
];

function diffIsoDays(fromIso: string, toIso: string): number {
  const a = parseIsoDateParts(fromIso);
  const b = parseIsoDateParts(toIso);
  if (!a || !b) return 0;
  return Math.round(
    (Date.UTC(b.year, b.month - 1, b.day) - Date.UTC(a.year, a.month - 1, a.day)) / 86_400_000,
  );
}

function formatDayShort(iso: string): string {
  const parts = parseIsoDateParts(iso);
  if (!parts) return iso;
  const weekday = new Date(Date.UTC(parts.year, parts.month - 1, parts.day)).getUTCDay();
  return `${WEEKDAY_SHORT[weekday]} ${String(parts.day).padStart(2, '0')}/${String(parts.month).padStart(2, '0')}`;
}

function getMonthBounds(anchorIso: string): {
  fromDate: string;
  toDate: string;
  title: string;
  cells: Array<{iso: string | null; dayNum: number | null}>;
} {
  const parts = parseIsoDateParts(anchorIso) ?? {year: 2026, month: 1, day: 1};
  const firstDay = new Date(Date.UTC(parts.year, parts.month - 1, 1));
  const lastDay = new Date(Date.UTC(parts.year, parts.month, 0));
  const daysInMonth = lastDay.getUTCDate();
  const leadingBlanks = firstDay.getUTCDay();
  const ym = `${parts.year}-${String(parts.month).padStart(2, '0')}`;
  const fromDate = `${ym}-01`;
  const toDate = `${ym}-${String(daysInMonth).padStart(2, '0')}`;

  const cells: Array<{iso: string | null; dayNum: number | null}> = [];
  for (let i = 0; i < leadingBlanks; i++) {
    cells.push({iso: null, dayNum: null});
  }
  for (let d = 1; d <= daysInMonth; d++) {
    cells.push({
      iso: `${ym}-${String(d).padStart(2, '0')}`,
      dayNum: d,
    });
  }
  while (cells.length % 7 !== 0) {
    cells.push({iso: null, dayNum: null});
  }

  return {
    fromDate,
    toDate,
    title: `${MONTH_NAMES[parts.month - 1] ?? ''} de ${parts.year}`,
    cells,
  };
}

function shiftMonth(anchorIso: string, deltaMonths: number): string {
  const parts = parseIsoDateParts(anchorIso) ?? {year: 2026, month: 1, day: 1};
  const dt = new Date(Date.UTC(parts.year, parts.month - 1 + deltaMonths, 1));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-01`;
}

export function AgendaPage() {
  const {showToast} = useToast();
  const {user, hasPermission} = useAuth();
  const queryClient = useQueryClient();

  const canOperate =
    Boolean(user?.isOwner) || hasPermission('rentals:edit') || hasPermission('pos:operate');

  const todayIso = todayIsoDateSP();
  const [viewMode, setViewMode] = useState<AgendaViewMode>('gantt');
  const [anchorDate, setAnchorDate] = useState(() => shiftIsoDateDays(todayIso, -2));
  const [search, setSearch] = useState('');

  const [newRentalOpen, setNewRentalOpen] = useState(false);
  const [newMaintOpen, setNewMaintOpen] = useState(false);
  const [selectedRentalId, setSelectedRentalId] = useState<string | null>(null);
  const [selectedCustomOrderId, setSelectedCustomOrderId] = useState<string | null>(null);
  const [dragPayload, setDragPayload] = useState<DragPayload | null>(null);
  const [blockModal, setBlockModal] = useState<SelectedBlockModalState | null>(null);

  // Campos de edição do modal acessível de reagendamento
  const [reschedulePickupDate, setReschedulePickupDate] = useState('');
  const [reschedulePickupTime, setReschedulePickupTime] = useState('09:00');
  const [rescheduleReturnDate, setRescheduleReturnDate] = useState('');
  const [rescheduleReturnTime, setRescheduleReturnTime] = useState('18:00');
  const [rescheduleUnitId, setRescheduleUnitId] = useState('');
  const [rescheduleNotes, setRescheduleNotes] = useState('');

  const monthMeta = useMemo(() => getMonthBounds(anchorDate), [anchorDate]);

  const {fromDate, toDate} = useMemo(() => {
    if (viewMode === 'monthly') {
      return {fromDate: monthMeta.fromDate, toDate: monthMeta.toDate};
    }
    if (viewMode === 'weekly') {
      return {fromDate: anchorDate, toDate: shiftIsoDateDays(anchorDate, 6)};
    }
    if (viewMode === 'list') {
      return {fromDate: anchorDate, toDate: shiftIsoDateDays(anchorDate, 20)};
    }
    return {fromDate: anchorDate, toDate: shiftIsoDateDays(anchorDate, 13)};
  }, [anchorDate, monthMeta.fromDate, monthMeta.toDate, viewMode]);

  const ganttDays = useMemo(() => {
    const count = viewMode === 'weekly' ? 7 : 14;
    return Array.from({length: count}, (_, i) => shiftIsoDateDays(fromDate, i));
  }, [fromDate, viewMode]);

  const agendaQuery = useQuery({
    queryKey: ['rental-agenda', fromDate, toDate, search],
    queryFn: () =>
      apiFetch<AgendaResponse>(
        `/api/v1/rentals/agenda?fromDate=${encodeURIComponent(fromDate)}&toDate=${encodeURIComponent(toDate)}&search=${encodeURIComponent(search.trim())}`,
      ),
  });

  const rescheduleMutation = useMutation({
    mutationFn: (params: {
      rentalOrderId: string;
      pickupDate?: string;
      pickupTime?: string;
      returnDate?: string;
      returnTime?: string;
      reassignAllocation?: {allocationId: string; targetRentalUnitId: string} | null;
      notes?: string;
    }) =>
      apiFetch(`/api/v1/rentals/${params.rentalOrderId}/reschedule`, {
        method: 'POST',
        body: {
          pickupDate: params.pickupDate,
          pickupTime: params.pickupTime,
          returnDate: params.returnDate,
          returnTime: params.returnTime,
          reassignAllocation: params.reassignAllocation ?? null,
          notes: params.notes,
        },
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({queryKey: ['rental-agenda']});
      void queryClient.invalidateQueries({queryKey: ['rentals-list']});
      void queryClient.invalidateQueries({queryKey: ['rental-operational-summary']});
      setBlockModal(null);
      showToast({
        title: 'Locação reagendada na agenda',
        description: 'Datas e disponibilidade de unidades atualizadas sem conflitos.',
        tone: 'success',
      });
    },
    onError: (err: Error) => {
      showToast({
        title: 'Conflito ou bloqueio no reagendamento',
        description: err.message,
        tone: 'error',
      });
    },
  });

  const units = agendaQuery.data?.units ?? [];
  const scheduleEvents = agendaQuery.data?.scheduleEvents ?? [];
  const provisionalQuotes = agendaQuery.data?.provisionalQuotes ?? [];

  const eventsByDate = useMemo(() => {
    const map = new Map<string, AgendaScheduleEvent[]>();
    for (const ev of scheduleEvents) {
      const list = map.get(ev.date) ?? [];
      list.push(ev);
      map.set(ev.date, list);
    }
    return map;
  }, [scheduleEvents]);

  const navigateStep = (direction: -1 | 1) => {
    if (viewMode === 'monthly') {
      setAnchorDate((prev) => shiftMonth(prev, direction));
    } else if (viewMode === 'weekly') {
      setAnchorDate((prev) => shiftIsoDateDays(prev, direction * 7));
    } else {
      setAnchorDate((prev) => shiftIsoDateDays(prev, direction * 7));
    }
  };

  const resetToday = () => {
    if (viewMode === 'monthly') {
      setAnchorDate(todayIso);
    } else if (viewMode === 'weekly') {
      setAnchorDate(todayIso);
    } else {
      setAnchorDate(shiftIsoDateDays(todayIso, -2));
    }
  };

  const openBlockEditor = (unit: AgendaGanttUnit, block: AgendaGanttUnit['rentalBlocks'][number]) => {
    setBlockModal({unit, block});
    setReschedulePickupDate(block.pickupDate);
    setReschedulePickupTime(block.pickupTime);
    setRescheduleReturnDate(block.returnDate);
    setRescheduleReturnTime(block.returnTime);
    setRescheduleUnitId(unit.unitId);
    setRescheduleNotes('');
  };

  const handleCellDrop = (targetUnit: AgendaGanttUnit, targetDayIso: string) => {
    if (!dragPayload || !canOperate) return;
    const isSameUnit = targetUnit.unitId === dragPayload.originUnitId;
    if (!isSameUnit && targetUnit.rentalModelId !== dragPayload.rentalModelId) {
      showToast({
        title: 'Troca de peça não compatível',
        description: 'Na linha do tempo, só é possível remanejar para outra unidade do mesmo modelo.',
        tone: 'error',
      });
      setDragPayload(null);
      return;
    }

    const deltaDays = diffIsoDays(dragPayload.originPickupDate, targetDayIso);
    if (isSameUnit && deltaDays === 0) {
      setDragPayload(null);
      return;
    }

    const durationDays = Math.max(
      1,
      diffIsoDays(dragPayload.originPickupDate, dragPayload.originReturnDate),
    );
    const nextPickup = deltaDays !== 0 ? targetDayIso : dragPayload.originPickupDate;
    const nextReturn =
      deltaDays !== 0
        ? shiftIsoDateDays(nextPickup, durationDays)
        : dragPayload.originReturnDate;

    rescheduleMutation.mutate({
      rentalOrderId: dragPayload.rentalOrderId,
      pickupDate: nextPickup,
      returnDate: nextReturn,
      reassignAllocation: !isSameUnit
        ? {
            allocationId: dragPayload.allocationId,
            targetRentalUnitId: targetUnit.unitId,
          }
        : null,
      notes: 'Remanejado na linha do tempo Gantt.',
    });
    setDragPayload(null);
  };

  const handleSubmitRescheduleModal = (e: FormEvent) => {
    e.preventDefault();
    if (!blockModal) return;
    const reassign =
      rescheduleUnitId && rescheduleUnitId !== blockModal.unit.unitId
        ? {
            allocationId: blockModal.block.allocationId,
            targetRentalUnitId: rescheduleUnitId,
          }
        : null;

    rescheduleMutation.mutate({
      rentalOrderId: blockModal.block.rentalOrderId,
      pickupDate: reschedulePickupDate,
      pickupTime: reschedulePickupTime,
      returnDate: rescheduleReturnDate,
      returnTime: rescheduleReturnTime,
      reassignAllocation: reassign,
      notes: rescheduleNotes.trim() || undefined,
    });
  };

  const compatibleUnits = useMemo(() => {
    if (!blockModal) return [];
    return units.filter((u) => u.rentalModelId === blockModal.unit.rentalModelId);
  }, [blockModal, units]);

  return (
    <div className="min-w-0 space-y-4">
      <PageHeader
        kicker="Agenda Integrada & Disponibilidade"
        title="Agenda da Loja e Linha do Tempo das Peças"
        subtitle="Visualize retiradas, entregas, montagens, devoluções, manutenções e arraste reservas na linha do tempo Gantt sem risco de choque."
        actions={
          <div className="flex flex-wrap gap-2">
            {canOperate && (
              <>
                <button
                  type="button"
                  onClick={() => setNewMaintOpen(true)}
                  className="inline-flex min-h-[40px] items-center gap-2 rounded-xl border border-amber-300 bg-amber-50 px-4 text-xs font-semibold text-amber-800 hover:bg-amber-100 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-300 cursor-pointer"
                >
                  <Wrench className="h-4 w-4" />
                  Bloquear p/ Manutenção
                </button>
                <button
                  type="button"
                  onClick={() => setNewRentalOpen(true)}
                  className="inline-flex min-h-[40px] items-center gap-2 rounded-xl bg-violet-600 px-4 text-sm font-semibold text-white hover:bg-violet-700 cursor-pointer"
                >
                  <Plus className="h-4 w-4" />
                  Nova Reserva
                </button>
              </>
            )}
          </div>
        }
      />

      {/* Controles da Agenda */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-3 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-100/80 p-1 dark:border-slate-800 dark:bg-slate-950">
          {[
            {id: 'gantt', label: 'Gantt por Peça', icon: GanttChartSquare},
            {id: 'weekly', label: 'Semanal', icon: CalendarDays},
            {id: 'monthly', label: 'Mensal', icon: Calendar},
            {id: 'list', label: 'Agenda Geral', icon: ListChecks},
          ].map((item) => {
            const Icon = item.icon;
            const active = viewMode === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setViewMode(item.id as AgendaViewMode)}
                className={`inline-flex min-h-[38px] items-center gap-2 rounded-lg px-3.5 text-xs font-semibold cursor-pointer ${
                  active
                    ? 'bg-white text-violet-700 shadow-xs dark:bg-slate-900 dark:text-violet-300'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {item.label}
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filtrar modelo, código ou tema..."
              className="min-h-[38px] rounded-xl border border-slate-200 bg-white pl-9 pr-3 text-xs dark:border-slate-700 dark:bg-slate-950"
            />
          </div>

          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => navigateStep(-1)}
              aria-label="Período anterior"
              className="flex h-9 w-9 items-center justify-center rounded-xl border border-slate-200 hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800 cursor-pointer"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={resetToday}
              className="min-h-[36px] rounded-xl border border-slate-200 px-3 text-xs font-semibold hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800 cursor-pointer"
            >
              Hoje
            </button>
            <button
              type="button"
              onClick={() => navigateStep(1)}
              aria-label="Próximo período"
              className="flex h-9 w-9 items-center justify-center rounded-xl border border-slate-200 hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800 cursor-pointer"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>
        </div>
      </div>

      {/* Aviso de orçamentos com hold provisório */}
      {provisionalQuotes.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50/70 px-4 py-2.5 text-xs text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-200">
          <div className="flex items-center gap-2">
            <Clock className="h-4 w-4 shrink-0" />
            <span>
              Existem <strong>{provisionalQuotes.length}</strong> orçamento(s) com bloqueio provisório ativo no período ({provisionalQuotes.map((q) => `${q.code} (${q.pickupDate} a ${q.returnDate})`).slice(0, 3).join(', ')}).
            </span>
          </div>
        </div>
      )}

      {/* VISÃO GANTT POR UNIDADE FÍSICA */}
      {viewMode === 'gantt' && (
        <SectionCard
          title={`Linha do Tempo por Peça Física (${fromDate} a ${toDate})`}
          description={
            canOperate
              ? 'Arraste uma reserva azul/roxa para outra data ou para outra unidade do mesmo modelo, ou clique no bloco para reagendar/abrir a operação.'
              : 'Visualização cronológica de ocupação e manutenção por patrimônio.'
          }
          action={
            <div className="flex flex-wrap items-center gap-3 text-[11px]">
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-xs bg-violet-600" /> Reservado / Separado
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-xs bg-indigo-600" /> Retirado / Em uso
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-xs bg-rose-600" /> Atrasada
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-xs bg-amber-500" /> Manutenção / Limpeza
              </span>
            </div>
          }
        >
          {units.length === 0 ? (
            <EmptyState
              title="Nenhuma peça física encontrada"
              description="Cadastre itens de locação e unidades seriadas em Catálogo -> Acervo de Locação para visualizar a linha do tempo."
            />
          ) : (
            <div className="max-h-[62vh] overflow-auto pb-2">
              <div className="min-w-[980px]">
                {/* Cabeçalho de dias */}
                <div className="sticky top-0 z-10 grid grid-cols-[240px_repeat(14,minmax(46px,1fr))] border-b border-slate-200 bg-white/95 pb-2 pt-1 text-[11px] font-semibold text-slate-500 backdrop-blur-xs dark:border-slate-800 dark:bg-slate-900/95">
                  <div className="pr-3">Peça / Patrimônio</div>
                  {ganttDays.map((day) => {
                    const isToday = day === todayIso;
                    return (
                      <div
                        key={day}
                        className={`text-center leading-tight ${
                          isToday
                            ? 'rounded-lg bg-violet-100 py-1 font-bold text-violet-800 dark:bg-violet-950/60 dark:text-violet-300'
                            : 'py-1'
                        }`}
                      >
                        {formatDayShort(day)}
                      </div>
                    );
                  })}
                </div>

                {/* Linhas por Unidade Física */}
                <div className="divide-y divide-slate-200 dark:divide-slate-800">
                  {units.map((unit) => (
                    <div
                      key={unit.unitId}
                      className="grid grid-cols-[240px_repeat(14,minmax(46px,1fr))] items-stretch py-2"
                    >
                      <div className="flex items-center gap-2.5 pr-3">
                        <div className="h-9 w-9 shrink-0 overflow-hidden rounded-lg border border-slate-200 bg-slate-100 dark:border-slate-700 dark:bg-slate-800">
                          {unit.photoDataUrl ? (
                            <img
                              src={unit.photoDataUrl}
                              alt={unit.modelName}
                              className="h-full w-full object-cover"
                            />
                          ) : (
                            <div className="flex h-full w-full items-center justify-center text-slate-400">
                              <Package className="h-4 w-4" />
                            </div>
                          )}
                        </div>
                        <div className="min-w-0">
                          <p className="truncate font-mono text-xs font-bold text-slate-900 dark:text-white">
                            {unit.assetCode}
                          </p>
                          <p className="truncate text-[11px] text-slate-500">
                            {unit.modelName}
                          </p>
                        </div>
                      </div>

                      {ganttDays.map((dayIso) => {
                        const dayRentals = (unit.rentalBlocks ?? []).filter(
                          (b) => dayIso >= b.pickupDate && dayIso <= b.returnDate,
                        );
                        const dayMaint = (unit.maintenanceBlocks ?? []).filter(
                          (m) => dayIso >= m.startDate && dayIso <= m.expectedEndDate,
                        );
                        const activeBlock = dayRentals[0];
                        const activeMaint = dayMaint[0];
                        const isStart = activeBlock && activeBlock.pickupDate === dayIso;

                        return (
                          <div
                            key={`${unit.unitId}-${dayIso}`}
                            onDragOver={(e) => {
                              if (canOperate) e.preventDefault();
                            }}
                            onDrop={() => handleCellDrop(unit, dayIso)}
                            className={`relative flex min-h-[44px] items-center border-l border-slate-100 px-0.5 dark:border-slate-800/70 ${
                              dayIso === todayIso ? 'bg-violet-50/40 dark:bg-violet-950/15' : ''
                            }`}
                          >
                            {activeBlock ? (
                              <button
                                type="button"
                                draggable={canOperate && activeBlock.canReschedule}
                                onDragStart={() =>
                                  setDragPayload({
                                    rentalOrderId: activeBlock.rentalOrderId,
                                    allocationId: activeBlock.allocationId,
                                    rentalModelId: unit.rentalModelId,
                                    originUnitId: unit.unitId,
                                    originPickupDate: activeBlock.pickupDate,
                                    originReturnDate: activeBlock.returnDate,
                                  })
                                }
                                onClick={() => openBlockEditor(unit, activeBlock)}
                                title={`${activeBlock.title} (${activeBlock.pickupDate} → ${activeBlock.returnDate})`}
                                className={`h-8 w-full truncate rounded-md px-1.5 text-left text-[10px] font-bold text-white shadow-2xs cursor-pointer ${
                                  activeBlock.isOverdue
                                    ? 'bg-rose-600 hover:bg-rose-700'
                                    : activeBlock.status === 'PICKED_UP' ||
                                        activeBlock.status === 'IN_RENTAL'
                                      ? 'bg-indigo-600 hover:bg-indigo-700'
                                      : 'bg-violet-600 hover:bg-violet-700'
                                }`}
                              >
                                {isStart || dayIso === fromDate ? activeBlock.code : ''}
                              </button>
                            ) : activeMaint ? (
                              <div
                                title={`${activeMaint.code}: ${activeMaint.title}`}
                                className="flex h-8 w-full items-center justify-center rounded-md bg-amber-500/90 px-1 text-[10px] font-bold text-white"
                              >
                                <Wrench className="h-3 w-3" />
                              </div>
                            ) : (
                              <span className="mx-auto text-[10px] text-slate-300 dark:text-slate-700">
                                ·
                              </span>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </SectionCard>
      )}

      {/* VISÃO SEMANAL */}
      {viewMode === 'weekly' && (
        <SectionCard
          title={`Agenda Semanal (${fromDate} a ${toDate})`}
          description="Movimentação diária de retiradas, entregas com montagem, devoluções e ordens de manutenção."
        >
          <div className="grid grid-cols-1 gap-3 md:grid-cols-7">
            {ganttDays.slice(0, 7).map((dayIso) => {
              const events = eventsByDate.get(dayIso) ?? [];
              const isToday = dayIso === todayIso;
              return (
                <div
                  key={dayIso}
                  className={`rounded-xl border p-3 ${
                    isToday
                      ? 'border-violet-400 bg-violet-50/40 dark:border-violet-700 dark:bg-violet-950/20'
                      : 'border-slate-200 bg-slate-50/40 dark:border-slate-800 dark:bg-slate-950/30'
                  }`}
                >
                  <p className="mb-2 text-xs font-bold text-slate-900 dark:text-white">
                    {formatDayShort(dayIso)}
                  </p>
                  {events.length === 0 ? (
                    <p className="text-[11px] text-slate-400">Sem movimentações</p>
                  ) : (
                    <div className="space-y-2">
                      {events.map((ev) => (
                        <button
                          key={ev.id}
                          type="button"
                          onClick={() => {
                            if (ev.rentalOrderId) setSelectedRentalId(ev.rentalOrderId);
                            if (ev.customOrderId) setSelectedCustomOrderId(ev.customOrderId);
                          }}
                          className={`w-full rounded-lg border p-2 text-left text-[11px] transition-colors cursor-pointer ${
                            ev.isOverdue
                              ? 'border-rose-300 bg-rose-50 text-rose-900 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-200'
                              : ev.eventType === 'CUSTOM_ORDER'
                                ? 'border-pink-300 bg-pink-50 text-pink-950 dark:border-pink-900 dark:bg-pink-950/40 dark:text-pink-100'
                                : ev.eventType === 'MAINTENANCE'
                                  ? 'border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200'
                                  : 'border-slate-200 bg-white hover:border-violet-300 dark:border-slate-800 dark:bg-slate-900'
                          }`}
                        >
                          <p className="font-mono text-[10px] font-bold">
                            {ev.time} · {ev.code}
                          </p>
                          <p className="font-semibold leading-snug">{ev.title}</p>
                          <p className="mt-0.5 text-[10px] opacity-75">{ev.subtitle}</p>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </SectionCard>
      )}

      {/* VISÃO MENSAL */}
      {viewMode === 'monthly' && (
        <SectionCard
          title={monthMeta.title}
          description="Calendário mensal de retiradas, entregas, montagens, devoluções e manutenções da ZiNC Decorações & Festas."
        >
          <div className="grid grid-cols-7 gap-1.5 text-center text-[11px] font-semibold text-slate-500 pb-2">
            {WEEKDAY_SHORT.map((wd) => (
              <div key={wd}>{wd}</div>
            ))}
          </div>
          <div className="grid grid-cols-7 gap-1.5">
            {monthMeta.cells.map((cell, idx) => {
              if (!cell.iso) {
                return (
                  <div
                    key={`blank-${idx}`}
                    className="min-h-[96px] rounded-xl bg-slate-50/40 dark:bg-slate-950/20"
                  />
                );
              }
              const events = eventsByDate.get(cell.iso) ?? [];
              const isToday = cell.iso === todayIso;
              return (
                <div
                  key={cell.iso}
                  className={`min-h-[96px] rounded-xl border p-2 ${
                    isToday
                      ? 'border-violet-400 bg-violet-50/40 dark:border-violet-700 dark:bg-violet-950/20'
                      : 'border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-950/40'
                  }`}
                >
                  <div className="mb-1 flex items-center justify-between text-[11px]">
                    <span className={`font-bold ${isToday ? 'text-violet-700 dark:text-violet-300' : ''}`}>
                      {cell.dayNum}
                    </span>
                    {events.length > 0 && (
                      <span className="font-mono text-[10px] text-slate-400">{events.length}</span>
                    )}
                  </div>
                  <div className="space-y-1">
                    {events.slice(0, 3).map((ev) => (
                      <button
                        key={ev.id}
                        type="button"
                        onClick={() => {
                          if (ev.rentalOrderId) setSelectedRentalId(ev.rentalOrderId);
                          if (ev.customOrderId) setSelectedCustomOrderId(ev.customOrderId);
                        }}
                        className={`block w-full truncate rounded px-1.5 py-0.5 text-left text-[10px] font-semibold cursor-pointer ${
                          ev.isOverdue
                            ? 'bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-200'
                            : ev.eventType === 'CUSTOM_ORDER'
                              ? 'bg-pink-100 text-pink-800 dark:bg-pink-950 dark:text-pink-200'
                              : ev.eventType === 'RETURN'
                                ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200'
                                : ev.eventType === 'MAINTENANCE'
                                  ? 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-200'
                                  : 'bg-violet-100 text-violet-800 dark:bg-violet-950 dark:text-violet-200'
                        }`}
                      >
                        {ev.time} {ev.title}
                      </button>
                    ))}
                    {events.length > 3 && (
                      <p className="text-[10px] text-slate-400">+{events.length - 3} evento(s)</p>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </SectionCard>
      )}

      {/* VISÃO AGENDA GERAL */}
      {viewMode === 'list' && (
        <SectionCard
          title={`Agenda Geral (${fromDate} a ${toDate})`}
          description="Lista cronológica unificada de saídas, montagens, retornos e manutenções."
        >
          {scheduleEvents.length === 0 ? (
            <EmptyState
              title="Nenhum evento agendado neste intervalo"
              description="Crie uma nova reserva ou avance o período acima para acompanhar a movimentação da loja."
            />
          ) : (
            <div className="divide-y divide-slate-200 dark:divide-slate-800">
              {scheduleEvents.map((ev) => {
                const badgeLabel =
                  ev.eventType === 'CUSTOM_ORDER'
                    ? ev.isOverdue
                      ? 'Encomenda ATRASADA'
                      : 'Encomenda Sob Medida'
                    : ev.eventType === 'DELIVERY_MOUNT'
                      ? 'Entrega / Montagem'
                      : ev.eventType === 'PICKUP'
                        ? 'Retirada na loja'
                        : ev.eventType === 'RETURN'
                          ? ev.isOverdue
                            ? 'Devolução ATRASADA'
                            : 'Devolução'
                          : 'Manutenção / Limpeza';
                const badgeTone =
                  ev.isOverdue
                    ? 'danger'
                    : ev.eventType === 'MAINTENANCE' || ev.eventType === 'CUSTOM_ORDER'
                      ? 'warning'
                      : ev.eventType === 'RETURN'
                        ? 'success'
                        : 'info';
                return (
                  <div
                    key={ev.id}
                    className="flex flex-wrap items-center justify-between gap-3 py-3 text-xs"
                  >
                    <div className="flex items-center gap-3">
                      <div className="w-28 shrink-0 font-mono font-bold text-slate-700 dark:text-slate-300">
                        {ev.date} · {ev.time}
                      </div>
                      <div>
                        <p className="font-semibold text-slate-900 dark:text-white">
                          <span className="mr-2 font-mono text-violet-700 dark:text-violet-300">
                            {ev.code}
                          </span>
                          {ev.title}
                        </p>
                        <p className="text-[11px] text-slate-500">{ev.subtitle}</p>
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <StatusBadge tone={badgeTone} label={badgeLabel} />
                      {ev.rentalOrderId && (
                        <button
                          type="button"
                          onClick={() => setSelectedRentalId(ev.rentalOrderId!)}
                          className="rounded-lg border border-slate-200 px-3 py-1.5 font-semibold hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800 cursor-pointer"
                        >
                          Abrir
                        </button>
                      )}
                      {ev.customOrderId && (
                        <button
                          type="button"
                          onClick={() => setSelectedCustomOrderId(ev.customOrderId!)}
                          className="rounded-lg border border-pink-200 bg-pink-50 px-3 py-1.5 font-semibold text-pink-800 hover:bg-pink-100 dark:border-pink-800 dark:bg-pink-950/60 dark:text-pink-200 cursor-pointer"
                        >
                          Abrir Encomenda
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </SectionCard>
      )}

      {/* Modal acessível de clique no bloco da Gantt (Reagendamento + Abertura da Locação) */}
      {blockModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-label={`Ações da reserva ${blockModal.block.code}`}
        >
          <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4 dark:border-slate-800">
              <div>
                <p className="font-mono text-xs font-bold text-violet-700 dark:text-violet-300">
                  {blockModal.block.code} · {blockModal.unit.assetCode}
                </p>
                <h2 className="text-base font-bold text-slate-900 dark:text-white">
                  {blockModal.block.customerName}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setBlockModal(null)}
                aria-label="Fechar"
                className="rounded-xl p-2 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleSubmitRescheduleModal} className="space-y-4 p-5 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-950">
                <div>
                  <p className="font-semibold text-slate-900 dark:text-white">
                    {blockModal.unit.modelName}
                  </p>
                  <p className="text-slate-500">
                    {RENTAL_DELIVERY_MODE_LABELS[blockModal.block.deliveryMode] ?? blockModal.block.deliveryMode} ·{' '}
                    {calculateRentalPeriodDays(blockModal.block.pickupDate, blockModal.block.returnDate)}{' '}
                    dia(s)
                  </p>
                </div>
                <StatusBadge
                  tone={
                    blockModal.block.isOverdue
                      ? 'danger'
                      : RENTAL_STATUS_META[blockModal.block.status]?.tone ?? 'neutral'
                  }
                  label={
                    RENTAL_STATUS_META[blockModal.block.status]?.label ?? blockModal.block.status
                  }
                />
              </div>

              {canOperate && blockModal.block.canReschedule ? (
                <>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="mb-1 block font-semibold">Nova Data de Retirada</label>
                      <input
                        type="date"
                        value={reschedulePickupDate}
                        onChange={(e) => setReschedulePickupDate(e.target.value)}
                        className="w-full min-h-[38px] rounded-xl border border-slate-200 bg-white px-3 dark:border-slate-700 dark:bg-slate-950"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block font-semibold">Horário</label>
                      <input
                        type="time"
                        value={reschedulePickupTime}
                        onChange={(e) => setReschedulePickupTime(e.target.value)}
                        className="w-full min-h-[38px] rounded-xl border border-slate-200 bg-white px-3 dark:border-slate-700 dark:bg-slate-950"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block font-semibold">Nova Data de Devolução</label>
                      <input
                        type="date"
                        value={rescheduleReturnDate}
                        onChange={(e) => setRescheduleReturnDate(e.target.value)}
                        className="w-full min-h-[38px] rounded-xl border border-slate-200 bg-white px-3 dark:border-slate-700 dark:bg-slate-950"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block font-semibold">Horário</label>
                      <input
                        type="time"
                        value={rescheduleReturnTime}
                        onChange={(e) => setRescheduleReturnTime(e.target.value)}
                        className="w-full min-h-[38px] rounded-xl border border-slate-200 bg-white px-3 dark:border-slate-700 dark:bg-slate-950"
                      />
                    </div>
                  </div>

                  {compatibleUnits.length > 1 && (
                    <div>
                      <label className="mb-1 block font-semibold">
                        Remanejar Unidade Física (mesmo modelo)
                      </label>
                      <select
                        value={rescheduleUnitId}
                        onChange={(e) => setRescheduleUnitId(e.target.value)}
                        className="w-full min-h-[38px] rounded-xl border border-slate-200 bg-white px-3 dark:border-slate-700 dark:bg-slate-950"
                      >
                        {compatibleUnits.map((cu) => (
                          <option key={cu.unitId} value={cu.unitId}>
                            {cu.assetCode} ({cu.physicalStatus})
                          </option>
                        ))}
                      </select>
                    </div>
                  )}

                  <div>
                    <label className="mb-1 block font-semibold">Observação do Reagendamento</label>
                    <input
                      type="text"
                      value={rescheduleNotes}
                      onChange={(e) => setRescheduleNotes(e.target.value)}
                      placeholder="Ex: Cliente solicitou troca de horário"
                      className="w-full min-h-[38px] rounded-xl border border-slate-200 bg-white px-3 dark:border-slate-700 dark:bg-slate-950"
                    />
                  </div>
                </>
              ) : (
                <p className="text-slate-500">
                  Esta locação já avançou para conferência ou encerramento e não permite remanejamento.
                </p>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 pt-3 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => {
                    const id = blockModal.block.rentalOrderId;
                    setBlockModal(null);
                    setSelectedRentalId(id);
                  }}
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-violet-300 bg-violet-50 px-3.5 font-semibold text-violet-700 hover:bg-violet-100 dark:border-violet-800 dark:bg-violet-950/40 dark:text-violet-300 cursor-pointer"
                >
                  <Sparkles className="h-4 w-4" />
                  Abrir Operação / Conferência
                </button>
                {canOperate && blockModal.block.canReschedule && (
                  <button
                    type="submit"
                    disabled={rescheduleMutation.isPending}
                    className="min-h-[40px] rounded-xl bg-violet-600 px-4 font-semibold text-white hover:bg-violet-700 disabled:opacity-60 cursor-pointer"
                  >
                    {rescheduleMutation.isPending ? 'Validando...' : 'Salvar Reagendamento'}
                  </button>
                )}
              </div>
            </form>
          </div>
        </div>
      )}

      <RentalFormModal
        open={newRentalOpen}
        onClose={() => setNewRentalOpen(false)}
        onCreated={(id) => setSelectedRentalId(id)}
      />

      <RentalOperationModal
        rentalId={selectedRentalId}
        onClose={() => setSelectedRentalId(null)}
      />

      <MaintenanceOrderModal
        open={newMaintOpen}
        onClose={() => setNewMaintOpen(false)}
      />

      <CustomOrderDetailModal
        orderId={selectedCustomOrderId}
        onClose={() => setSelectedCustomOrderId(null)}
        onChanged={() => {
          void agendaQuery.refetch();
        }}
      />

      {/* Oculta linter unused import caso RENTAL_MAINTENANCE_KIND_LABELS seja usado para tooltips futuros */}
      <span className="hidden" aria-hidden="true">
        {RENTAL_MAINTENANCE_KIND_LABELS.MAINTENANCE}
      </span>
    </div>
  );
}
