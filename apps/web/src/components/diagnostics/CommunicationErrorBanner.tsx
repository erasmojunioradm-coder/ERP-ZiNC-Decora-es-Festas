import {AlertCircle, RefreshCw, WifiOff, X} from 'lucide-react';
import {useEffect, useState} from 'react';
import {
  dismissLatestCommunicationError,
  getDiagnosticsSnapshot,
  subscribeDiagnostics,
  type CapturedErrorRecord,
} from '../../diagnostics/diagnostics-store.js';
import {CopyErrorForAiButton} from './CopyErrorForAiButton.js';

export function CommunicationErrorBanner({
  serverOnline,
  isHealthError,
  onRetryConnection,
}: {
  serverOnline: boolean;
  isHealthError?: boolean;
  onRetryConnection?: () => void;
}) {
  const [latestError, setLatestError] = useState<CapturedErrorRecord | null>(
    () => getDiagnosticsSnapshot().latestCommunicationError,
  );
  const [showDetails, setShowDetails] = useState(false);

  useEffect(() => {
    return subscribeDiagnostics(() => {
      setLatestError(getDiagnosticsSnapshot().latestCommunicationError);
    });
  }, []);

  const showServerUnreachable =
    Boolean(isHealthError) || Boolean(latestError?.isNetworkError);

  if (showServerUnreachable) {
    return (
      <div
        role="alert"
        className="mx-5 mt-4 rounded-2xl border border-amber-300 bg-amber-50 p-4 text-amber-950 shadow-xs dark:border-amber-800/70 dark:bg-amber-950/40 dark:text-amber-100"
      >
        <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
          <div className="flex items-start gap-3">
            <WifiOff className="mt-0.5 h-5 w-5 shrink-0 text-amber-600 dark:text-amber-400" />
            <div className="text-xs leading-relaxed">
              <p className="text-sm font-bold">Servidor da loja inacessível no momento</p>
              <p className="mt-0.5">
                Isso indica problema de <strong>conexão ou servidor desligado</strong> (não é um
                defeito nas telas). Confira se o computador <strong>SERVIDOR</strong> está ligado,
                se a porta <code className="font-mono">4320</code> está liberada ou se ambos estão
                na mesma rede.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {onRetryConnection && (
              <button
                type="button"
                onClick={onRetryConnection}
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-amber-300 bg-white px-3 py-1.5 text-xs font-semibold text-amber-900 hover:bg-amber-100 dark:border-amber-700 dark:bg-slate-900 dark:text-amber-200 cursor-pointer"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Testar conexão
              </button>
            )}
            <CopyErrorForAiButton
              size="sm"
              label="Copiar diagnóstico de rede"
              technicalMessage={
                latestError?.message ??
                'Servidor Fastify inacessível (/health sem resposta).'
              }
              code="SERVICE_UNAVAILABLE"
              method={latestError?.method}
              path={latestError?.path}
            />
          </div>
        </div>
      </div>
    );
  }

  if (!latestError || (!serverOnline && latestError.source === 'network')) {
    return null;
  }

  return (
    <div
      role="alert"
      className="mx-5 mt-4 rounded-2xl border border-rose-200 bg-rose-50 p-4 text-rose-950 shadow-xs dark:border-rose-900/60 dark:bg-rose-950/35 dark:text-rose-100"
    >
      <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
        <div className="flex items-start gap-3 min-w-0">
          <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-rose-600 dark:text-rose-400" />
          <div className="min-w-0 text-xs">
            <p className="text-sm font-bold">Falha de comunicação ou erro inesperado</p>
            <p className="mt-0.5 break-words">{latestError.message}</p>
            {latestError.requestId && (
              <p className="mt-1 font-mono text-[11px] opacity-80">
                requestId: {latestError.requestId}
              </p>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <CopyErrorForAiButton
            size="sm"
            technicalMessage={latestError.message}
            clientStack={latestError.stack}
            code={latestError.code}
            httpStatus={latestError.httpStatus}
            method={latestError.method}
            path={latestError.path}
            requestId={latestError.requestId}
            requestBody={latestError.requestBody}
            route={latestError.route}
            screen={latestError.screen}
            userAction={latestError.userAction}
            occurredAt={latestError.occurredAt}
          />
          <button
            type="button"
            onClick={() => setShowDetails((prev) => !prev)}
            className="min-h-[36px] rounded-xl border border-rose-200 bg-white px-3 py-1.5 text-xs font-semibold text-rose-800 hover:bg-rose-100 dark:border-rose-800 dark:bg-slate-900 dark:text-rose-200 cursor-pointer"
          >
            {showDetails ? 'Ocultar detalhes' : 'Ver detalhes'}
          </button>
          <button
            type="button"
            onClick={dismissLatestCommunicationError}
            aria-label="Fechar aviso"
            className="rounded-lg p-1.5 text-rose-500 hover:bg-rose-100 dark:hover:bg-rose-900/40 cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {showDetails && (
        <pre className="mt-3 max-h-40 overflow-auto rounded-xl border border-rose-200 bg-white p-3 font-mono text-[11px] text-rose-900 dark:border-rose-900 dark:bg-slate-950 dark:text-rose-200">
          {JSON.stringify(
            {
              code: latestError.code,
              status: latestError.httpStatus,
              method: latestError.method,
              path: latestError.path,
              requestId: latestError.requestId,
              screen: latestError.screen,
              action: latestError.userAction,
            },
            null,
            2,
          )}
        </pre>
      )}
    </div>
  );
}
