import type {ReactElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {describe, expect, it} from 'vitest';
import {DIAGNOSTIC_COPY_HEADER} from '@zinc/shared';
import {ErrorBoundary} from '../components/diagnostics/ErrorBoundary.js';
import {
  buildDiagnosticReportForError,
  getDiagnosticsSnapshot,
  recordApiEvent,
  recordNavigation,
  recordUserAction,
} from '../diagnostics/diagnostics-store.js';

describe('@zinc/web - ETAPA 4 ErrorBoundary, registro circular e relatório de IA', () => {
  it('ErrorBoundary exibe tela amigável (Algo deu errado) com botões de recuperação ao capturar erro', () => {
    const derived = ErrorBoundary.getDerivedStateFromError(
      new Error('Quebra simulada na tela para CPF 529.982.247-25'),
    );
    expect(derived.hasError).toBe(true);
    expect(derived.errorMessage).not.toContain('529.982.247-25');

    const boundary = new ErrorBoundary({children: null, scope: 'route'});
    boundary.state = {
      hasError: true,
      errorMessage: derived.errorMessage ?? 'Erro',
      errorStack: derived.errorStack ?? '',
      requestId: 'req-ui-123',
      showDetails: true,
    };

    const html = renderToStaticMarkup(boundary.render() as ReactElement);
    expect(html).toContain('Algo deu errado');
    expect(html).toContain('Copiar erro para a IA');
    expect(html).toContain('Tentar de novo');
    expect(html).toContain('Voltar ao início');
    expect(html).toContain('req-ui-123');
    expect(html).not.toContain('529.982.247-25');
  });

  it('mantém registro circular máximo de 50 eventos e gera relatório com aviso quando sem permissão de pilha', async () => {
    for (let i = 0; i < 65; i++) {
      recordNavigation(`/rota-${i}`, `Tela ${i}`);
      recordUserAction(`Ação ${i}`);
      recordApiEvent({
        method: 'GET',
        path: `/api/v1/item-${i}`,
        status: 200,
        durationMs: 10,
        requestId: `req-${i}`,
        ok: true,
      });
    }

    const snap = getDiagnosticsSnapshot();
    expect(snap.breadcrumbs.length).toBe(50);

    const markdown = await buildDiagnosticReportForError({
      technicalMessage: 'Falha ao salvar telefone (11) 99999-8888',
      code: 'FORBIDDEN',
      httpStatus: 403,
      method: 'GET',
      path: '/api/v1/admin/users',
      requestId: 'req-sem-permissao',
      canViewServerStackHint: false,
    });

    expect(markdown.startsWith(DIAGNOSTIC_COPY_HEADER)).toBe(true);
    expect(markdown).toContain('req-sem-permissao');
    expect(markdown).toContain('Pilha do servidor omitida');
    expect(markdown).not.toContain('99999-8888');
  });
});
