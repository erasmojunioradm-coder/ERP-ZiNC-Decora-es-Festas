import {QueryClient, QueryClientProvider, useQuery} from '@tanstack/react-query';
import {HashRouter, Navigate, Route, Routes} from 'react-router-dom';
import {SYSTEM_CONSTANTS, type HealthResponse} from '@zinc/shared';
import './desktop-bridge.d.ts';
import {AppShell} from './components/layout/AppShell.js';
import {ToastProvider} from './components/ui/index.js';
import {MENU_GROUPS, MENU_REGISTRY} from './config/menu-registry.js';
import {AuthProvider, useAuth} from './context/AuthContext.js';
import {PreferencesProvider} from './context/PreferencesContext.js';
import {ThemeProvider} from './context/ThemeContext.js';
import {FirstSetupWizardPage} from './pages/FirstSetupWizardPage.js';
import {LoginPage, MandatoryPasswordChangePage} from './pages/LoginPage.js';
import {MyProfilePage} from './pages/MyProfilePage.js';
import {SectionHubPage} from './pages/SectionHubPage.js';
import type {SystemStatusPayload} from './pages/SystemConfigPage.js';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      refetchOnWindowFocus: false,
    },
  },
});

async function fetchHealth(): Promise<{health: HealthResponse; latencyMs: number}> {
  const started = performance.now();
  const response = await fetch('/health', {cache: 'no-store'});
  const latencyMs = Math.round(performance.now() - started);
  if (!response.ok) {
    throw new Error(`Servidor respondeu com HTTP ${response.status}`);
  }
  const health = (await response.json()) as HealthResponse;
  return {health, latencyMs};
}

async function fetchSystemStatus(): Promise<SystemStatusPayload> {
  const response = await fetch('/api/v1/system/status', {cache: 'no-store'});
  if (!response.ok) {
    throw new Error(`Falha ao consultar status do sistema (HTTP ${response.status})`);
  }
  return (await response.json()) as SystemStatusPayload;
}

function AppRoutes() {
  const {isLoading, needsSetup, user} = useAuth();

  const healthQuery = useQuery({
    queryKey: ['server-health'],
    queryFn: fetchHealth,
  });

  const systemQuery = useQuery({
    queryKey: ['system-status'],
    queryFn: fetchSystemStatus,
    enabled: Boolean(user),
  });

  const health = healthQuery.data?.health;
  const latencyMs = healthQuery.data?.latencyMs;
  const serverOnline = Boolean(health?.ok && health?.dbStatus === 'ok');

  const refreshAll = () => {
    void healthQuery.refetch();
    void systemQuery.refetch();
  };

  if (isLoading) {
    return (
      <div className="flex min-h-screen w-full items-center justify-center bg-[var(--zinc-canvas)] p-6 text-[var(--zinc-text)]">
        <div className="flex flex-col items-center gap-3 text-center">
          <div
            className="flex h-12 w-12 items-center justify-center rounded-2xl text-lg font-bold text-white shadow-md"
            style={{background: 'linear-gradient(135deg, #7C3AED 0%, #EC4899 100%)'}}
          >
            Z
          </div>
          <p className="text-sm font-semibold text-slate-700 dark:text-slate-200">
            Carregando {SYSTEM_CONSTANTS.COMPANY_DISPLAY_NAME}...
          </p>
        </div>
      </div>
    );
  }

  if (needsSetup) {
    return <FirstSetupWizardPage />;
  }

  if (!user) {
    return <LoginPage />;
  }

  if (user.mustChangePassword) {
    return <MandatoryPasswordChangePage />;
  }

  const entryRoutes = new Set(MENU_REGISTRY.map((entry) => entry.route));

  return (
    <AppShell serverOnline={serverOnline}>
      <Routes>
        <Route path="/perfil" element={<MyProfilePage />} />

        {/* Rotas específicas de cada aba interna dentro das 8 seções */}
        {MENU_REGISTRY.map((entry) => (
          <Route
            key={entry.id}
            path={entry.route}
            element={
              <SectionHubPage
                groupId={entry.group}
                activeEntryId={entry.id}
                health={health}
                latencyMs={latencyMs}
                isHealthError={healthQuery.isError}
                systemStatus={systemQuery.data}
                isFetching={healthQuery.isFetching || systemQuery.isFetching}
                onRefresh={refreshAll}
              />
            }
          />
        ))}

        {/* Rotas principais dos 8 itens do menu lateral (quando diferentes da primeira aba) */}
        {MENU_GROUPS.filter((group) => !entryRoutes.has(group.route)).map((group) => (
          <Route
            key={`group-${group.id}`}
            path={group.route}
            element={
              <SectionHubPage
                groupId={group.id}
                health={health}
                latencyMs={latencyMs}
                isHealthError={healthQuery.isError}
                systemStatus={systemQuery.data}
                isFetching={healthQuery.isFetching || systemQuery.isFetching}
                onRefresh={refreshAll}
              />
            }
          />
        ))}

        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </AppShell>
  );
}

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <ThemeProvider>
        <PreferencesProvider>
          <ToastProvider>
            <AuthProvider>
              <HashRouter>
                <AppRoutes />
              </HashRouter>
            </AuthProvider>
          </ToastProvider>
        </PreferencesProvider>
      </ThemeProvider>
    </QueryClientProvider>
  );
}
