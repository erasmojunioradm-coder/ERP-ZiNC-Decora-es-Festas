import {Check, Copy, Sparkles, X} from 'lucide-react';
import {useState} from 'react';
import {
  buildDiagnosticReportForError,
  copyTextToClipboard,
} from '../../diagnostics/diagnostics-store.js';
import {getMemorySessionToken} from '../../lib/api.js';

export interface CopyErrorForAiButtonProps {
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
  serverStackOverride?: string | null;
  label?: string;
  size?: 'sm' | 'md';
  className?: string;
}

export function CopyErrorForAiButton({
  technicalMessage,
  clientStack,
  code,
  httpStatus,
  method,
  path,
  requestId,
  requestBody,
  route,
  screen,
  userAction,
  occurredAt,
  serverStackOverride,
  label = 'Copiar erro para a IA',
  size = 'md',
  className = '',
}: CopyErrorForAiButtonProps) {
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [fallbackMarkdown, setFallbackMarkdown] = useState<string | null>(null);

  const handleCopy = async () => {
    setBusy(true);
    try {
      const markdown = await buildDiagnosticReportForError({
        technicalMessage,
        clientStack,
        code,
        httpStatus,
        method,
        path,
        requestId,
        requestBody,
        route,
        screen,
        userAction,
        occurredAt,
        authToken: getMemorySessionToken(),
        serverStackOverride,
      });

      const ok = await copyTextToClipboard(markdown);
      if (ok) {
        setCopied(true);
        setTimeout(() => setCopied(false), 3000);
      } else {
        setFallbackMarkdown(markdown);
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={() => void handleCopy()}
        disabled={busy}
        className={`inline-flex items-center justify-center gap-2 rounded-xl font-semibold text-white transition-colors cursor-pointer disabled:opacity-60 ${
          size === 'sm' ? 'min-h-[36px] px-3 py-1.5 text-xs' : 'min-h-[44px] px-4 py-2 text-sm'
        } ${
          copied
            ? 'bg-emerald-600 hover:bg-emerald-700'
            : 'bg-violet-600 hover:bg-violet-700'
        } ${className}`.trim()}
      >
        {copied ? (
          <>
            <Check className="h-4 w-4 shrink-0" />
            <span>Copiado! Cole na IA</span>
          </>
        ) : (
          <>
            <Sparkles className="h-4 w-4 shrink-0" />
            <span>{busy ? 'Montando relatório...' : label}</span>
          </>
        )}
      </button>

      {fallbackMarkdown && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Copiar relatório de erro manualmente"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
          onClick={() => setFallbackMarkdown(null)}
        >
          <div
            className="w-full max-w-2xl rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl dark:border-slate-800 dark:bg-slate-900"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Copy className="h-4 w-4 text-violet-600" />
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  Relatório pronto para colar na IA
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setFallbackMarkdown(null)}
                aria-label="Fechar janela"
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Selecione todo o texto abaixo (Ctrl+A, Ctrl+C) e cole na conversa com a IA. Dados
              pessoais e senhas já foram ocultados.
            </p>
            <textarea
              readOnly
              value={fallbackMarkdown}
              rows={12}
              onFocus={(e) => e.currentTarget.select()}
              className="mt-3 w-full rounded-xl border border-slate-300 bg-slate-50 p-3 font-mono text-xs text-slate-800 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
            />
          </div>
        </div>
      )}
    </>
  );
}
