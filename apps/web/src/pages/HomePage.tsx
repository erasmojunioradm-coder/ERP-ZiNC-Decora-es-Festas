import {useQuery} from '@tanstack/react-query';
import {
  AlertTriangle,
  CalendarCheck,
  CalendarClock,
  FileText,
  FolderKanban,
  HelpCircle,
  PinOff,
  Server,
  ShoppingCart,
  Sparkles,
} from 'lucide-react';
import {useNavigate} from 'react-router-dom';
import {SYSTEM_CONSTANTS, type HealthResponse} from '@zinc/shared';
import type {InventoryAlertsResponse} from '../components/inventory/inventory-types.js';
import type {OperationalSummaryResponse} from '../components/rentals/rental-types.js';
import {MENU_REGISTRY} from '../config/menu-registry.js';
import {useAuth} from '../context/AuthContext.js';
import {usePreferences} from '../context/PreferencesContext.js';
import {
  PageHeader,
  QuickActionTile,
  SectionCard,
  StatCard,
  StatusBadge,
} from '../components/ui/index.js';
import {apiFetch} from '../lib/api.js';

export function HomePage({
  health,
  latencyMs,
  isHealthError,
  onRefreshHealth,
}: {
  health?: HealthResponse;
  latencyMs?: number;
  isHealthError: boolean;
  onRefreshHealth: () => void;
}) {
  const navigate = useNavigate();
  const {favorites, toggleFavorite} = usePreferences();
  const {user, hasPermission} = useAuth();

  const canSeeAlerts =
    hasPermission('dashboard:view') ||
    hasPermission('inventory:view') ||
    hasPermission('assets:view');

  const canSeeRentalsSummary =
    Boolean(user?.isOwner) ||
    hasPermission('dashboard:view') ||
    hasPermission('rentals:view') ||
    hasPermission('orders:view') ||
    hasPermission('agenda:view') ||
    hasPermission('pos:operate');

  const canSeePosSession =
    Boolean(user?.isOwner) ||
    hasPermission('pos:operate') ||
    hasPermission('sales:view');

  const alertsQuery = useQuery({
    queryKey: ['inventory-alerts'],
    enabled: canSeeAlerts,
    queryFn: () => apiFetch<InventoryAlertsResponse>('/api/v1/inventory/alerts'),
  });

  const rentalSummaryQuery = useQuery({
    queryKey: ['rental-operational-summary'],
    enabled: canSeeRentalsSummary,
    queryFn: () => apiFetch<OperationalSummaryResponse>('/api/v1/rentals/operational-summary'),
  });

  const posCurrentSessionQuery = useQuery({
    queryKey: ['pos-current-session-home'],
    enabled: canSeePosSession,
    queryFn: () =>
      apiFetch<{session: {id: string; code: string; operatorName: string} | null}>(
        '/api/v1/pos/sessions/current',
      ),
  });

  const favoriteMenus = MENU_REGISTRY.filter(
    (entry) => favorites.includes(entry.id) && hasPermission(entry.permission),
  );
  const serverOnline = Boolean(health?.ok && health?.dbStatus === 'ok');
  const alertsData = alertsQuery.data;
  const rentalSummary = rentalSummaryQuery.data;
  const openPosSession = posCurrentSessionQuery.data?.session ?? null;

  const quickActions = [
    {
      permission: 'pos:operate',
      title: 'Abrir Caixa PDV',
      subtitle: openPosSession
        ? `Caixa aberto · ${openPosSession.code} (${openPosSession.operatorName})`
        : 'Caixa fechado · Clique para abrir',
      icon: ShoppingCart,
      tone: 'violet' as const,
      route: '/pdv',
    },
    {
      permission: 'quotes:view',
      title: 'Novo Orçamento',
      subtitle: 'Proposta para WhatsApp e PDF',
      icon: FileText,
      tone: 'rose' as const,
      route: '/orcamentos',
    },
    {
      permission: 'rentals:view',
      title: 'Nova Locação',
      subtitle: 'Reservar peças e kits',
      icon: Sparkles,
      tone: 'indigo' as const,
      route: '/locacoes',
    },
    {
      permission: 'orders:view',
      title: 'Nova Encomenda',
      subtitle: 'Arcos de balões e painéis',
      icon: FolderKanban,
      tone: 'amber' as const,
      route: '/encomendas',
    },
    {
      permission: 'rentals:view',
      title: 'Devoluções do Dia',
      subtitle: 'Conferir retorno de acervo',
      icon: CalendarCheck,
      tone: 'emerald' as const,
      route: '/locacoes',
    },
  ].filter((item) => hasPermission(item.permission));

  return (
    <div className="space-y-5">
      <PageHeader
        kicker={`${SYSTEM_CONSTANTS.COMPANY_DISPLAY_NAME} · Olá, ${user?.name ?? 'equipe'} (${user?.roleName ?? 'Loja'})`}
        title="Hoje na Loja"
        subtitle="Sistema funcionando — ZiNC Decorações & Festas. Acesse seus atalhos operacionais e favoritos do dia."
        actions={
          <div className="flex items-center gap-3">
            <StatusBadge
              tone={serverOnline ? 'success' : isHealthError ? 'danger' : 'info'}
              label={
                serverOnline
                  ? `Servidor OK (${latencyMs ?? 0} ms)`
                  : isHealthError
                    ? 'Servidor desconectado'
                    : 'Verificando servidor'
              }
            />
            <button
              type="button"
              onClick={() => navigate('/ajuda/onde-fica')}
              className="inline-flex min-h-[42px] items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap cursor-pointer"
            >
              <HelpCircle className="h-4 w-4 text-violet-600 dark:text-violet-400" />
              Onde fica cada função?
            </button>
          </div>
        }
      />

      {/* Atalhos rápidos grandes e coloridos */}
      {quickActions.length > 0 && (
        <section aria-label="Atalhos rápidos da loja" className="space-y-3">
          <h2 className="text-sm font-semibold text-slate-600 dark:text-slate-300">
            Atalhos rápidos do dia
          </h2>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
            {quickActions.map((action) => (
              <QuickActionTile
                key={action.title}
                title={action.title}
                subtitle={action.subtitle}
                icon={action.icon}
                tone={action.tone}
                onClick={() => navigate(action.route)}
              />
            ))}
          </div>
        </section>
      )}

      {/* Indicadores próprios da Loja */}
      <section aria-label="Indicadores da loja" className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label="Servidor e Banco Local"
          value={serverOnline ? `v${health?.version ?? '0.1.0'}` : 'Offline'}
          hint={
            serverOnline
              ? `Esquema ${health?.schemaVersion ?? '-'} · SQLite ${(health?.journalMode ?? 'wal').toUpperCase()}`
              : 'Clique para verificar conexão'
          }
          icon={Server}
          tone={serverOnline ? 'emerald' : 'rose'}
          onClick={onRefreshHealth}
        />
        <StatCard
          label="Alertas de Estoque e Patrimônio"
          value={String(alertsData?.totals?.totalAlerts ?? 0)}
          hint={
            alertsData && (alertsData.totals?.totalAlerts ?? 0) > 0
              ? `${alertsData.totals?.lowStockCount ?? 0} reposição · ${alertsData.totals?.lotAlertsCount ?? 0} validade · ${alertsData.totals?.assetAlertsCount ?? 0} patrimônio`
              : 'Tudo em dia sem vencimentos próximos'
          }
          icon={AlertTriangle}
          tone={(alertsData?.totals?.totalAlerts ?? 0) > 0 ? 'amber' : 'emerald'}
          onClick={() => navigate('/estoque')}
        />
        <StatCard
          label="Retiradas / Devoluções Hoje"
          value={String(rentalSummary?.counts?.todayPickupsReturns ?? 0)}
          hint={
            rentalSummary
              ? `${rentalSummary.todayPickups?.length ?? 0} saída(s) · ${rentalSummary.todayReturns?.length ?? 0} retorno(s)${(rentalSummary.counts?.overdueReturns ?? 0) > 0 ? ` · ${rentalSummary.counts?.overdueReturns ?? 0} atrasada(s)` : ''}`
              : 'Agenda integrada de locações'
          }
          icon={CalendarClock}
          tone={(rentalSummary?.counts?.overdueReturns ?? 0) > 0 ? 'rose' : 'violet'}
          onClick={() => navigate('/agenda')}
        />
        <StatCard
          label="Encomendas em Produção"
          value={String(rentalSummary?.counts?.customOrdersInProduction ?? 0)}
          hint={
            rentalSummary
              ? `${rentalSummary.counts?.customOrdersReady ?? 0} pronta(s)${(rentalSummary.counts?.customOrdersOverdue ?? 0) > 0 ? ` · ${rentalSummary.counts?.customOrdersOverdue ?? 0} atrasada(s)` : ''}`
              : 'Arcos, painéis e personalizados'
          }
          icon={FolderKanban}
          tone={(rentalSummary?.counts?.customOrdersOverdue ?? 0) > 0 ? 'rose' : 'amber'}
          onClick={() => navigate('/encomendas')}
        />
      </section>

      {/* Alertas operacionais de Locação, Devolução, Atrasos e Manutenção */}
      {canSeeRentalsSummary && (
        <SectionCard
          title="Movimentação do Dia na Locação, Atrasos e Manutenção"
          description="Retiradas agendadas para hoje, devoluções esperadas, itens em atraso e peças paradas em manutenção ou limpeza."
          action={
            <div className="flex flex-wrap gap-2">
              {hasPermission('contracts:view') && (
                <button
                  type="button"
                  onClick={() => navigate('/contratos')}
                  className="rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-semibold text-violet-700 hover:bg-violet-50 dark:border-slate-700 dark:text-violet-300 cursor-pointer"
                >
                  Contratos ({rentalSummary?.counts?.unsignedContracts ?? 0} pendente(s))
                </button>
              )}
              <button
                type="button"
                onClick={() => navigate('/locacoes')}
                className="rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-semibold text-violet-700 hover:bg-violet-50 dark:border-slate-700 dark:text-violet-300 cursor-pointer"
              >
                Abrir Locações
              </button>
              <button
                type="button"
                onClick={() => navigate('/agenda')}
                className="rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-semibold text-violet-700 hover:bg-violet-50 dark:border-slate-700 dark:text-violet-300 cursor-pointer"
              >
                Ver Agenda Gantt
              </button>
            </div>
          }
        >
          {!rentalSummary ||
          ((rentalSummary.todayPickups?.length ?? 0) === 0 &&
            (rentalSummary.todayReturns?.length ?? 0) === 0 &&
            (rentalSummary.overdueList?.length ?? 0) === 0 &&
            (rentalSummary.maintenanceList?.length ?? 0) === 0 &&
            (rentalSummary.customOrdersList?.length ?? 0) === 0 &&
            (rentalSummary.unsignedContracts?.length ?? 0) === 0 &&
            (rentalSummary.counts?.expiringContracts ?? 0) === 0) ? (
            <p className="text-sm text-slate-500 dark:text-slate-400">
              Nenhuma retirada, devolução pendente, encomenda ativa ou manutenção em aberto hoje.
            </p>
          ) : (
            <div className="divide-y divide-slate-200 dark:divide-slate-800">
              {(rentalSummary.overdueList ?? []).slice(0, 5).map((item) => (
                <div
                  key={`overdue-${item.id}`}
                  className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-xs"
                >
                  <div>
                    <p className="font-semibold text-rose-700 dark:text-rose-300">
                      ATRASO: {item.code} — {item.customerName}
                    </p>
                    <p className="text-slate-500">
                      Retorno previsto: {item.returnDate} ({item.returnTime}) · {item.lateDays} dia(s) de atraso · {item.unitsCount} peça(s)
                    </p>
                  </div>
                  <StatusBadge label="Devolução atrasada" tone="danger" />
                </div>
              ))}
              {(rentalSummary.todayPickups ?? []).slice(0, 5).map((item) => (
                <div
                  key={`pickup-${item.id}`}
                  className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-xs"
                >
                  <div>
                    <p className="font-semibold text-slate-900 dark:text-white">
                      Retirada Hoje: {item.code} — {item.customerName}
                    </p>
                    <p className="text-slate-500">
                      Horário: {item.pickupTime} · {item.unitsCount} peça(s)
                    </p>
                  </div>
                  <StatusBadge label="Saída prevista" tone="info" />
                </div>
              ))}
              {(rentalSummary.todayReturns ?? []).slice(0, 5).map((item) => (
                <div
                  key={`return-${item.id}`}
                  className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-xs"
                >
                  <div>
                    <p className="font-semibold text-slate-900 dark:text-white">
                      Devolução Hoje: {item.code} — {item.customerName}
                    </p>
                    <p className="text-slate-500">
                      Horário: {item.returnTime} · {item.unitsCount} peça(s)
                    </p>
                  </div>
                  <StatusBadge label="Retorno esperado" tone="success" />
                </div>
              ))}
              {(rentalSummary.maintenanceList ?? []).slice(0, 4).map((m) => (
                <div
                  key={`maint-${m.id}`}
                  className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-xs"
                >
                  <div>
                    <p className="font-semibold text-slate-900 dark:text-white">
                      {m.code}: {m.assetCode} — {m.modelName}
                    </p>
                    <p className="text-slate-500">{m.description}</p>
                  </div>
                  <StatusBadge label="Em manutenção / limpeza" tone="warning" />
                </div>
              ))}
              {(rentalSummary.unsignedContracts ?? []).slice(0, 4).map((c) => (
                <div
                  key={`unsigned-ctr-${c.id}`}
                  className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-xs"
                >
                  <div>
                    <button
                      type="button"
                      onClick={() => navigate(`/contratos?open=${c.id}`)}
                      className="font-semibold text-amber-800 hover:underline dark:text-amber-300 cursor-pointer"
                    >
                      Contrato sem assinatura: {c.code} — {c.customerName}
                    </button>
                    <p className="text-slate-500">
                      Retirada/Entrega: {c.pickupDate || 'A definir'}
                    </p>
                  </div>
                  <StatusBadge
                    label={c.status === 'AWAITING_SIGNATURE' ? 'Aguardando assinatura' : 'Rascunho sem assinatura'}
                    tone="warning"
                  />
                </div>
              ))}
              {(rentalSummary.customOrdersList ?? []).slice(0, 5).map((co) => (
                <div
                  key={`custom-order-${co.id}`}
                  className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-xs"
                >
                  <div>
                    <button
                      type="button"
                      onClick={() => navigate('/encomendas')}
                      className={`font-semibold hover:underline cursor-pointer ${
                        co.delay?.isOverdue
                          ? 'text-rose-700 dark:text-rose-300'
                          : 'text-slate-900 dark:text-white'
                      }`}
                    >
                      Encomenda {co.code} — {co.title} ({co.customerName})
                    </button>
                    <p className="text-slate-500">
                      Entrega: {co.dueDate} ({co.dueTime})
                      {co.assignedName ? ` · Resp.: ${co.assignedName}` : ''}
                    </p>
                  </div>
                  <StatusBadge
                    label={
                      co.delay?.isOverdue
                        ? co.delay.label
                        : co.stage === 'READY'
                          ? 'Pronta p/ entrega'
                          : 'Em produção'
                    }
                    tone={co.delay?.isOverdue ? 'danger' : co.stage === 'READY' ? 'success' : 'warning'}
                  />
                </div>
              ))}
              {(rentalSummary.counts?.expiringContracts ?? 0) > 0 && (
                <div className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-xs">
                  <div>
                    <button
                      type="button"
                      onClick={() => navigate('/contratos')}
                      className="font-semibold text-violet-700 hover:underline dark:text-violet-300 cursor-pointer"
                    >
                      {rentalSummary.counts?.expiringContracts ?? 0} contrato(s) ativo(s) vencendo nos próximos 7 dias
                    </button>
                  </div>
                  <StatusBadge label="A vencer" tone="info" />
                </div>
              )}
            </div>
          )}
        </SectionCard>
      )}

      {/* Alertas reais de Estoque, Validade e Patrimônio */}
      {canSeeAlerts && (
        <SectionCard
          title="Alertas de Estoque, Validade e Patrimônio"
          description="Monitoramento automático de itens abaixo do mínimo, lotes perto do vencimento e garantias/seguros patrimoniais."
          action={
            <div className="flex flex-wrap gap-2">
              {hasPermission('inventory:view') && (
                <button
                  type="button"
                  onClick={() => navigate('/estoque')}
                  className="rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-semibold text-violet-700 hover:bg-violet-50 dark:border-slate-700 dark:text-violet-300 cursor-pointer"
                >
                  Abrir Estoque & Compras
                </button>
              )}
              {hasPermission('assets:view') && (
                <button
                  type="button"
                  onClick={() => navigate('/patrimonio')}
                  className="rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-semibold text-violet-700 hover:bg-violet-50 dark:border-slate-700 dark:text-violet-300 cursor-pointer"
                >
                  Abrir Patrimônio
                </button>
              )}
            </div>
          }
        >
          {!alertsData || (alertsData.totals?.totalAlerts ?? 0) === 0 ? (
            <p className="text-sm text-slate-500 dark:text-slate-400">
              Nenhum alerta pendente no momento — estoques mínimos, validades de lotes, garantias e seguros estão sob controle.
            </p>
          ) : (
            <div className="divide-y divide-slate-200 dark:divide-slate-800">
              {(alertsData.lowStockAlerts ?? []).slice(0, 5).map((item) => (
                <div
                  key={`low-${item.id}`}
                  className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-xs"
                >
                  <div>
                    <p className="font-semibold text-slate-900 dark:text-white">
                      Reposição: {item.code} — {item.name}
                    </p>
                    <p className="text-slate-500">
                      Saldo atual: {item.currentQty} (gatilho {item.triggerQty}) · Sugerido comprar:{' '}
                      {item.suggestedOrderQty}
                    </p>
                  </div>
                  <StatusBadge label="Estoque abaixo do mínimo" tone="warning" />
                </div>
              ))}
              {(alertsData.lotAlerts ?? []).slice(0, 5).map((lot) => (
                <div
                  key={`lot-${lot.id}`}
                  className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-xs"
                >
                  <div>
                    <p className="font-semibold text-slate-900 dark:text-white">
                      Lote {lot.lotCode}: {lot.itemCode} — {lot.itemName}
                    </p>
                    <p className="text-slate-500">
                      Validade: {lot.expiresAt} · Restam {lot.remainingQty} unidade(s)
                    </p>
                  </div>
                  <StatusBadge
                    label={
                      lot.status === 'EXPIRED'
                        ? 'Lote vencido'
                        : `Vence em ${lot.daysRemaining ?? 0} dia(s)`
                    }
                    tone={lot.status === 'EXPIRED' ? 'danger' : 'warning'}
                  />
                </div>
              ))}
              {(alertsData.assetAlerts ?? []).slice(0, 5).map((asset, i) => (
                <div
                  key={`asset-${asset.assetId}-${asset.kind}-${i}`}
                  className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-xs"
                >
                  <div>
                    <p className="font-semibold text-slate-900 dark:text-white">
                      Patrimônio {asset.assetCode} — {asset.description}
                    </p>
                    <p className="text-slate-500">{asset.title}</p>
                  </div>
                  <StatusBadge
                    label={asset.kind === 'INSURANCE' ? 'Seguro' : asset.kind === 'WARRANTY' ? 'Garantia' : asset.kind === 'MAINTENANCE' ? 'Manutenção' : 'Revisão'}
                    tone={
                      asset.severity === 'danger'
                        ? 'danger'
                        : asset.severity === 'warning'
                          ? 'warning'
                          : 'info'
                    }
                  />
                </div>
              ))}
            </div>
          )}
        </SectionCard>
      )}

      {/* Favoritos fixados pelo usuário */}
      <SectionCard
        title="Seus atalhos favoritos"
        description="Fixe as telas que você mais usa em 'Onde fica cada função?' para acessá-las aqui."
        action={
          <button
            type="button"
            onClick={() => navigate('/ajuda/onde-fica')}
            className="rounded-xl border border-slate-200 px-3.5 py-2 text-xs font-semibold text-violet-700 hover:bg-violet-50 dark:border-slate-700 dark:text-violet-300 dark:hover:bg-violet-950/50 cursor-pointer"
          >
            Gerenciar favoritos
          </button>
        }
      >
        {favoriteMenus.length === 0 ? (
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Você ainda não fixou nenhum atalho favorito. Abra &ldquo;Onde fica cada função?&rdquo; e
            clique no ícone de fixar em qualquer tela.
          </p>
        ) : (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {favoriteMenus.map((entry) => {
              const Icon = entry.icon;
              return (
                <div
                  key={entry.id}
                  className="flex items-start justify-between gap-3 rounded-xl border border-slate-200 p-4 transition-colors hover:border-violet-300 dark:border-slate-800 dark:hover:border-violet-700"
                >
                  <button
                    type="button"
                    onClick={() => navigate(entry.route)}
                    className="flex min-w-0 flex-1 items-start gap-3 text-left cursor-pointer"
                  >
                    <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-violet-100 text-violet-700 dark:bg-violet-950 dark:text-violet-300">
                      <Icon className="h-4 w-4" />
                    </div>
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold text-slate-900 dark:text-white">
                        {entry.label}
                      </p>
                      <p className="mt-0.5 line-clamp-2 text-xs text-slate-500 dark:text-slate-400">
                        {entry.description}
                      </p>
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => toggleFavorite(entry.id)}
                    aria-label={`Remover ${entry.label} dos favoritos`}
                    title="Remover dos favoritos"
                    className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-rose-600 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    <PinOff className="h-4 w-4" />
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </SectionCard>
    </div>
  );
}
