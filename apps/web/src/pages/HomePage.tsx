import {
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

  const favoriteMenus = MENU_REGISTRY.filter(
    (entry) => favorites.includes(entry.id) && hasPermission(entry.permission),
  );
  const serverOnline = Boolean(health?.ok && health?.dbStatus === 'ok');

  const quickActions = [
    {
      permission: 'pos:operate',
      title: 'Abrir Caixa PDV',
      subtitle: 'Vendas, orçamento e locação',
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
    <div className="space-y-8">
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
      <section aria-label="Indicadores da loja" className="grid grid-cols-1 gap-5 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label="Servidor e Banco Local"
          value={serverOnline ? `v${health?.version ?? '0.1.0'}` : 'Offline'}
          hint={
            serverOnline
              ? `Esquema ${health?.schemaVersion} · SQLite ${health?.journalMode.toUpperCase()}`
              : 'Clique para verificar conexão'
          }
          icon={Server}
          tone={serverOnline ? 'emerald' : 'rose'}
          onClick={onRefreshHealth}
        />
        <StatCard
          label="Retiradas de Hoje"
          value="0"
          hint="Contratos agendados na Etapa 9"
          icon={CalendarClock}
          tone="violet"
          onClick={() => navigate('/agenda')}
        />
        <StatCard
          label="Devoluções do Dia"
          value="0"
          hint="Conferência física de peças na Etapa 9"
          icon={CalendarCheck}
          tone="rose"
          onClick={() => navigate('/locacoes')}
        />
        <StatCard
          label="Encomendas em Produção"
          value="0"
          hint="Pedidos no kanban a partir da Etapa 12"
          icon={FolderKanban}
          tone="amber"
          onClick={() => navigate('/encomendas')}
        />
      </section>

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
