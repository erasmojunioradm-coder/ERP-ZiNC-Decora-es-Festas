import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {describe, expect, it} from 'vitest';
import {
  assertTrustedSender,
  buildEmbeddedServerEnv,
  isTrustedSenderUrl,
} from './ipc-security.js';

const CHOOSER_PATH = path.resolve('/app/resources/mode-chooser.html');
const CHOOSER_URL = pathToFileURL(CHOOSER_PATH).toString();
const CONTEXT = {
  allowedNavigationOrigin: 'http://192.168.1.50:4320',
  modeChooserFilePath: CHOOSER_PATH,
};

describe('@zinc/desktop - Tarefa 14 IPC sender trust e ambiente isolado do servidor filho', () => {
  it('restringe canais chooser_only estritamente ao arquivo local mode-chooser.html', () => {
    expect(isTrustedSenderUrl(CHOOSER_URL, 'chooser_only', CONTEXT)).toBe(true);
    expect(isTrustedSenderUrl('http://192.168.1.50:4320/#/configuracoes', 'chooser_only', CONTEXT)).toBe(
      false,
    );
    expect(isTrustedSenderUrl('http://atacante.local:4320/', 'chooser_only', CONTEXT)).toBe(false);
    expect(isTrustedSenderUrl('file:///etc/passwd', 'chooser_only', CONTEXT)).toBe(false);
    expect(isTrustedSenderUrl(undefined, 'chooser_only', CONTEXT)).toBe(false);

    expect(() =>
      assertTrustedSender(
        {senderFrame: {url: 'http://192.168.1.50:4320/#/pdv'}},
        'chooser_only',
        CONTEXT,
        'zinc:set-client-mode',
      ),
    ).toThrow(/Chamada IPC bloqueada/);
  });

  it('permite origem do servidor atual apenas para canais chooser_or_app e bloqueia origens externas', () => {
    expect(isTrustedSenderUrl('http://192.168.1.50:4320/#/pdv', 'chooser_or_app', CONTEXT)).toBe(
      true,
    );
    expect(isTrustedSenderUrl(CHOOSER_URL, 'chooser_or_app', CONTEXT)).toBe(true);
    expect(isTrustedSenderUrl('http://192.168.1.99:4320/#/pdv', 'chooser_or_app', CONTEXT)).toBe(
      false,
    );
    expect(isTrustedSenderUrl('https://evil.com/', 'chooser_or_app', CONTEXT)).toBe(false);

    expect(() =>
      assertTrustedSender(
        {senderFrame: {url: 'http://192.168.1.50:4320/#/pdv'}},
        'chooser_or_app',
        CONTEXT,
        'zinc:get-config',
      ),
    ).not.toThrow();
  });

  it('monta env explícito do servidor embutido definindo ZINC_PACKAGED=1 e removendo APP_URL/GEMINI_API_KEY/NODE_OPTIONS', () => {
    const childEnv = buildEmbeddedServerEnv({
      baseEnv: {
        PATH: '/usr/bin',
        HOME: '/home/caixa',
        APP_URL: 'https://aistudio.preview.example',
        GEMINI_API_KEY: 'secret-key',
        NODE_OPTIONS: '--inspect',
        SECRET_RANDOM_VAR: 'should-not-leak',
      },
      port: 4320,
      host: '0.0.0.0',
      dataDir: '/home/caixa/.local/share/ZINC-Decoracoes',
      staticDir: '/app/resources/web',
    });

    expect(childEnv.ZINC_PACKAGED).toBe('1');
    expect(childEnv.NODE_ENV).toBe('production');
    expect(childEnv.ELECTRON_RUN_AS_NODE).toBe('1');
    expect(childEnv.ZINC_HOST).toBe('0.0.0.0');
    expect(childEnv.ZINC_PORT).toBe('4320');
    expect(childEnv.PATH).toBe('/usr/bin');
    expect(childEnv.HOME).toBe('/home/caixa');
    expect(childEnv.APP_URL).toBeUndefined();
    expect(childEnv.GEMINI_API_KEY).toBeUndefined();
    expect(childEnv.NODE_OPTIONS).toBeUndefined();
    expect(childEnv.SECRET_RANDOM_VAR).toBeUndefined();
  });
});
