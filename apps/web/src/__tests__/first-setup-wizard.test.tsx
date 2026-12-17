import {renderToStaticMarkup} from 'react-dom/server';
import {afterEach, describe, expect, it, vi} from 'vitest';
import {ToastProvider} from '../components/ui/index.js';
import {AuthProvider} from '../context/AuthContext.js';
import {FirstSetupWizardPage} from '../pages/FirstSetupWizardPage.js';

describe('@zinc/web - FirstSetupWizardPage produção vs dev', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('oculta o botão Preencher dados de teste (1 clique) quando import.meta.env.DEV for falso, mesmo em localhost', () => {
    vi.stubEnv('DEV', false);
    vi.stubGlobal('window', {
      location: {hostname: '127.0.0.1'},
    });

    const html = renderToStaticMarkup(
      <ToastProvider>
        <AuthProvider>
          <FirstSetupWizardPage />
        </AuthProvider>
      </ToastProvider>,
    );

    expect(html).toContain('Assistente de Primeira Configuração');
    expect(html).not.toContain('Preencher dados de teste');
  });
});
