import {
  formatDiagnosticReportMarkdown,
  sanitizeDiagnosticData,
  sanitizeDiagnosticText,
  SYSTEM_CONSTANTS,
  toUTCISO,
  type DiagnosticEventBreadcrumb,
} from '@zinc/shared';

export interface CapturedErrorRecord {
  id: string;
  occurredAt: string;
  source: 'web' | 'api' | 'network';
  code: string;
  httpStatus?: number;
  method?: string;
  path?: string;
  requestId?: string;
  route: string;
  screen: string;
  userAction: string;
  message: string;
  stack?: string;
  requestBody?: unknown;
  isNetworkError?: boolean;
}

interface DiagnosticsStoreState {
  breadcrumbs: DiagnosticEventBreadcrumb[];
  latestCommunicationError: CapturedErrorRecord | null;
  activeCompanyName: string;
  schemaVersion: string;
}

const MAX_BREADCRUMBS = 50;

const state: DiagnosticsStoreState = {
  breadcrumbs: [],
  latestCommunicationError: null,
  activeCompanyName: SYSTEM_CONSTANTS.COMPANY_DISPLAY_NAME,
  schemaVersion: '0003_etapa4_diagnostics',
};

const listeners = new Set<() => void>();
let globalListenersInstalled = false;

function notify(): void {
  for (const listener of listeners) {
    listener();
  }
}

export function subscribeDiagnostics(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getDiagnosticsSnapshot(): DiagnosticsStoreState {
  return {
    breadcrumbs: [...state.breadcrumbs],
    latestCommunicationError: state.latestCommunicationError,
    activeCompanyName: state.activeCompanyName,
    schemaVersion: state.schemaVersion,
  };
}

export function setDiagnosticRuntimeMeta(meta: {
  companyName?: string;
  schemaVersion?: string;
}): void {
  if (meta.companyName) state.activeCompanyName = meta.companyName;
  if (meta.schemaVersion) state.schemaVersion = meta.schemaVersion;
}

function pushBreadcrumb(entry: Omit<DiagnosticEventBreadcrumb, 'at'>): void {
  const item: DiagnosticEventBreadcrumb = {
    ...entry,
    at: toUTCISO(new Date()),
    message: sanitizeDiagnosticText(entry.message, 220),
  };
  state.breadcrumbs.push(item);
  if (state.breadcrumbs.length > MAX_BREADCRUMBS) {
    state.breadcrumbs.splice(0, state.breadcrumbs.length - MAX_BREADCRUMBS);
  }
}

let currentRoute = '/';
let currentScreen = 'Início';
let lastUserAction = 'Navegação inicial';

export function recordNavigation(route: string, screen?: string): void {
  currentRoute = route || '/';
  if (screen) currentScreen = screen;
  pushBreadcrumb({
    kind: 'navigation',
    route: currentRoute,
    message: `Acessou ${currentScreen} (${currentRoute})`,
  });
}

export function recordUserAction(actionLabel: string): void {
  lastUserAction = sanitizeDiagnosticText(actionLabel, 140);
  pushBreadcrumb({
    kind: 'action',
    route: currentRoute,
    message: `Ação: ${lastUserAction}`,
  });
}

export function recordApiEvent(params: {
  method: string;
  path: string;
  status: number;
  durationMs: number;
  requestId?: string;
  ok: boolean;
  errorCode?: string;
  errorMessage?: string;
  requestBody?: unknown;
  isNetworkError?: boolean;
}): void {
  const cleanPath = params.path.split('?')[0] || params.path;
  pushBreadcrumb({
    kind: params.ok ? 'api' : 'error',
    method: params.method,
    path: cleanPath,
    status: params.status,
    requestId: params.requestId,
    message: `${params.method} ${cleanPath} -> ${params.isNetworkError ? 'SEM CONEXÃO' : params.status} (${params.durationMs}ms)`,
  });

  if (params.isNetworkError || params.status >= 500) {
    state.latestCommunicationError = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      occurredAt: toUTCISO(new Date()),
      source: params.isNetworkError ? 'network' : 'api',
      code: params.errorCode ?? (params.isNetworkError ? 'SERVICE_UNAVAILABLE' : 'INTERNAL_ERROR'),
      httpStatus: params.status || undefined,
      method: params.method,
      path: cleanPath,
      requestId: params.requestId,
      route: currentRoute,
      screen: currentScreen,
      userAction: lastUserAction,
      message:
        params.errorMessage ??
        (params.isNetworkError
          ? 'Não foi possível comunicar com o servidor da ZiNC.'
          : 'Erro interno retornado pelo servidor.'),
      requestBody: params.requestBody,
      isNetworkError: params.isNetworkError,
    };
    notify();
  }
}

export function dismissLatestCommunicationError(): void {
  state.latestCommunicationError = null;
  notify();
}

export function reportClientRuntimeError(params: {
  message: string;
  stack?: string;
  code?: string;
  userAction?: string;
  requestId?: string;
  source?: 'web' | 'desktop';
  sendToServer?: boolean;
  showBanner?: boolean;
}): CapturedErrorRecord {
  const cleanMsg = sanitizeDiagnosticText(params.message, 1500);
  const cleanStack = params.stack ? sanitizeDiagnosticText(params.stack, 3500) : undefined;
  const reqId = params.requestId || `cli-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;

  const record: CapturedErrorRecord = {
    id: reqId,
    occurredAt: toUTCISO(new Date()),
    source: 'web',
    code: params.code ?? 'CLIENT_RUNTIME_ERROR',
    requestId: reqId,
    route: currentRoute,
    screen: currentScreen,
    userAction: params.userAction ?? lastUserAction,
    message: cleanMsg,
    stack: cleanStack,
  };

  pushBreadcrumb({
    kind: 'error',
    route: currentRoute,
    requestId: reqId,
    message: `Erro na tela (${currentScreen}): ${cleanMsg}`,
  });

  if (params.showBanner) {
    state.latestCommunicationError = record;
    notify();
  }

  if (params.sendToServer !== false && typeof window !== 'undefined') {
    void sendDiagnosticToServer(record);
  }

  if (typeof window !== 'undefined' && window.zincDesktop?.reportError) {
    void window.zincDesktop
      .reportError({
        message: cleanMsg,
        stack: cleanStack,
        route: currentRoute,
      })
      .catch(() => undefined);
  }

  return record;
}

async function sendDiagnosticToServer(record: CapturedErrorRecord): Promise<void> {
  try {
    await fetch('/api/v1/diagnostics/client-errors', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'ZiNC-Web',
      },
      credentials: 'include',
      keepalive: true,
      body: JSON.stringify({
        requestId: record.requestId,
        source: 'web',
        severity: 'error',
        code: record.code,
        route: record.route,
        screen: record.screen,
        userAction: record.userAction,
        message: record.message,
        stack: record.stack ?? null,
        context: sanitizeDiagnosticData({
          breadcrumbs: state.breadcrumbs.slice(-10),
        }),
      }),
    });
  } catch {
    // Nunca entrar em loop de erro caso o servidor esteja desligado
  }
}

export function installGlobalErrorListeners(): void {
  if (globalListenersInstalled || typeof window === 'undefined') return;
  globalListenersInstalled = true;

  window.addEventListener('error', (event) => {
    const err = event.error as Error | undefined;
    const msg = err?.message || event.message || 'Erro de script não tratado no navegador.';
    reportClientRuntimeError({
      message: msg,
      stack: err?.stack,
      code: 'WINDOW_ERROR',
      showBanner: true,
    });
  });

  window.addEventListener('unhandledrejection', (event) => {
    const reason = event.reason;
    const err = reason instanceof Error ? reason : null;
    const msg = err?.message || (typeof reason === 'string' ? reason : 'Promessa rejeitada sem tratamento.');
    reportClientRuntimeError({
      message: msg,
      stack: err?.stack,
      code: 'UNHANDLED_REJECTION',
      showBanner: true,
    });
  });
}

interface ServerLookupPayload {
  found: boolean;
  requestId: string;
  stackIncluded: boolean;
  stack: string | null;
  recentLogs: string[];
  omittedReason: string | null;
}

export async function buildDiagnosticReportForError(params: {
  technicalMessage: string;
  clientStack?: string | null;
  code?: string;
  httpStatus?: number;
  method?: string;
  path?: string;
  requestId?: string;
  requestBody?: unknown;
  route?: string;
  screen?: string;
  userAction?: string;
  occurredAt?: string;
  authToken?: string | null;
  serverStackOverride?: string | null;
  canViewServerStackHint?: boolean;
}): Promise<string> {
  let serverStack: string | null = params.serverStackOverride ?? null;
  let serverStackOmittedReason: string | null = null;
  let recentLogs: string[] = [];

  if (params.requestId && !serverStack && typeof window !== 'undefined') {
    try {
      const headers: Record<string, string> = {'X-Requested-With': 'ZiNC-Web'};
      if (params.authToken) {
        headers.Authorization = `Bearer ${params.authToken}`;
      }
      const res = await fetch(
        `/api/v1/diagnostics/errors/${encodeURIComponent(params.requestId)}`,
        {headers, credentials: 'include', cache: 'no-store'},
      );
      if (res.ok) {
        const data = (await res.json()) as ServerLookupPayload;
        if (data.stackIncluded) {
          serverStack = data.stack;
          recentLogs = data.recentLogs ?? [];
        } else {
          serverStackOmittedReason =
            data.omittedReason || 'Perfil sem permissão diagnostics:view.';
        }
      } else if (res.status === 401 || res.status === 403) {
        serverStackOmittedReason = 'Perfil sem permissão diagnostics:view ou sessão não autenticada.';
      }
    } catch {
      serverStackOmittedReason = 'Servidor inacessível para consultar a pilha técnica.';
    }
  } else if (params.canViewServerStackHint === false && !serverStack) {
    serverStackOmittedReason = 'Perfil sem permissão diagnostics:view.';
  }

  let osLabel =
    typeof navigator !== 'undefined' ? navigator.userAgent : 'Navegador Web';
  let modeLabel = 'web';

  if (typeof window !== 'undefined' && window.zincDesktop?.getDiagnosticContext) {
    try {
      const desktopCtx = await window.zincDesktop.getDiagnosticContext();
      osLabel = desktopCtx.os || osLabel;
      modeLabel = desktopCtx.mode === 'server' ? 'desktop-servidor' : desktopCtx.mode === 'client' ? 'desktop-cliente' : 'desktop';
      if (recentLogs.length === 0 && desktopCtx.recentLogs.length > 0) {
        recentLogs = desktopCtx.recentLogs;
      }
    } catch {
      // Ignorar falha de ponte Desktop
    }
  }

  return formatDiagnosticReportMarkdown({
    appVersion: SYSTEM_CONSTANTS.APP_VERSION,
    schemaVersion: state.schemaVersion,
    occurredAt: params.occurredAt ?? toUTCISO(new Date()),
    companyName: state.activeCompanyName,
    screen: params.screen ?? currentScreen,
    route: params.route ?? currentRoute,
    userAction: params.userAction ?? lastUserAction,
    request: {
      method: params.method,
      path: params.path,
      status: params.httpStatus,
      code: params.code,
      requestId: params.requestId,
      body: params.requestBody,
    },
    technicalMessage: params.technicalMessage,
    clientStack: params.clientStack,
    serverStack,
    serverStackOmittedReason,
    os: osLabel,
    mode: modeLabel,
    recentLogs,
    breadcrumbs: state.breadcrumbs,
  });
}

export async function copyTextToClipboard(text: string): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // fallback abaixo
    }
  }
  if (typeof document !== 'undefined') {
    try {
      const textarea = document.createElement('textarea');
      textarea.value = text;
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.select();
      const copied = document.execCommand('copy');
      document.body.removeChild(textarea);
      return copied;
    } catch {
      return false;
    }
  }
  return false;
}
