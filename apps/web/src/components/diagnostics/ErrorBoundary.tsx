import {sanitizeDiagnosticText} from '@zinc/shared';
import {AlertTriangle, ChevronDown, ChevronUp, Home, RefreshCw} from 'lucide-react';
import {Component, type ErrorInfo, type ReactNode} from 'react';
import {reportClientRuntimeError} from '../../diagnostics/diagnostics-store.js';
import {CopyErrorForAiButton} from './CopyErrorForAiButton.js';

interface ErrorBoundaryProps {
  children: ReactNode;
  scope?: 'app' | 'route';
  resetKey?: string;
  onGoHome?: () => void;
}

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
  errorStack: string;
  requestId: string;
  showDetails: boolean;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = {
      hasError: false,
      errorMessage: '',
      errorStack: '',
      requestId: '',
      showDetails: false,
    };
  }

  static getDerivedStateFromError(error: Error): Partial<ErrorBoundaryState> {
    return {
      hasError: true,
      errorMessage: sanitizeDiagnosticText(
        error?.message || 'Erro inesperado ao exibir esta tela.',
        1500,
      ),
      errorStack: sanitizeDiagnosticText(error?.stack || '', 3500),
    };
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    const combinedStack = [error?.stack, info?.componentStack]
      .filter(Boolean)
      .join('\n--- Árvore de Componentes ---\n');

    const captured = reportClientRuntimeError({
      message: error?.message || 'Erro inesperado na renderização React.',
      stack: combinedStack,
      code: 'REACT_ERROR_BOUNDARY',
      showBanner: false,
    });

    this.setState({requestId: captured.requestId ?? captured.id});
  }

  override componentDidUpdate(prevProps: ErrorBoundaryProps): void {
    if (this.state.hasError && prevProps.resetKey !== this.props.resetKey) {
      this.resetBoundary();
    }
  }

  resetBoundary = () => {
    this.setState({
      hasError: false,
      errorMessage: '',
      errorStack: '',
      requestId: '',
      showDetails: false,
    });
  };

  handleGoHome = () => {
    this.resetBoundary();
    if (this.props.onGoHome) {
      this.props.onGoHome();
    } else if (typeof window !== 'undefined') {
      window.location.hash = '#/';
    }
  };

  override render(): ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    const isAppScope = this.props.scope === 'app';

    return (
      <div
        role="alert"
        className={`flex w-full items-center justify-center p-6 ${
          isAppScope
            ? 'h-full overflow-y-auto overflow-x-hidden bg-[var(--zinc-canvas)] text-[var(--zinc-text)]'
            : 'py-12'
        }`}
      >
        <div className="w-full max-w-xl rounded-2xl border border-rose-200 bg-white p-7 shadow-lg dark:border-rose-900/60 dark:bg-slate-900">
          <div className="flex items-start gap-4">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300">
              <AlertTriangle className="h-6 w-6" />
            </div>
            <div className="min-w-0 flex-1">
              <h1 className="text-lg font-bold text-slate-900 dark:text-white">
                Algo deu errado
              </h1>
              <p className="mt-1 text-sm leading-relaxed text-slate-600 dark:text-slate-300">
                Esta tela encontrou um imprevisto e foi isolada com segurança para proteger os dados
                da <strong>ZiNC Decorações &amp; Festas</strong>. Você pode tentar recarregar ou
                copiar o relatório pronto para a IA corrigir.
              </p>
              {this.state.requestId && (
                <p className="mt-2 font-mono text-xs text-slate-500 dark:text-slate-400">
                  Código de atendimento: {this.state.requestId}
                </p>
              )}
            </div>
          </div>

          <div className="mt-6 flex flex-wrap items-center gap-3">
            <CopyErrorForAiButton
              technicalMessage={this.state.errorMessage}
              clientStack={this.state.errorStack}
              code="REACT_ERROR_BOUNDARY"
              requestId={this.state.requestId}
            />

            <button
              type="button"
              onClick={this.resetBoundary}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200 dark:hover:bg-slate-800 cursor-pointer"
            >
              <RefreshCw className="h-4 w-4" />
              Tentar de novo
            </button>

            <button
              type="button"
              onClick={this.handleGoHome}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200 dark:hover:bg-slate-800 cursor-pointer"
            >
              <Home className="h-4 w-4" />
              Voltar ao início
            </button>

            <button
              type="button"
              onClick={() => this.setState((s) => ({showDetails: !s.showDetails}))}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800 cursor-pointer"
            >
              {this.state.showDetails ? (
                <>
                  <ChevronUp className="h-4 w-4" />
                  Ocultar detalhes
                </>
              ) : (
                <>
                  <ChevronDown className="h-4 w-4" />
                  Ver detalhes
                </>
              )}
            </button>
          </div>

          {this.state.showDetails && (
            <div className="mt-4 rounded-xl border border-slate-200 bg-slate-50 p-4 dark:border-slate-800 dark:bg-slate-950">
              <p className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                Mensagem técnica (dados pessoais já protegidos):
              </p>
              <pre className="mt-2 max-h-48 overflow-auto whitespace-pre-wrap break-words font-mono text-xs text-rose-700 dark:text-rose-300">
                {this.state.errorMessage}
                {this.state.errorStack ? `\n\n${this.state.errorStack}` : ''}
              </pre>
            </div>
          )}
        </div>
      </div>
    );
  }
}
