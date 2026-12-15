import {useMutation, useQuery, useQueryClient} from '@tanstack/react-query';
import {
  formatBRL,
  RENTAL_MAINTENANCE_KIND_LABELS,
  RENTAL_MAINTENANCE_STATUS_META,
  RENTAL_STATUS_META,
} from '@zinc/shared';
import {
  AlertTriangle,
  CalendarCheck,
  CheckCircle2,
  ClipboardCheck,
  Plus,
  Search,
  Settings2,
  Sparkles,
  Wrench,
} from 'lucide-react';
import {useEffect, useState} from 'react';
import {MaintenanceOrderModal} from '../../components/rentals/MaintenanceOrderModal.js';
import {RentalFormModal} from '../../components/rentals/RentalFormModal.js';
import {RentalOperationModal} from '../../components/rentals/RentalOperationModal.js';
import type {
  OperationalSummaryResponse,
  RentalMaintenanceRecord,
  RentalOrderRecord,
  RentalRulesResponse,
} from '../../components/rentals/rental-types.js';
import {EmptyState, PageHeader, SectionCard, StatCard, StatusBadge, useToast} from '../../components/ui/index.js';
import {useAuth} from '../../context/AuthContext.js';
import {apiFetch} from '../../lib/api.js';

export function LocacoesPage() {
  const {showToast} = useToast();
  const {user, hasPermission} = useAuth();
  const queryClient = useQueryClient();

  const canOperate =
    Boolean(user?.isOwner) || hasPermission('rentals:edit') || hasPermission('pos:operate');
  const canConfigRules =
    Boolean(user?.isOwner) || hasPermission('admin:settings') || hasPermission('approvals:manage');

  const [tab, setTab] = useState<'rentals' | 'maintenance' | 'rules'>('rentals');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [overdueOnly, setOverdueOnly] = useState(false);
  const [search, setSearch] = useState('');

  const [newRentalOpen, setNewRentalOpen] = useState(false);
  const [selectedRentalId, setSelectedRentalId] = useState<string | null>(null);
  const [newMaintOpen, setNewMaintOpen] = useState(false);

  // Regras
  const [holdHours, setHoldHours] = useState(48);
  const [prepHours, setPrepHours] = useState(12);
  const [requireDeposit, setRequireDeposit] = useState(true);

  const summaryQuery = useQuery({
    queryKey: ['rental-operational-summary'],
    queryFn: () => apiFetch<OperationalSummaryResponse>('/api/v1/rentals/operational-summary'),
  });

  const rentalsQuery = useQuery({
    queryKey: ['rentals-list', statusFilter, overdueOnly, search],
    queryFn: () =>
      apiFetch<{rentals: RentalOrderRecord[]}>(
        `/api/v1/rentals?status=${encodeURIComponent(statusFilter)}&overdueOnly=${overdueOnly}&search=${encodeURIComponent(search.trim())}`,
      ),
  });

  const maintQuery = useQuery({
    queryKey: ['rental-maintenance'],
    enabled: tab === 'maintenance',
    queryFn: () =>
      apiFetch<{maintenanceOrders: RentalMaintenanceRecord[]}>('/api/v1/rentals/maintenance'),
  });

  const rulesQuery = useQuery({
    queryKey: ['rental-rules'],
    enabled: tab === 'rules',
    queryFn: () => apiFetch<RentalRulesResponse>('/api/v1/rentals/rules'),
  });

  useEffect(() => {
    if (rulesQuery.data?.rules) {
      setHoldHours(rulesQuery.data.rules.provisionalQuoteHoldHours);
      setPrepHours(rulesQuery.data.rules.defaultPrepTurnoverHours);
      setRequireDeposit(rulesQuery.data.rules.requireDepositConfirmation);
    }
  }, [rulesQuery.data]);

  const maintStatusMutation = useMutation({
    mutationFn: (params: {id: string; status: 'IN_PROGRESS' | 'COMPLETED' | 'CANCELLED'}) =>
      apiFetch(`/api/v1/rentals/maintenance/${params.id}/status`, {
        method: 'POST',
        body: {status: params.status},
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({queryKey: ['rental-maintenance']});
      void queryClient.invalidateQueries({queryKey: ['rental-operational-summary']});
      void queryClient.invalidateQueries({queryKey: ['rental-agenda']});
      showToast({title: 'Ordem de manutenção atualizada', tone: 'success'});
    },
    onError: (err: Error) => {
      showToast({title: 'Erro ao atualizar manutenção', description: err.message, tone: 'error'});
    },
  });

  const saveRulesMutation = useMutation({
    mutationFn: () =>
      apiFetch('/api/v1/rentals/rules', {
        method: 'PATCH',
        body: {
          provisionalQuoteHoldHours: holdHours,
          defaultPrepTurnoverHours: prepHours,
          requireDepositConfirmation: requireDeposit,
        },
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({queryKey: ['rental-rules']});
      showToast({title: 'Regras de locação atualizadas', tone: 'success'});
    },
    onError: (err: Error) => {
      showToast({title: 'Erro ao salvar regras', description: err.message, tone: 'error'});
    },
  });

  const rentals = rentalsQuery.data?.rentals ?? [];
  const summary = summaryQuery.data;

  return (
    <div className="min-w-0 space-y-4">
      <PageHeader
        kicker="Operação de Acervo"
        title="Locações, Devoluções e Manutenção"
        subtitle="Acompanhe reservas, separação, retiradas, conferência física com foto na devolução, avarias, atrasos e limpeza de peças."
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
                  Abrir Manutenção / Limpeza
                </button>
                <button
                  type="button"
                  onClick={() => setNewRentalOpen(true)}
                  className="inline-flex min-h-[40px] items-center gap-2 rounded-xl bg-violet-600 px-4 text-sm font-semibold text-white hover:bg-violet-700 cursor-pointer"
                >
                  <Plus className="h-4 w-4" />
                  Nova Reserva / Locação
                </button>
              </>
            )}
          </div>
        }
      />

      <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label="Retiradas / Devoluções Hoje"
          value={String(summary?.counts?.todayPickupsReturns ?? 0)}
          hint={`${summary?.todayPickups?.length ?? 0} saídas · ${summary?.todayReturns?.length ?? 0} retornos`}
          icon={CalendarCheck}
          tone="violet"
        />
        <StatCard
          label="Devoluções Atrasadas"
          value={String(summary?.counts.overdueReturns ?? 0)}
          hint="Peças bloqueadas até conferência"
          icon={AlertTriangle}
          tone={(summary?.counts.overdueReturns ?? 0) > 0 ? 'rose' : 'emerald'}
          onClick={() => {
            setTab('rentals');
            setOverdueOnly(true);
          }}
        />
        <StatCard
          label="Cobranças p/ Aprovação"
          value={String(summary?.counts.pendingApprovals ?? 0)}
          hint="Avarias, perdas ou multas"
          icon={ClipboardCheck}
          tone={(summary?.counts.pendingApprovals ?? 0) > 0 ? 'amber' : 'emerald'}
        />
        <StatCard
          label="Peças em Manutenção / Limpeza"
          value={String(summary?.counts.maintenanceActive ?? 0)}
          hint="Indisponíveis para reserva"
          icon={Wrench}
          tone="amber"
          onClick={() => setTab('maintenance')}
        />
      </div>

      {/* Navegação por abas */}
      <div className="flex flex-wrap gap-1.5 rounded-xl border border-slate-200 bg-slate-100/80 p-1 dark:border-slate-800 dark:bg-slate-950">
        {[
          {id: 'rentals', label: 'Locações & Reservas', icon: Sparkles},
          {id: 'maintenance', label: 'Manutenção & Limpeza do Acervo', icon: Wrench},
          {id: 'rules', label: 'Regras de Reserva & Preparo', icon: Settings2},
        ].map((item) => {
          const Icon = item.icon;
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id as 'rentals' | 'maintenance' | 'rules')}
              className={`inline-flex min-h-[38px] items-center gap-2 rounded-lg px-4 text-xs font-semibold cursor-pointer ${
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

      {tab === 'rentals' && (
        <SectionCard
          title="Carteira Operacional de Locações"
          description="Somente a conferência física de devolução (Conferido) libera as peças intactas para nova locação."
          action={
            <div className="flex flex-wrap items-center gap-2">
              <label className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 px-3 py-2 text-xs font-semibold dark:border-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={overdueOnly}
                  onChange={(e) => setOverdueOnly(e.target.checked)}
                  className="h-3.5 w-3.5 accent-rose-600"
                />
                Somente atrasadas
              </label>
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Código, cliente ou patrimônio..."
                  className="min-h-[38px] rounded-xl border border-slate-200 bg-white pl-9 pr-3 text-xs dark:border-slate-700 dark:bg-slate-950"
                />
              </div>
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="min-h-[38px] rounded-xl border border-slate-200 bg-white px-3 text-xs dark:border-slate-700 dark:bg-slate-950"
              >
                <option value="ALL">Todos os status</option>
                <option value="RESERVED">Reservado</option>
                <option value="SEPARATED">Separado</option>
                <option value="PICKED_UP">Retirado / Entregue</option>
                <option value="IN_RENTAL">Em locação</option>
                <option value="RETURNED">Devolvido (aguard. conferência)</option>
                <option value="INSPECTED">Conferido</option>
                <option value="CLOSED">Encerrado</option>
                <option value="CANCELLED">Cancelado</option>
              </select>
            </div>
          }
        >
          {rentals.length === 0 ? (
            <EmptyState
              title="Nenhuma locação encontrada"
              description="Converta um orçamento aprovado ou registre uma nova reserva diretamente pelo botão acima."
              actionLabel={canOperate ? 'Nova Reserva / Locação' : undefined}
              onAction={canOperate ? () => setNewRentalOpen(true) : undefined}
            />
          ) : (
            <div className="max-h-[58vh] overflow-auto">
              <table className="w-full min-w-[820px] text-left text-xs">
                <thead className="sticky top-0 z-10 bg-slate-50/95 backdrop-blur-xs dark:bg-slate-950/95">
                  <tr className="border-b border-slate-200 text-slate-500 dark:border-slate-800 dark:text-slate-400">
                    <th className="py-2.5 pr-3 font-semibold">Locação</th>
                    <th className="py-2.5 px-3 font-semibold">Cliente & Tema</th>
                    <th className="py-2.5 px-3 font-semibold">Saída / Devolução</th>
                    <th className="py-2.5 px-3 font-semibold">Peças Alocadas</th>
                    <th className="py-2.5 px-3 font-semibold">Etapa</th>
                    <th className="py-2.5 px-3 font-semibold text-right">Valor</th>
                    <th className="py-2.5 pl-3 font-semibold text-right">Operação</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {rentals.map((r) => {
                    const meta = RENTAL_STATUS_META[r.status] ?? {
                      label: r.status,
                      tone: 'neutral' as const,
                    };
                    const allocs = r.allocations ?? [];
                    return (
                      <tr key={r.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-900/50">
                        <td className="py-3 pr-3 font-mono font-bold text-violet-700 dark:text-violet-300">
                          {r.code}
                        </td>
                        <td className="py-3 px-3">
                          <p className="font-semibold text-slate-900 dark:text-white">{r.customerName}</p>
                          <p className="text-[11px] text-slate-500">{r.eventTheme || r.customerPhone || '-'}</p>
                        </td>
                        <td className="py-3 px-3 text-slate-600 dark:text-slate-300">
                          <p>Saída: {r.pickupDate} ({r.pickupTime})</p>
                          <p className={r.isOverdue ? 'font-bold text-rose-600' : 'text-[11px] text-slate-400'}>
                            Prev.: {r.returnDate} ({r.returnTime}) {r.isOverdue ? '· ATRASADA' : ''}
                          </p>
                        </td>
                        <td className="py-3 px-3">
                          <span className="font-mono text-[11px] text-slate-600 dark:text-slate-300">
                            {allocs.slice(0, 3).map((a) => a.unitAssetCode).join(', ')}
                            {allocs.length > 3 ? ` +${allocs.length - 3}` : ''}
                          </span>
                        </td>
                        <td className="py-3 px-3">
                          <div className="flex flex-wrap items-center gap-1">
                            <StatusBadge tone={r.isOverdue ? 'danger' : meta.tone} label={meta.label} />
                            {(r.pendingApprovalChargesCount ?? 0) > 0 && (
                              <StatusBadge
                                tone="warning"
                                label={`${r.pendingApprovalChargesCount} pend.`}
                              />
                            )}
                          </div>
                        </td>
                        <td className="py-3 px-3 text-right font-mono font-bold tabular-nums">
                          {formatBRL(r.totalCents ?? 0)}
                        </td>
                        <td className="py-3 pl-3 text-right">
                          <button
                            type="button"
                            onClick={() => setSelectedRentalId(r.id)}
                            className="rounded-lg bg-violet-600 px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-violet-700 cursor-pointer"
                          >
                            Gerenciar / Conferir
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </SectionCard>
      )}

      {tab === 'maintenance' && (
        <SectionCard
          title="Ordens de Manutenção, Reparo e Limpeza"
          description="Peças com ordem aberta ou em execução ficam automaticamente bloqueadas na disponibilidade e na Agenda."
        >
          {(maintQuery.data?.maintenanceOrders ?? []).length === 0 ? (
            <EmptyState
              title="Nenhuma ordem de manutenção ou limpeza"
              description="Quando alguma peça precisar de reparo pós-avaria ou higienização, abra uma ordem para proteger a disponibilidade."
              actionLabel={canOperate ? 'Abrir Ordem de Manutenção' : undefined}
              onAction={canOperate ? () => setNewMaintOpen(true) : undefined}
            />
          ) : (
            <div className="divide-y divide-slate-200 dark:divide-slate-800">
              {(maintQuery.data?.maintenanceOrders ?? []).map((m) => {
                const stMeta = RENTAL_MAINTENANCE_STATUS_META[m.status] ?? {
                  label: m.status,
                  tone: 'neutral' as const,
                };
                return (
                  <div key={m.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-xs">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-mono font-bold text-amber-700 dark:text-amber-300">{m.code}</span>
                        <span className="font-semibold text-slate-900 dark:text-white">
                          {m.rentalUnit?.assetCode} — {m.rentalUnit?.rentalModel?.name ?? 'Peça'}
                        </span>
                        <StatusBadge tone={stMeta.tone} label={stMeta.label} />
                      </div>
                      <p className="mt-0.5 text-slate-600 dark:text-slate-300">
                        {RENTAL_MAINTENANCE_KIND_LABELS[m.serviceKind] ?? m.serviceKind} · {m.description}
                      </p>
                      <p className="text-[11px] text-slate-400">
                        Início: {m.startDate} {m.expectedEndDate ? `· Previsão: ${m.expectedEndDate}` : ''} · Custo: {formatBRL(m.costCents ?? 0)}
                      </p>
                    </div>
                    {canOperate && (m.status === 'OPEN' || m.status === 'IN_PROGRESS') && (
                      <div className="flex items-center gap-2">
                        {m.status === 'OPEN' && (
                          <button
                            type="button"
                            onClick={() => maintStatusMutation.mutate({id: m.id, status: 'IN_PROGRESS'})}
                            className="rounded-lg border border-slate-200 px-3 py-1.5 font-semibold hover:bg-slate-100 dark:border-slate-700 cursor-pointer"
                          >
                            Iniciar
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => maintStatusMutation.mutate({id: m.id, status: 'COMPLETED'})}
                          className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 font-semibold text-white hover:bg-emerald-700 cursor-pointer"
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          Concluir & Liberar Peça
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </SectionCard>
      )}

      {tab === 'rules' && (
        <SectionCard
          title="Regras de Reserva, Hold de Orçamento e Tempo de Preparo"
          description="Defina os critérios aplicados automaticamente no cálculo de disponibilidade e conversão de orçamentos."
        >
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                Validade da reserva provisória de orçamento (horas)
              </label>
              <input
                type="number"
                min={1}
                max={720}
                disabled={!canConfigRules}
                value={holdHours}
                onChange={(e) => setHoldHours(Number(e.target.value) || 48)}
                className="w-full min-h-[42px] rounded-xl border border-slate-200 bg-white px-3 text-sm dark:border-slate-700 dark:bg-slate-950"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                Tempo padrão de preparo/limpeza entre locações (horas)
              </label>
              <input
                type="number"
                min={0}
                max={720}
                disabled={!canConfigRules}
                value={prepHours}
                onChange={(e) => setPrepHours(Number(e.target.value) || 12)}
                className="w-full min-h-[42px] rounded-xl border border-slate-200 bg-white px-3 text-sm dark:border-slate-700 dark:bg-slate-950"
              />
            </div>
            <div className="flex items-end">
              <label className="flex min-h-[42px] w-full items-center gap-2 rounded-xl border border-slate-200 px-3 text-xs font-semibold dark:border-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  disabled={!canConfigRules}
                  checked={requireDeposit}
                  onChange={(e) => setRequireDeposit(e.target.checked)}
                  className="h-4 w-4 accent-violet-600"
                />
                Exigir sinal para confirmar reserva definitiva
              </label>
            </div>
          </div>
          {canConfigRules && (
            <div className="mt-4 flex justify-end">
              <button
                type="button"
                disabled={saveRulesMutation.isPending}
                onClick={() => saveRulesMutation.mutate()}
                className="min-h-[42px] rounded-xl bg-violet-600 px-5 text-sm font-semibold text-white hover:bg-violet-700 cursor-pointer"
              >
                {saveRulesMutation.isPending ? 'Salvando...' : 'Salvar Regras da Loja'}
              </button>
            </div>
          )}
        </SectionCard>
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
    </div>
  );
}
