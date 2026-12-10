import {useEffect, useMemo, useState} from 'react';
import {QueryClient, QueryClientProvider, useQuery} from '@tanstack/react-query';
import {
  CheckCircle2,
  Database,
  HardDrive,
  Laptop,
  Moon,
  RefreshCw,
  Server,
  ShieldCheck,
  Sun,
  XCircle,
} from 'lucide-react';
import {
  formatBRL,
  formatCpfOrCnpj,
  formatDateTimeBR,
  isValidCpfOrCnpj,
  parseBRLToCents,
  splitInstallmentsCents,
  sumCents,
  SYSTEM_CONSTANTS,
  type HealthResponse,
} from '@zinc/shared';
import './desktop-bridge.d.ts';

interface SystemStatusPayload {
  ok: boolean;
  appName: string;
  companyName: string;
  version: string;
  schemaVersion: string;
  hasCompany: boolean;
  dataDir: string;
  journalMode: string;
  port: number;
  platform: string;
  nodeVersion: string;
  timestamp: string;
}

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

function DashboardFoundation() {
  const [dark, setDark] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return localStorage.getItem('zinc-theme') === 'dark';
  });

  const [activeTab, setActiveTab] = useState<'overview' | 'connection' | 'shared'>('overview');

  // Estado para teste do @zinc/shared na tela
  const [amountInput, setAmountInput] = useState('250,00');
  const [installmentCount, setInstallmentCount] = useState(3);
  const [docInput, setDocInput] = useState('11.222.333/0001-81');

  // Estado de modo Desktop (Electron) ou teste remoto
  const [desktopMode, setDesktopMode] = useState<'server' | 'client' | null>(null);
  const [remoteAddress, setRemoteAddress] = useState('127.0.0.1:4320');
  const [connectionTestResult, setConnectionTestResult] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);
  const [testingRemote, setTestingRemote] = useState(false);

  const isElectron = typeof window !== 'undefined' && Boolean(window.zincDesktop?.isElectron);

  useEffect(() => {
    const root = document.documentElement;
    if (dark) {
      root.classList.add('dark');
      localStorage.setItem('zinc-theme', 'dark');
    } else {
      root.classList.remove('dark');
      localStorage.setItem('zinc-theme', 'light');
    }
  }, [dark]);

  useEffect(() => {
    if (window.zincDesktop?.isElectron) {
      window.zincDesktop
        .getConfig()
        .then((cfg) => {
          setDesktopMode(cfg.mode);
          if (cfg.serverAddress) setRemoteAddress(cfg.serverAddress);
        })
        .catch(() => undefined);
    }
  }, []);

  const healthQuery = useQuery({
    queryKey: ['server-health'],
    queryFn: fetchHealth,
  });

  const systemQuery = useQuery({
    queryKey: ['system-status'],
    queryFn: fetchSystemStatus,
  });

  const rateioPreview = useMemo(() => {
    try {
      const totalCents = parseBRLToCents(amountInput);
      const safeCount = Math.max(1, Math.min(24, Math.floor(installmentCount || 1)));
      const parts = splitInstallmentsCents(totalCents, safeCount);
      return {
        valid: true as const,
        totalCents,
        parts,
        sum: sumCents(parts),
      };
    } catch {
      return {valid: false as const};
    }
  }, [amountInput, installmentCount]);

  const docCheck = useMemo(() => {
    const trimmed = docInput.trim();
    if (!trimmed) return {valid: false, formatted: ''};
    return {
      valid: isValidCpfOrCnpj(trimmed),
      formatted: formatCpfOrCnpj(trimmed),
    };
  }, [docInput]);

  const handleRefreshAll = () => {
    void healthQuery.refetch();
    void systemQuery.refetch();
  };

  const handleTestRemoteServer = async () => {
    setTestingRemote(true);
    setConnectionTestResult(null);
    try {
      if (window.zincDesktop?.isElectron) {
        const res = await window.zincDesktop.testClientConnection(remoteAddress);
        setConnectionTestResult({ok: res.ok, message: res.message});
      } else {
        const clean = remoteAddress.trim().replace(/^https?:\/\//, '').replace(/\/+$/, '');
        const url = `http://${clean}/health`;
        const resp = await fetch(url, {cache: 'no-store'});
        if (!resp.ok) {
          setConnectionTestResult({
            ok: false,
            message: `Servidor em ${clean} respondeu com erro HTTP ${resp.status}.`,
          });
        } else {
          const data = (await resp.json()) as HealthResponse;
          setConnectionTestResult({
            ok: true,
            message: `Conectado a ${data.companyName} (v${data.version}, esquema ${data.schemaVersion}).`,
          });
        }
      }
    } catch (err) {
      setConnectionTestResult({
        ok: false,
        message:
          err instanceof Error
            ? `Não foi possível alcançar ${remoteAddress}: ${err.message}`
            : 'Falha ao testar conexão com o servidor.',
      });
    } finally {
      setTestingRemote(false);
    }
  };

  const handleSwitchMode = async () => {
    if (!window.zincDesktop?.isElectron) return;
    await window.zincDesktop.resetMode();
  };

  const health = healthQuery.data?.health;
  const latencyMs = healthQuery.data?.latencyMs;
  const sys = systemQuery.data;
  const serverOnline = Boolean(health?.ok && health?.dbStatus === 'ok');

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 transition-colors duration-200 dark:bg-[#090d16] dark:text-slate-100">
      {/* Barra superior (contrato de 3 zonas) */}
      <header className="sticky top-0 z-20 border-b border-slate-200 bg-white/95 backdrop-blur dark:border-slate-800 dark:bg-slate-950/95">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-8 px-6 py-3.5">
          {/* Zona 1: Marca */}
          <div className="flex items-center gap-3 whitespace-nowrap shrink-0">
            <div
              className="flex h-9 w-9 items-center justify-center rounded-xl text-base font-bold text-white shadow-sm"
              style={{
                background: 'linear-gradient(135deg, #7C3AED 0%, #EC4899 100%)',
              }}
              aria-hidden="true"
            >
              Z
            </div>
            <span className="text-base font-bold tracking-tight text-slate-900 dark:text-white">
              {SYSTEM_CONSTANTS.COMPANY_DISPLAY_NAME}
            </span>
          </div>

          {/* Zona 2: Navegação limpa em linha única */}
          <nav
            aria-label="Navegação da etapa inicial"
            className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600 dark:text-slate-300"
          >
            <button
              type="button"
              onClick={() => setActiveTab('overview')}
              className={`whitespace-nowrap shrink-0 pb-0.5 transition-colors cursor-pointer ${
                activeTab === 'overview'
                  ? 'border-b-2 border-violet-600 text-violet-700 dark:border-violet-400 dark:text-violet-300'
                  : 'hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              Visão Geral
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('connection')}
              className={`whitespace-nowrap shrink-0 pb-0.5 transition-colors cursor-pointer ${
                activeTab === 'connection'
                  ? 'border-b-2 border-violet-600 text-violet-700 dark:border-violet-400 dark:text-violet-300'
                  : 'hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              Modo e Rede
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('shared')}
              className={`whitespace-nowrap shrink-0 pb-0.5 transition-colors cursor-pointer ${
                activeTab === 'shared'
                  ? 'border-b-2 border-violet-600 text-violet-700 dark:border-violet-400 dark:text-violet-300'
                  : 'hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              Testador Base
            </button>
          </nav>

          {/* Zona 3: Ação principal + alternância claro/escuro */}
          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => setDark((prev) => !prev)}
              aria-label={dark ? 'Mudar para tema claro' : 'Mudar para tema escuro'}
              className="flex h-10 w-10 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-700 transition-colors hover:bg-slate-100 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800 cursor-pointer"
            >
              {dark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>
            <button
              type="button"
              onClick={handleRefreshAll}
              disabled={healthQuery.isFetching}
              className="inline-flex items-center gap-2 rounded-xl bg-violet-600 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-violet-700 disabled:opacity-60 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RefreshCw className={`h-4 w-4 ${healthQuery.isFetching ? 'animate-spin' : ''}`} />
              Verificar servidor
            </button>
          </div>
        </div>
      </header>

      {/* Conteúdo principal */}
      <main className="mx-auto max-w-6xl space-y-8 px-6 py-10">
        {/* Bloco principal de estado operacional */}
        <section className="rounded-2xl border border-slate-200 bg-white p-8 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex flex-col gap-6 lg:flex-row lg:items-start lg:justify-between">
            <div className="max-w-2xl space-y-3">
              <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-slate-500 dark:text-slate-400">
                <span>Sistema exclusivo da Loja</span>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums">
                  Versão {health?.version ?? SYSTEM_CONSTANTS.APP_VERSION}
                </span>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums">
                  Esquema {health?.schemaVersion ?? '0001_init'}
                </span>
              </div>

              <h1 className="text-3xl font-bold tracking-tight text-slate-900 text-balance dark:text-white">
                Sistema funcionando — ZiNC Decorações &amp; Festas
              </h1>

              <p className="text-base leading-relaxed text-slate-600 dark:text-slate-300">
                Fundação independente preparada para Caixa PDV, vendas no balcão, locação de acervo
                e kits de decoração e encomendas sob medida. Todos os dados desta instalação
                pertencem exclusivamente à sua loja.
              </p>
            </div>

            {/* Estado ao vivo do servidor */}
            <div className="min-w-[260px] rounded-xl border border-slate-200 bg-slate-50 p-5 dark:border-slate-800 dark:bg-slate-950/60">
              <div className="flex items-center justify-between gap-4">
                <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                  Status do Servidor
                </span>
                {healthQuery.isLoading ? (
                  <span className="text-xs font-semibold text-slate-500">Verificando...</span>
                ) : serverOnline ? (
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                    <CheckCircle2 className="h-4 w-4" />
                    Conectado
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-rose-700 dark:text-rose-400">
                    <XCircle className="h-4 w-4" />
                    Indisponível
                  </span>
                )}
              </div>

              <dl className="mt-4 space-y-2 text-sm">
                <div className="flex items-center justify-between gap-4">
                  <dt className="text-slate-500 dark:text-slate-400">Banco SQLite</dt>
                  <dd className="font-mono font-medium tabular-nums">
                    {health?.dbStatus === 'ok' ? `OK (${health.journalMode.toUpperCase()})` : 'Aguardando'}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-4">
                  <dt className="text-slate-500 dark:text-slate-400">Porta</dt>
                  <dd className="font-mono font-medium tabular-nums">
                    {health?.port ?? SYSTEM_CONSTANTS.DEFAULT_PORT}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-4">
                  <dt className="text-slate-500 dark:text-slate-400">Latência local</dt>
                  <dd className="font-mono font-medium tabular-nums">
                    {latencyMs !== undefined ? `${latencyMs} ms` : '—'}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-4">
                  <dt className="text-slate-500 dark:text-slate-400">Cadastro da Loja</dt>
                  <dd className="font-medium">
                    {health?.hasCompany ? 'Configurado' : 'Aguardando Etapa 3'}
                  </dd>
                </div>
              </dl>
            </div>
          </div>

          {healthQuery.isError && (
            <div
              role="alert"
              className="mt-6 rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-200"
            >
              Não foi possível falar com o servidor Fastify na rota <code>/health</code>. Verifique
              se o servidor está rodando na porta {SYSTEM_CONSTANTS.DEFAULT_PORT} e clique em
              &ldquo;Verificar servidor&rdquo;.
            </div>
          )}

          {serverOnline && !health?.hasCompany && (
            <div className="mt-6 rounded-xl border border-violet-200 bg-violet-50/70 p-4 text-sm text-violet-900 dark:border-violet-900/50 dark:bg-violet-950/30 dark:text-violet-200">
              <strong className="font-semibold">Primeira execução detectada:</strong> este banco
              ainda não possui o cadastro completo da empresa nem a conta do Dono. Na{' '}
              <strong>Etapa 3</strong>, o Assistente de primeira configuração será exibido
              automaticamente aqui.
            </div>
          )}
        </section>

        {/* Tabs móveis para alternar seções */}
        <div className="flex items-center gap-1 rounded-xl border border-slate-200 bg-white p-1 md:hidden dark:border-slate-800 dark:bg-slate-900">
          <button
            type="button"
            onClick={() => setActiveTab('overview')}
            className={`flex-1 rounded-lg px-3 py-2 text-xs font-semibold ${
              activeTab === 'overview'
                ? 'bg-violet-600 text-white'
                : 'text-slate-600 dark:text-slate-300'
            }`}
          >
            Visão Geral
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('connection')}
            className={`flex-1 rounded-lg px-3 py-2 text-xs font-semibold ${
              activeTab === 'connection'
                ? 'bg-violet-600 text-white'
                : 'text-slate-600 dark:text-slate-300'
            }`}
          >
            Modo e Rede
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('shared')}
            className={`flex-1 rounded-lg px-3 py-2 text-xs font-semibold ${
              activeTab === 'shared'
                ? 'bg-violet-600 text-white'
                : 'text-slate-600 dark:text-slate-300'
            }`}
          >
            Testador Base
          </button>
        </div>

        {/* Seção 1: Cartões de arquitetura da Etapa 1 */}
        {activeTab === 'overview' && (
          <section className="grid grid-cols-1 gap-6 md:grid-cols-3">
            <article className="rounded-2xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-violet-100 text-violet-700 dark:bg-violet-950 dark:text-violet-300">
                  <Server className="h-5 w-5" />
                </div>
                <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                  Servidor Fastify Isolado
                </h2>
              </div>
              <p className="mt-3 text-sm leading-relaxed text-slate-600 dark:text-slate-300">
                Somente o servidor acessa o banco de dados. A porta padrão é{' '}
                <span className="font-mono tabular-nums">4320</span>, ajustável pela variável{' '}
                <span className="font-mono">ZINC_PORT</span>.
              </p>
              <div className="mt-4 border-t border-slate-100 pt-3 text-xs text-slate-500 dark:border-slate-800 dark:text-slate-400">
                Horário do servidor (SP):{' '}
                <span className="font-mono tabular-nums">
                  {health?.timestamp ? formatDateTimeBR(health.timestamp) : '—'}
                </span>
              </div>
            </article>

            <article className="rounded-2xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-pink-100 text-pink-700 dark:bg-pink-950 dark:text-pink-300">
                  <Database className="h-5 w-5" />
                </div>
                <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                  SQLite WAL + Pasta Segura
                </h2>
              </div>
              <p className="mt-3 text-sm leading-relaxed text-slate-600 dark:text-slate-300">
                Banco, anexos, logs e backups ficam isolados na pasta de dados do computador, sem
                mistura com outros aplicativos.
              </p>
              <div className="mt-4 border-t border-slate-100 pt-3 text-xs text-slate-500 dark:border-slate-800 dark:text-slate-400">
                <span className="block truncate font-mono" title={sys?.dataDir ?? ''}>
                  {sys?.dataDir ?? 'Carregando caminho...'}
                </span>
              </div>
            </article>

            <article className="rounded-2xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-violet-100 text-violet-700 dark:bg-violet-950 dark:text-violet-300">
                  <HardDrive className="h-5 w-5" />
                </div>
                <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                  Instaladores .exe e .deb
                </h2>
              </div>
              <p className="mt-3 text-sm leading-relaxed text-slate-600 dark:text-slate-300">
                Fluxos automáticos do GitHub Actions configurados para gerar os instaladores de
                Windows e Pop!_OS / Linux ao enviar o código para o GitHub.
              </p>
              <div className="mt-4 border-t border-slate-100 pt-3 text-xs text-slate-500 dark:border-slate-800 dark:text-slate-400">
                ID do aplicativo: <span className="font-mono">{SYSTEM_CONSTANTS.APP_ID}</span>
              </div>
            </article>
          </section>
        )}

        {/* Seção 2: Modo Servidor / Cliente e teste de conexão */}
        {activeTab === 'connection' && (
          <section className="rounded-2xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
            <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h2 className="text-lg font-semibold text-slate-900 dark:text-white">
                  Modo de Execução e Rede Local
                </h2>
                <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
                  {isElectron
                    ? `Este computador está operando no modo ${
                        desktopMode === 'client' ? 'CLIENTE' : 'SERVIDOR'
                      }. Você pode alternar o modo a qualquer momento.`
                    : 'Você está visualizando no navegador. No aplicativo instalado (.exe ou .deb), a tela inicial permite escolher entre SERVIDOR e CLIENTE.'}
                </p>
              </div>
              {isElectron && (
                <button
                  type="button"
                  onClick={handleSwitchMode}
                  className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Laptop className="h-4 w-4" />
                  Trocar modo Servidor / Cliente
                </button>
              )}
            </div>

            <div className="mt-6 grid grid-cols-1 gap-6 md:grid-cols-2">
              <div className="rounded-xl border border-slate-200 p-5 dark:border-slate-800">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                  Testar conexão com um computador Servidor
                </h3>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  Informe o IP e a porta do computador principal da loja (exemplo: 192.168.1.50:4320).
                </p>
                <div className="mt-4 flex flex-col gap-3 sm:flex-row">
                  <input
                    type="text"
                    value={remoteAddress}
                    onChange={(e) => setRemoteAddress(e.target.value)}
                    placeholder="192.168.1.50:4320"
                    className="flex-1 rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 font-mono text-sm text-slate-900 focus:border-violet-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                  />
                  <button
                    type="button"
                    onClick={handleTestRemoteServer}
                    disabled={testingRemote}
                    className="rounded-xl bg-violet-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-violet-700 disabled:opacity-60 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    {testingRemote ? 'Testando...' : 'Testar conexão'}
                  </button>
                </div>
                {connectionTestResult && (
                  <p
                    className={`mt-3 text-xs font-medium ${
                      connectionTestResult.ok
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : 'text-rose-700 dark:text-rose-400'
                    }`}
                  >
                    {connectionTestResult.message}
                  </p>
                )}
              </div>

              <div className="rounded-xl border border-slate-200 p-5 dark:border-slate-800">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                  Regras de Rede e Firewall
                </h3>
                <ul className="mt-2 space-y-2 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                  <li>
                    • No <strong>Windows</strong>, o instalador solicita permissão para liberar a
                    porta TCP <span className="font-mono">4320</span> no Firewall do Windows.
                  </li>
                  <li>
                    • No <strong>Pop!_OS / Ubuntu</strong>, caso use firewall ativo, libere com:{' '}
                    <code className="rounded bg-slate-100 px-1.5 py-0.5 font-mono dark:bg-slate-800">
                      sudo ufw allow 4320/tcp
                    </code>
                  </li>
                  <li>
                    • Todos os computadores clientes da loja devem usar a mesma versão do servidor.
                  </li>
                </ul>
              </div>
            </div>
          </section>
        )}

        {/* Seção 3: Testador interativo do núcleo compartilhado (@zinc/shared) */}
        {activeTab === 'shared' && (
          <section className="rounded-2xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-violet-100 text-violet-700 dark:bg-violet-950 dark:text-violet-300">
                <ShieldCheck className="h-5 w-5" />
              </div>
              <div>
                <h2 className="text-lg font-semibold text-slate-900 dark:text-white">
                  Verificação do Núcleo Financeiro e Documentos
                </h2>
                <p className="text-sm text-slate-600 dark:text-slate-300">
                  Teste ao vivo das funções de centavos exatos e validação de CPF/CNPJ usadas por
                  todo o sistema.
                </p>
              </div>
            </div>

            <div className="mt-6 grid grid-cols-1 gap-6 md:grid-cols-2">
              {/* Rateio de centavos */}
              <div className="rounded-xl border border-slate-200 p-5 dark:border-slate-800">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                  Rateio exato em centavos (BRL)
                </h3>
                <div className="mt-4 grid grid-cols-2 gap-3">
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">
                    Valor total (R$)
                    <input
                      type="text"
                      value={amountInput}
                      onChange={(e) => setAmountInput(e.target.value)}
                      className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 font-mono text-sm text-slate-900 focus:border-violet-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                    />
                  </label>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">
                    Parcelas
                    <input
                      type="number"
                      min={1}
                      max={24}
                      value={installmentCount}
                      onChange={(e) => setInstallmentCount(Number(e.target.value))}
                      className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 font-mono text-sm tabular-nums text-slate-900 focus:border-violet-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                    />
                  </label>
                </div>

                {rateioPreview.valid ? (
                  <div className="mt-4 space-y-2 text-xs">
                    <div className="flex justify-between text-slate-600 dark:text-slate-300">
                      <span>Em centavos inteiros:</span>
                      <span className="font-mono font-semibold tabular-nums">
                        {rateioPreview.totalCents} centavos
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-2 pt-1 font-mono tabular-nums">
                      {rateioPreview.parts.map((cents, idx) => (
                        <span
                          key={idx}
                          className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                        >
                          {idx + 1}x: {formatBRL(cents)}
                        </span>
                      ))}
                    </div>
                    <p className="pt-1 font-medium text-emerald-700 dark:text-emerald-400">
                      Soma exata conferida: {formatBRL(rateioPreview.sum)}
                    </p>
                  </div>
                ) : (
                  <p className="mt-4 text-xs text-rose-600 dark:text-rose-400">
                    Digite um valor monetário válido (ex.: 250,00).
                  </p>
                )}
              </div>

              {/* Validador CPF / CNPJ */}
              <div className="rounded-xl border border-slate-200 p-5 dark:border-slate-800">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                  Validador de CPF e CNPJ
                </h3>
                <label className="mt-4 block text-xs font-medium text-slate-600 dark:text-slate-300">
                  Documento (CPF ou CNPJ)
                  <input
                    type="text"
                    value={docInput}
                    onChange={(e) => setDocInput(e.target.value)}
                    placeholder="Digite um CPF ou CNPJ"
                    className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 font-mono text-sm text-slate-900 focus:border-violet-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                  />
                </label>

                <div className="mt-4 space-y-1.5 text-xs">
                  <div className="flex items-center gap-2">
                    <span className="text-slate-500 dark:text-slate-400">Resultado:</span>
                    {docCheck.valid ? (
                      <span className="font-semibold text-emerald-700 dark:text-emerald-400">
                        Documento válido
                      </span>
                    ) : (
                      <span className="font-semibold text-rose-700 dark:text-rose-400">
                        Documento inválido ou incompleto
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-slate-500 dark:text-slate-400">Formatado:</span>
                    <span className="font-mono text-slate-800 dark:text-slate-200">
                      {docCheck.formatted || '—'}
                    </span>
                  </div>
                </div>
              </div>
            </div>
          </section>
        )}
      </main>
    </div>
  );
}

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <DashboardFoundation />
    </QueryClientProvider>
  );
}
