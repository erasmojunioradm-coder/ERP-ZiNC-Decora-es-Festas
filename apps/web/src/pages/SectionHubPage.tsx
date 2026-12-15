import {useMemo} from 'react';
import {Navigate, useNavigate} from 'react-router-dom';
import type {HealthResponse} from '@zinc/shared';
import {ErrorBoundary} from '../components/diagnostics/ErrorBoundary.js';
import {
  filterMenuForPermissions,
  getGroupById,
  type MenuEntry,
  type MenuGroupId,
} from '../config/menu-registry.js';
import {useAuth} from '../context/AuthContext.js';
import {recordUserAction} from '../diagnostics/diagnostics-store.js';
import {CompanyProfilePage} from './CompanyProfilePage.js';
import {CustomersPage} from './CustomersPage.js';
import {DesignSystemPage} from './DesignSystemPage.js';
import {HomePage} from './HomePage.js';
import {ModuleLandingPage} from './ModuleLandingPage.js';
import {OndeFicaPage} from './OndeFicaPage.js';
import {PainelIndicadoresPage} from './PainelIndicadoresPage.js';
import {CaixaPdvPage} from './pos/CaixaPdvPage.js';
import {StaffAndSellersPage} from './StaffAndSellersPage.js';
import {SuppliersPage} from './SuppliersPage.js';
import {SystemConfigPage, type SystemStatusPayload} from './SystemConfigPage.js';
import {UsersAndRolesPage} from './UsersAndRolesPage.js';
import {KitsCatalogPage} from './catalog/KitsCatalogPage.js';
import {ProductsCatalogPage} from './catalog/ProductsCatalogPage.js';
import {RentalCatalogPage} from './catalog/RentalCatalogPage.js';
import {ServicesCatalogPage} from './catalog/ServicesCatalogPage.js';
import {VisualCatalogPage} from './catalog/VisualCatalogPage.js';
import {ContasFluxoPage} from './finance/ContasFluxoPage.js';
import {ContasReceberPagarPage} from './finance/ContasReceberPagarPage.js';
import {PixMaquininhasPage} from './finance/PixMaquininhasPage.js';
import {EstoqueComprasPage} from './inventory/EstoqueComprasPage.js';
import {PatrimonioPage} from './inventory/PatrimonioPage.js';
import {AgendaPage} from './rentals/AgendaPage.js';
import {CentralComercialPage} from './rentals/CentralComercialPage.js';
import {LocacoesPage} from './rentals/LocacoesPage.js';
import {OrcamentosPage} from './rentals/OrcamentosPage.js';
import {ContratosPage} from './contracts/ContratosPage.js';
import {EncomendasPage} from './orders/EncomendasPage.js';

export interface SectionHubProps {
  groupId: MenuGroupId;
  activeEntryId?: string;
  health?: HealthResponse;
  latencyMs?: number;
  isHealthError: boolean;
  systemStatus?: SystemStatusPayload;
  isFetching: boolean;
  onRefresh: () => void;
}

export function SectionHubPage({
  groupId,
  activeEntryId,
  health,
  latencyMs,
  isHealthError,
  systemStatus,
  isFetching,
  onRefresh,
}: SectionHubProps) {
  const navigate = useNavigate();
  const {user} = useAuth();

  const group = getGroupById(groupId);
  const GroupIcon = group.icon;

  const allAllowed = useMemo(
    () => filterMenuForPermissions(user?.permissions ?? [], user?.isOwner ?? false),
    [user?.permissions, user?.isOwner],
  );

  const allowedTabs = useMemo(
    () => allAllowed.filter((entry) => entry.group === groupId),
    [allAllowed, groupId],
  );

  if (allowedTabs.length === 0) {
    const fallbackRoute = allAllowed[0]?.route;
    if (fallbackRoute && fallbackRoute !== group.route) {
      return <Navigate to={fallbackRoute} replace />;
    }
    return (
      <div className="rounded-2xl border border-slate-200 bg-white p-6 text-sm text-slate-600 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300">
        Seu perfil não possui acesso a esta seção no momento. Consulte o Dono ou Administrador da
        loja.
      </div>
    );
  }

  const activeTab: MenuEntry =
    (activeEntryId ? allowedTabs.find((tab) => tab.id === activeEntryId) : undefined) ??
    allowedTabs[0]!;

  const renderTabContent = (entry: MenuEntry) => {
    switch (entry.id) {
      case 'home':
        return (
          <HomePage
            health={health}
            latencyMs={latencyMs}
            isHealthError={isHealthError}
            onRefreshHealth={onRefresh}
          />
        );
      case 'onde-fica':
        return <OndeFicaPage />;
      case 'pdv-caixa':
        return <CaixaPdvPage />;
      case 'pdv-orcamentos':
        return <CentralComercialPage />;
      case 'orcamentos':
        return <OrcamentosPage />;
      case 'locacoes':
        return <LocacoesPage />;
      case 'contratos':
        return <ContratosPage />;
      case 'encomendas':
        return <EncomendasPage />;
      case 'agenda-loja':
        return <AgendaPage />;
      case 'clientes':
        return <CustomersPage />;
      case 'fornecedores':
        return <SuppliersPage />;
      case 'equipe-comissoes':
        return <StaffAndSellersPage />;
      case 'produtos-venda':
        return <ProductsCatalogPage />;
      case 'acervo-locacao':
        return <RentalCatalogPage />;
      case 'kits-pegue-monte':
        return <KitsCatalogPage />;
      case 'servicos-decoracao':
        return <ServicesCatalogPage />;
      case 'catalogo-visual':
        return <VisualCatalogPage />;
      case 'financeiro-fluxo':
        return <ContasFluxoPage />;
      case 'contas-receber-pagar':
        return <ContasReceberPagarPage />;
      case 'maquininhas-pix':
        return <PixMaquininhasPage />;
      case 'estoque-compras':
        return <EstoqueComprasPage />;
      case 'patrimonio-loja':
        return <PatrimonioPage />;
      case 'painel-dono':
        return <PainelIndicadoresPage />;
      case 'dados-empresa':
        return <CompanyProfilePage />;
      case 'equipe-permissoes':
        return <UsersAndRolesPage />;
      case 'sistema-diagnostico':
        return (
          <SystemConfigPage
            health={health}
            latencyMs={latencyMs}
            systemStatus={systemStatus}
            isFetching={isFetching}
            onRefresh={onRefresh}
          />
        );
      case 'design-system':
        return <DesignSystemPage />;
      default:
        return <ModuleLandingPage entry={entry} />;
    }
  };

  return (
    <div className="w-full min-w-0 space-y-4">
      {/* Barra fixa de seção e abas internas */}
      <div className="sticky top-0 z-20 flex flex-col gap-2 rounded-2xl border border-slate-200 bg-white/95 p-2.5 shadow-2xs backdrop-blur sm:px-3.5 sm:py-2.5 dark:border-slate-800 dark:bg-slate-900/95">
        <div className="flex flex-wrap items-center justify-between gap-2 px-1">
          <div className="flex min-w-0 items-center gap-2 text-xs font-semibold text-slate-600 dark:text-slate-300">
            <GroupIcon className="h-4 w-4 shrink-0 text-violet-600 dark:text-violet-400" />
            <span className="truncate text-slate-900 dark:text-white">{group.label}</span>
            <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
              ·
            </span>
            <span className="hidden sm:inline truncate font-normal text-slate-500 dark:text-slate-400">
              {group.description}
            </span>
          </div>
          <span className="font-mono text-[11px] font-medium text-slate-400 dark:text-slate-500">
            {allowedTabs.length} {allowedTabs.length === 1 ? 'aba' : 'abas'}
          </span>
        </div>

        <div
          role="tablist"
          aria-label={`Abas de ${group.label}`}
          className="flex flex-wrap items-center gap-1 rounded-xl border border-slate-200 bg-slate-100/80 p-1 dark:border-slate-800 dark:bg-slate-950"
        >
          {allowedTabs.map((tab) => {
            const TabIcon = tab.icon;
            const isSelected = tab.id === activeTab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={isSelected}
                onClick={() => {
                  recordUserAction(`Abriu aba ${tab.label}`);
                  navigate(tab.route);
                }}
                className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  isSelected
                    ? 'bg-white text-violet-700 shadow-sm dark:bg-slate-900 dark:text-violet-300'
                    : 'text-slate-600 hover:bg-white/60 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-900/50 dark:hover:text-white'
                }`}
              >
                <TabIcon className="h-3.5 w-3.5 shrink-0" />
                <span>{tab.tabLabel}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Conteúdo da aba ativa isolado com ErrorBoundary por rota */}
      <div role="tabpanel" aria-label={activeTab.label} className="w-full min-w-0 min-h-0">
        <ErrorBoundary scope="route" resetKey={activeTab.route} onGoHome={() => navigate('/')}>
          {renderTabContent(activeTab)}
        </ErrorBoundary>
      </div>
    </div>
  );
}
