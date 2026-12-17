import {useQuery} from '@tanstack/react-query';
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
import {
  Activity,
  Bug,
  CheckCircle2,
  ClipboardCopy,
  Database,
  Download,
  HardDrive,
  Laptop,
  RefreshCw,
  RotateCcw,
  Search,
  Server,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import {useEffect, useMemo, useState} from 'react';
import {CopyErrorForAiButton} from '../components/diagnostics/CopyErrorForAiButton.js';
import {
  PageHeader,
  SectionCard,
  StatCard,
  StatusBadge,
  useToast,
} from '../components/ui/index.js';
import {useAuth} from '../context/AuthContext.js';
import {
  copyTextToClipboard,
  getDiagnosticsSnapshot,
  recordUserAction,
} from '../diagnostics/diagnostics-store.js';
import {apiFetch, ApiClientError, getMemorySessionToken} from '../lib/api.js';

export interface SystemStatusPayload {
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

interface DiagnosticErrorRow {
  id: string;
  requestId: string;
  source: string;
  severity: string;
  code: string;
  httpStatus: number | null;
  method: string | null;
  path: string | null;
  route: string | null;
  screen: string | null;
  userAction: string | null;
  message: string;
  stack: string | null;
  contextJson: string | null;
  actorName: string | null;
  resolved: boolean;
  resolvedAt: string | null;
  resolvedByName: string | null;
  createdAt: string;
}

interface DiagnosticListResponse {
  errors: DiagnosticErrorRow[];
  counts: {open: number; resolved: number; total: number};
}

interface DiagnosticOverviewResponse {
  appVersion: string;
  schemaVersion: string;
  companyName: string;
  os: string;
  nodeVersion: string;
  journalMode: string;
  port: number;
  dataDir: string;
  openErrorsCount: number;
  recentLogsCount: number;
  generalReportMarkdown: string;
}

function CrashSimulator({shouldCrash}: {shouldCrash: boolean}) {
  if (shouldCrash) {
    throw new Error(
      'Erro simulado de diagnóstico (ETAPA 4) — teste seguro da tela amigável e Copiar erro para a IA.',
    );
  }
  return null;
}

export function SystemConfigPage({
  health,
  latencyMs,
  systemStatus,
  isFetching,
  onRefresh,
}: {
  health?: HealthResponse;
  latencyMs?: number;
  systemStatus?: SystemStatusPayload;
  isFetching: boolean;
  onRefresh: () => void;
}) {
  const {hasPermission} = useAuth();
  const {showToast} = useToast();
  const canViewDiagnostics = hasPermission('diagnostics:view');

  const [activeTab, setActiveTab] = useState<'diagnostics' | 'system'>('diagnostics');

  // Filtros de Diagnóstico
  const [sourceFilter, setSourceFilter] = useState<'all' | 'server' | 'web' | 'desktop'>('all');
  const [resolvedFilter, setResolvedFilter] = useState<'all' | 'false' | 'true'>('all');
  const [searchFilter, setSearchFilter] = useState('');
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [copyingOverview, setCopyingOverview] = useState(false);
  const [exportingLogs, setExportingLogs] = useState(false);
  const [triggerCrash, setTriggerCrash] = useState(false);

  // Estado da aba Servidor, Rede e Núcleo (Etapa 1)
  const [amountInput, setAmountInput] = useState('250,00');
  const [installmentCount, setInstallmentCount] = useState(3);
  const [docInput, setDocInput] = useState('11.222.333/0001-81');
  const [desktopMode, setDesktopMode] = useState<'server' | 'client' | null>(null);
  const [remoteAddress, setRemoteAddress] = useState('127.0.0.1:4320');
  const [connectionResult, setConnectionResult] = useState<{ok: boolean; message: string} | null>(
    null,
  );
  const [testingRemote, setTestingRemote] = useState(false);

  const isElectron = typeof window !== 'undefined' && Boolean(window.zincDesktop?.isElectron);

  const errorsQuery = useQuery({
    queryKey: ['diagnostics-errors', sourceFilter, resolvedFilter, searchFilter],
    enabled: canViewDiagnostics && activeTab === 'diagnostics',
    queryFn: () => {
      const qs = new URLSearchParams();
      if (sourceFilter !== 'all') qs.set('source', sourceFilter);
      if (resolvedFilter !== 'all') qs.set('resolved', resolvedFilter);
      if (searchFilter.trim()) qs.set('search', searchFilter.trim());
      return apiFetch<DiagnosticListResponse>(`/api/v1/diagnostics/errors?${qs.toString()}`);
    },
  });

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

  const rateioPreview = useMemo(() => {
    try {
      const totalCents = parseBRLToCents(amountInput);
      const safeCount = Math.max(1, Math.min(24, Math.floor(installmentCount || 1)));
      const parts = splitInstallmentsCents(totalCents, safeCount);
      return {valid: true as const, totalCents, parts, sum: sumCents(parts)};
    } catch {
      return {valid: false as const};
    }
  }, [amountInput, installmentCount]);

  const docCheck = useMemo(() => {
    const trimmed = docInput.trim();
    if (!trimmed) return {valid: false, formatted: ''};
    return {valid: isValidCpfOrCnpj(trimmed), formatted: formatCpfOrCnpj(trimmed)};
  }, [docInput]);

  const handleCopyGeneralReport = async () => {
    recordUserAction('Copiar relatório geral de diagnóstico');
    setCopyingOverview(true);
    try {
      const overview = await apiFetch<DiagnosticOverviewResponse>('/api/v1/diagnostics/overview');
      const ok = await copyTextToClipboard(overview.generalReportMarkdown);
      if (ok) {
        showToast({
          title: 'Relatório geral copiado!',
          description: 'Cole na conversa com a IA para analisar saúde do banco e últimos erros.',
          tone: 'success',
        });
      } else {
        showToast({
          title: 'Não foi possível copiar automaticamente',
          description: 'Use os logs exportados ou permita acesso à área de transferência.',
          tone: 'warning',
        });
      }
    } catch (err) {
      showToast({
        title: 'Falha ao gerar relatório geral',
        description: err instanceof ApiClientError ? err.message : 'Tente novamente.',
        tone: 'error',
      });
    } finally {
      setCopyingOverview(false);
    }
  };

  const handleExportLogs = async () => {
    recordUserAction('Exportar logs sanitizados do servidor');
    setExportingLogs(true);
    try {
      const headers: Record<string, string> = {'X-Requested-With': 'ZiNC-Web'};
      const token = getMemorySessionToken();
      if (token) headers.Authorization = `Bearer ${token}`;

      const res = await fetch('/api/v1/diagnostics/logs/export', {
        headers,
        credentials: 'include',
      });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const text = await res.text();
      const blob = new Blob([text], {type: 'text/plain;charset=utf-8'});
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `zinc-logs-${new Date().toISOString().slice(0, 10)}.jsonl`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      showToast({
        title: 'Logs exportados com sucesso',
        description: 'Dados sensíveis e senhas já foram mascarados no arquivo.',
        tone: 'success',
      });
    } catch {
      showToast({
        title: 'Erro ao exportar logs',
        description: 'Verifique sua permissão diagnostics:view e a conexão com o servidor.',
        tone: 'error',
      });
    } finally {
      setExportingLogs(false);
    }
  };

  const handleToggleResolve = async (row: DiagnosticErrorRow) => {
    recordUserAction(
      row.resolved ? `Reabrir erro ${row.requestId}` : `Marcar erro ${row.requestId} como resolvido`,
    );
    try {
      await apiFetch(`/api/v1/diagnostics/errors/${row.id}/resolve`, {
        method: 'PATCH',
        body: {resolved: !row.resolved},
      });
      await errorsQuery.refetch();
      showToast({
        title: row.resolved ? 'Erro reaberto' : 'Erro marcado como resolvido',
        tone: 'success',
      });
    } catch (err) {
      showToast({
        title: 'Não foi possível atualizar o status',
        description: err instanceof ApiClientError ? err.message : 'Tente novamente.',
        tone: 'error',
      });
    }
  };

  const handleTestRemoteServer = async () => {
    setTestingRemote(true);
    setConnectionResult(null);
    try {
      const rawAddr = remoteAddress.trim().replace(/\/+$/, '');
      const targetBase = /^https?:\/\//i.test(rawAddr) ? rawAddr : `http://${rawAddr}`;
      const clean = rawAddr.replace(/^https?:\/\//i, '');
      const resp = await fetch(`${targetBase}/health`, {cache: 'no-store'});
      if (!resp.ok) {
        setConnectionResult({
          ok: false,
          message: `Servidor em ${clean} respondeu com HTTP ${resp.status}.`,
        });
      } else {
        const data = (await resp.json()) as HealthResponse;
        if (data.service !== 'zinc-server') {
          setConnectionResult({
            ok: false,
            message: `O endereço ${clean} respondeu, mas não é um servidor da ZiNC Decorações & Festas.`,
          });
        } else {
          setConnectionResult({
            ok: true,
            message: `Conectado a ${data.companyName} (v${data.version}, esquema ${data.schemaVersion}).`,
          });
        }
      }
    } catch (err) {
      setConnectionResult({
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

  const serverOnline = Boolean(health?.ok && health?.dbStatus === 'ok');
  const breadcrumbs = getDiagnosticsSnapshot().breadcrumbs.slice(-20).reverse();

  return (
    <div className="space-y-5">
      <CrashSimulator shouldCrash={triggerCrash} />

      <PageHeader
        kicker="Administração · Suporte & Infraestrutura"
        title="Sistema, Rede e Diagnóstico"
        subtitle="Central de diagnóstico de erros com botão Copiar para a IA, saúde do banco SQLite WAL e configuração Servidor/Cliente."
        actions={
          <button
            type="button"
            onClick={() => {
              onRefresh();
              if (canViewDiagnostics) void errorsQuery.refetch();
            }}
            disabled={isFetching || errorsQuery.isFetching}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-violet-600 px-4 py-2 text-sm font-semibold text-white hover:bg-violet-700 disabled:opacity-60 cursor-pointer"
          >
            <RefreshCw
              className={`h-4 w-4 ${isFetching || errorsQuery.isFetching ? 'animate-spin' : ''}`}
            />
            Atualizar tudo
          </button>
        }
      />

      {/* Cartões de resumo rápido */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        <StatCard
          label="Servidor Fastify"
          value={serverOnline ? `Porta ${health?.port ?? 4320}` : 'Offline'}
          hint={
            health?.timestamp
              ? `Atualizado em ${formatDateTimeBR(health.timestamp)}`
              : 'Sem resposta'
          }
          icon={Server}
          tone={serverOnline ? 'emerald' : 'rose'}
          footer={
            <StatusBadge
              label={serverOnline ? `Conectado (${latencyMs ?? 0} ms)` : 'Indisponível'}
              tone={serverOnline ? 'success' : 'danger'}
            />
          }
        />

        <StatCard
          label="Banco SQLite WAL"
          value={health?.schemaVersion ?? '0003_etapa4_diagnostics'}
          hint={systemStatus?.dataDir ?? 'Pasta isolada de dados'}
          icon={Database}
          tone="violet"
          footer={
            <StatusBadge
              label={health?.dbStatus === 'ok' ? 'Modo WAL ativo' : 'Aguardando'}
              tone={health?.dbStatus === 'ok' ? 'info' : 'warning'}
            />
          }
        />

        <StatCard
          label="Erros em Aberto"
          value={canViewDiagnostics ? String(errorsQuery.data?.counts.open ?? 0) : 'Restrito'}
          hint={
            canViewDiagnostics
              ? `${errorsQuery.data?.counts.resolved ?? 0} resolvidos no histórico`
              : 'Requer permissão diagnostics:view'
          }
          icon={Bug}
          tone={(errorsQuery.data?.counts.open ?? 0) > 0 ? 'rose' : 'emerald'}
        />
      </div>

      {/* Sub-abas da tela */}
      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-slate-100/80 p-1 dark:border-slate-800 dark:bg-slate-950">
        <button
          type="button"
          onClick={() => setActiveTab('diagnostics')}
          className={`inline-flex min-h-[40px] items-center gap-2 rounded-lg px-4 py-2 text-xs font-semibold transition-colors cursor-pointer ${
            activeTab === 'diagnostics'
              ? 'bg-white text-violet-700 shadow-xs dark:bg-slate-900 dark:text-violet-300'
              : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
          }`}
        >
          <Bug className="h-4 w-4" />
          Diagnóstico de Erros e Copiar para a IA
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('system')}
          className={`inline-flex min-h-[40px] items-center gap-2 rounded-lg px-4 py-2 text-xs font-semibold transition-colors cursor-pointer ${
            activeTab === 'system'
              ? 'bg-white text-violet-700 shadow-xs dark:bg-slate-900 dark:text-violet-300'
              : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
          }`}
        >
          <HardDrive className="h-4 w-4" />
          Servidor, Rede Local e Núcleo
        </button>
      </div>

      {activeTab === 'diagnostics' ? (
        <div className="space-y-4">
          {!canViewDiagnostics ? (
            <SectionCard
              title="Acesso restrito ao diagnóstico técnico"
              description="Seu perfil pode abrir Configurações do Sistema, mas não possui a permissão diagnostics:view para ler pilhas de erro e exportar logs do servidor."
            >
              <p className="text-sm text-slate-600 dark:text-slate-300">
                Solicite ao Dono a permissão{' '}
                <code className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-xs dark:bg-slate-800">
                  diagnostics:view
                </code>{' '}
                em Administração → Perfis caso precise consultar os logs completos.
              </p>
            </SectionCard>
          ) : (
            <>
              {/* Barra de ações gerais de Diagnóstico */}
              <SectionCard
                title="Últimos 100 Erros e Relatório de Suporte"
                description="Qualquer erro técnico gera um relatório sanitizado (sem CPF, CNPJ, senhas ou tokens) pronto para colar na IA."
                action={
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void handleCopyGeneralReport()}
                      disabled={copyingOverview}
                      className="inline-flex min-h-[40px] items-center gap-2 rounded-xl bg-violet-600 px-4 py-2 text-xs font-semibold text-white hover:bg-violet-700 disabled:opacity-60 cursor-pointer"
                    >
                      <ClipboardCopy className="h-4 w-4" />
                      {copyingOverview ? 'Gerando...' : 'Copiar relatório geral'}
                    </button>

                    <button
                      type="button"
                      onClick={() => void handleExportLogs()}
                      disabled={exportingLogs}
                      className="inline-flex min-h-[40px] items-center gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800 cursor-pointer"
                    >
                      <Download className="h-4 w-4" />
                      {exportingLogs ? 'Exportando...' : 'Exportar logs'}
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        recordUserAction('Simulou erro de tela no Diagnóstico');
                        setTriggerCrash(true);
                      }}
                      className="inline-flex min-h-[40px] items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2 text-xs font-semibold text-rose-700 hover:bg-rose-100 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-300 cursor-pointer"
                    >
                      <Sparkles className="h-3.5 w-3.5" />
                      Simular erro de tela (teste)
                    </button>
                  </div>
                }
              >
                {/* Filtros */}
                <div className="grid grid-cols-1 gap-3 md:grid-cols-4">
                  <div className="relative md:col-span-2">
                    <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                    <input
                      type="search"
                      value={searchFilter}
                      onChange={(e) => setSearchFilter(e.target.value)}
                      placeholder="Buscar por requestId, código, rota ou mensagem..."
                      className="min-h-[42px] w-full rounded-xl border border-slate-300 bg-white pl-10 pr-3 text-xs dark:border-slate-700 dark:bg-slate-950"
                    />
                  </div>

                  <select
                    value={sourceFilter}
                    onChange={(e) =>
                      setSourceFilter(e.target.value as 'all' | 'server' | 'web' | 'desktop')
                    }
                    aria-label="Filtrar por origem"
                    className="min-h-[42px] rounded-xl border border-slate-300 bg-white px-3 text-xs font-semibold dark:border-slate-700 dark:bg-slate-950"
                  >
                    <option value="all">Origem: Todas</option>
                    <option value="server">Servidor Fastify</option>
                    <option value="web">Interface Web</option>
                    <option value="desktop">Aplicativo Desktop</option>
                  </select>

                  <select
                    value={resolvedFilter}
                    onChange={(e) =>
                      setResolvedFilter(e.target.value as 'all' | 'false' | 'true')
                    }
                    aria-label="Filtrar por status"
                    className="min-h-[42px] rounded-xl border border-slate-300 bg-white px-3 text-xs font-semibold dark:border-slate-700 dark:bg-slate-950"
                  >
                    <option value="all">Status: Todos</option>
                    <option value="false">Apenas pendentes</option>
                    <option value="true">Apenas resolvidos</option>
                  </select>
                </div>

                {/* Lista de Erros */}
                <div className="mt-5 space-y-3">
                  {errorsQuery.isLoading ? (
                    <p className="py-6 text-center text-xs text-slate-500">
                      Carregando registros de diagnóstico...
                    </p>
                  ) : (errorsQuery.data?.errors?.length ?? 0) === 0 ? (
                    <div className="rounded-2xl border border-dashed border-slate-200 p-8 text-center dark:border-slate-800">
                      <CheckCircle2 className="mx-auto h-8 w-8 text-emerald-500" />
                      <p className="mt-2 text-sm font-semibold text-slate-800 dark:text-slate-100">
                        Nenhum erro encontrado com os filtros atuais
                      </p>
                      <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                        Quando ocorrer qualquer falha no servidor ou na interface, ela ficará
                        registrada aqui com o código para copiar para a IA.
                      </p>
                    </div>
                  ) : (
                    (errorsQuery.data?.errors ?? []).map((err) => {
                      const isExpanded = expandedId === err.id;
                      return (
                        <div
                          key={err.id}
                          className="rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-950/60"
                        >
                          <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
                            <div className="min-w-0 flex-1 space-y-1.5">
                              <div className="flex flex-wrap items-center gap-2">
                                <StatusBadge
                                  label={err.resolved ? 'Resolvido' : 'Pendente'}
                                  tone={err.resolved ? 'success' : 'danger'}
                                />
                                <StatusBadge
                                  label={
                                    err.source === 'server'
                                      ? 'Servidor'
                                      : err.source === 'desktop'
                                        ? 'Desktop'
                                        : 'Interface'
                                  }
                                  tone="info"
                                />
                                <span className="rounded-md bg-slate-100 px-2 py-0.5 font-mono text-[11px] font-semibold text-slate-700 dark:bg-slate-800 dark:text-slate-200">
                                  {err.code}
                                  {err.httpStatus ? ` (${err.httpStatus})` : ''}
                                </span>
                                <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                                  req: {err.requestId}
                                </span>
                                <span className="text-[11px] text-slate-500 dark:text-slate-400">
                                  {formatDateTimeBR(err.createdAt)}
                                </span>
                              </div>

                              <p className="break-words text-sm font-semibold text-slate-900 dark:text-white">
                                {err.message}
                              </p>

                              <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
                                {err.path && (
                                  <span>
                                    Requisição:{' '}
                                    <code className="font-mono">
                                      {err.method || 'GET'} {err.path}
                                    </code>
                                  </span>
                                )}
                                {err.screen && <span>Tela: {err.screen}</span>}
                                {err.route && (
                                  <span>
                                    Rota: <code className="font-mono">{err.route}</code>
                                  </span>
                                )}
                                {err.actorName && <span>Usuário: {err.actorName}</span>}
                              </div>
                            </div>

                            <div className="flex flex-wrap items-center gap-2 shrink-0">
                              <CopyErrorForAiButton
                                size="sm"
                                technicalMessage={err.message}
                                code={err.code}
                                httpStatus={err.httpStatus ?? undefined}
                                method={err.method ?? undefined}
                                path={err.path ?? undefined}
                                requestId={err.requestId}
                                route={err.route ?? undefined}
                                screen={err.screen ?? undefined}
                                userAction={err.userAction ?? undefined}
                                occurredAt={err.createdAt}
                                serverStackOverride={err.source === 'server' ? err.stack : null}
                                clientStack={err.source !== 'server' ? err.stack : null}
                              />

                              <button
                                type="button"
                                onClick={() => setExpandedId(isExpanded ? null : err.id)}
                                className="min-h-[36px] rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 cursor-pointer"
                              >
                                {isExpanded ? 'Ocultar detalhes' : 'Ver detalhes'}
                              </button>

                              <button
                                type="button"
                                onClick={() => void handleToggleResolve(err)}
                                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 cursor-pointer"
                              >
                                {err.resolved ? (
                                  <>
                                    <RotateCcw className="h-3.5 w-3.5" />
                                    Reabrir
                                  </>
                                ) : (
                                  <>
                                    <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                                    Marcar resolvido
                                  </>
                                )}
                              </button>
                            </div>
                          </div>

                          {isExpanded && (
                            <div className="mt-4 space-y-2 border-t border-slate-100 pt-3 dark:border-slate-800">
                              {err.resolved && err.resolvedAt && (
                                <p className="text-xs text-emerald-700 dark:text-emerald-400">
                                  Resolvido por {err.resolvedByName ?? 'Administrador'} em{' '}
                                  {formatDateTimeBR(err.resolvedAt)}.
                                </p>
                              )}
                              {err.stack ? (
                                <pre className="max-h-56 overflow-auto rounded-xl border border-slate-200 bg-slate-50 p-3 font-mono text-[11px] text-slate-800 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200">
                                  {err.stack}
                                </pre>
                              ) : (
                                <p className="text-xs text-slate-500">
                                  Sem pilha técnica adicional registrada para este evento.
                                </p>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>
              </SectionCard>

              {/* Registro circular de eventos recentes no navegador */}
              <SectionCard
                title="Linha do tempo recente desta sessão (Registro Circular — até 50 eventos)"
                description="Navegação entre telas, ações do usuário e status das últimas requisições realizadas nesta janela."
                action={<Activity className="h-5 w-5 text-violet-600" />}
              >
                {breadcrumbs.length === 0 ? (
                  <p className="text-xs text-slate-500">Nenhum evento registrado nesta sessão.</p>
                ) : (
                  <ul className="max-h-64 space-y-1.5 overflow-y-auto font-mono text-xs">
                    {breadcrumbs.map((ev, idx) => (
                      <li
                        key={`${ev.at}-${idx}`}
                        className="flex flex-wrap items-center gap-2 rounded-lg border border-slate-100 px-3 py-1.5 dark:border-slate-800"
                      >
                        <span className="text-[11px] text-slate-400">
                          {formatDateTimeBR(ev.at)}
                        </span>
                        <StatusBadge
                          label={ev.kind}
                          tone={
                            ev.kind === 'error'
                              ? 'danger'
                              : ev.kind === 'action'
                                ? 'info'
                                : 'neutral'
                          }
                        />
                        <span className="text-slate-700 dark:text-slate-200">{ev.message}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </SectionCard>
            </>
          )}
        </div>
      ) : (
        <div className="space-y-5">
          {/* Modo de execução e rede */}
          <SectionCard
            title="Modo de Execução (Servidor / Cliente)"
            description={
              isElectron
                ? `Este computador está operando como ${
                    desktopMode === 'client' ? 'CLIENTE' : 'SERVIDOR'
                  }.`
                : 'Você está no navegador. No aplicativo instalado (.exe ou .deb), você escolhe entre SERVIDOR e CLIENTE na primeira abertura.'
            }
            action={
              isElectron && (
                <button
                  type="button"
                  onClick={() => void window.zincDesktop?.resetMode()}
                  className="inline-flex min-h-[40px] items-center gap-2 rounded-xl border border-slate-200 px-3.5 py-2 text-xs font-semibold hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800 cursor-pointer"
                >
                  <Laptop className="h-4 w-4" />
                  Trocar modo
                </button>
              )
            }
          >
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <div className="space-y-3 rounded-xl border border-slate-200 p-4 dark:border-slate-800">
                <h3 className="text-sm font-semibold">Testar conexão com Servidor (IP:porta)</h3>
                <div className="flex flex-col gap-2 sm:flex-row">
                  <input
                    type="text"
                    value={remoteAddress}
                    onChange={(e) => setRemoteAddress(e.target.value)}
                    className="min-h-[42px] flex-1 rounded-xl border border-slate-300 bg-white px-3 font-mono text-sm dark:border-slate-700 dark:bg-slate-950"
                  />
                  <button
                    type="button"
                    onClick={handleTestRemoteServer}
                    disabled={testingRemote}
                    className="min-h-[42px] rounded-xl bg-violet-600 px-4 text-xs font-semibold text-white hover:bg-violet-700 cursor-pointer"
                  >
                    {testingRemote ? 'Testando...' : 'Testar'}
                  </button>
                </div>
                {connectionResult && (
                  <p
                    className={`text-xs font-medium ${
                      connectionResult.ok
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : 'text-rose-700 dark:text-rose-400'
                    }`}
                  >
                    {connectionResult.message}
                  </p>
                )}
              </div>

              <div className="space-y-2 rounded-xl border border-slate-200 p-4 text-xs leading-relaxed text-slate-600 dark:border-slate-800 dark:text-slate-300">
                <p className="font-semibold text-slate-900 dark:text-white">
                  Firewall da rede local
                </p>
                <p>
                  • Windows (.exe): solicita consentimento para liberar a porta TCP 4320 na
                  instalação.
                </p>
                <p>
                  • Pop!_OS / Linux (.deb): use{' '}
                  <code className="rounded bg-slate-100 px-1.5 py-0.5 font-mono dark:bg-slate-800">
                    sudo ufw allow 4320/tcp
                  </code>
                </p>
                <p className="pt-1 text-[11px] text-slate-500">
                  Aplicativo: <code className="font-mono">{SYSTEM_CONSTANTS.APP_ID}</code> · Node{' '}
                  <code className="font-mono">{systemStatus?.nodeVersion ?? 'v22'}</code>
                </p>
              </div>
            </div>
          </SectionCard>

          {/* Testador @zinc/shared */}
          <SectionCard
            title="Testador do Núcleo Financeiro e Documentos (@zinc/shared)"
            description="Conferência direta do cálculo exato em centavos e validação oficial de CPF e CNPJ."
            action={<ShieldCheck className="h-5 w-5 text-violet-600" />}
          >
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <div className="space-y-3 rounded-xl border border-slate-200 p-4 dark:border-slate-800">
                <h3 className="text-sm font-semibold">Rateio exato em centavos (BRL)</h3>
                <div className="grid grid-cols-2 gap-3">
                  <input
                    type="text"
                    value={amountInput}
                    onChange={(e) => setAmountInput(e.target.value)}
                    aria-label="Valor em reais"
                    className="min-h-[42px] rounded-xl border border-slate-300 bg-white px-3 font-mono text-sm dark:border-slate-700 dark:bg-slate-950"
                  />
                  <input
                    type="number"
                    min={1}
                    max={24}
                    value={installmentCount}
                    onChange={(e) => setInstallmentCount(Number(e.target.value))}
                    aria-label="Número de parcelas"
                    className="min-h-[42px] rounded-xl border border-slate-300 bg-white px-3 font-mono text-sm tabular-nums dark:border-slate-700 dark:bg-slate-950"
                  />
                </div>
                {rateioPreview.valid ? (
                  <div className="space-y-2 text-xs">
                    <div className="flex flex-wrap gap-2 font-mono tabular-nums">
                      {rateioPreview.parts.map((cents, i) => (
                        <span
                          key={i}
                          className="rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 dark:border-slate-700 dark:bg-slate-800"
                        >
                          {i + 1}x: {formatBRL(cents)}
                        </span>
                      ))}
                    </div>
                    <p className="font-semibold text-emerald-700 dark:text-emerald-400">
                      Soma exata: {formatBRL(rateioPreview.sum)}
                    </p>
                  </div>
                ) : (
                  <p className="text-xs text-rose-600">Digite um valor monetário válido.</p>
                )}
              </div>

              <div className="space-y-3 rounded-xl border border-slate-200 p-4 dark:border-slate-800">
                <h3 className="text-sm font-semibold">Validador CPF / CNPJ</h3>
                <input
                  type="text"
                  value={docInput}
                  onChange={(e) => setDocInput(e.target.value)}
                  aria-label="Documento CPF ou CNPJ"
                  className="min-h-[42px] w-full rounded-xl border border-slate-300 bg-white px-3 font-mono text-sm dark:border-slate-700 dark:bg-slate-950"
                />
                <p className="text-xs">
                  Status:{' '}
                  <strong
                    className={
                      docCheck.valid
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : 'text-rose-700 dark:text-rose-400'
                    }
                  >
                    {docCheck.valid ? `Válido (${docCheck.formatted})` : 'Inválido ou incompleto'}
                  </strong>
                </p>
              </div>
            </div>
          </SectionCard>
        </div>
      )}
    </div>
  );
}
