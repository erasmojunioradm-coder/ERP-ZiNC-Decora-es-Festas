import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {describe, expect, it} from 'vitest';
import {classifyDesktopUrl} from './window-policy.js';

const CHOOSER_PATH = path.resolve('/app/resources/mode-chooser.html');
const CHOOSER_URL = pathToFileURL(CHOOSER_PATH).toString();
const ALLOWED_ORIGIN = 'http://127.0.0.1:4320';

describe('@zinc/desktop - Tarefa 13 política de janelas, PDFs e links externos', () => {
  it('abre URLs blob: de mesma origem e PDFs http(s) da mesma origem em janela filha no setWindowOpenHandler', () => {
    expect(
      classifyDesktopUrl('blob:http://127.0.0.1:4320/1111-2222-3333', {
        allowedNavigationOrigin: ALLOWED_ORIGIN,
        modeChooserFilePath: CHOOSER_PATH,
        kind: 'set_window_open',
      }),
    ).toEqual({
      decision: 'allow_child_window',
      url: 'blob:http://127.0.0.1:4320/1111-2222-3333',
    });

    expect(
      classifyDesktopUrl('http://127.0.0.1:4320/api/v1/public/contracts/tok123/pdf', {
        allowedNavigationOrigin: ALLOWED_ORIGIN,
        modeChooserFilePath: CHOOSER_PATH,
        kind: 'set_window_open',
      }),
    ).toEqual({
      decision: 'allow_child_window',
      url: 'http://127.0.0.1:4320/api/v1/public/contracts/tok123/pdf',
    });

    expect(
      classifyDesktopUrl('http://127.0.0.1:4320/#/pdv', {
        allowedNavigationOrigin: ALLOWED_ORIGIN,
        modeChooserFilePath: CHOOSER_PATH,
        kind: 'will_navigate',
      }),
    ).toEqual({decision: 'allow_same_origin_app'});
  });

  it('direciona links https:// externos (WhatsApp) para shell.openExternal', () => {
    expect(
      classifyDesktopUrl('https://wa.me/5511999887766?text=Oi', {
        allowedNavigationOrigin: ALLOWED_ORIGIN,
        modeChooserFilePath: CHOOSER_PATH,
        kind: 'set_window_open',
      }),
    ).toEqual({
      decision: 'open_external',
      url: 'https://wa.me/5511999887766?text=Oi',
    });

    expect(
      classifyDesktopUrl('https://api.whatsapp.com/send?phone=5511999887766', {
        allowedNavigationOrigin: ALLOWED_ORIGIN,
        modeChooserFilePath: CHOOSER_PATH,
        kind: 'will_redirect',
      }),
    ).toEqual({
      decision: 'open_external',
      url: 'https://api.whatsapp.com/send?phone=5511999887766',
    });
  });

  it('nega esquemas perigosos, blobs de outra origem, file:// fora do mode-chooser e http:// externo', () => {
    for (const blocked of [
      'javascript:alert(1)',
      'data:text/html,<script>alert(1)</script>',
      'blob:https://evil.com/abc',
      'http://evil.com/phishing',
      'file:///etc/passwd',
      CHOOSER_URL, // chooser nunca abre via window.open
    ]) {
      const res = classifyDesktopUrl(blocked, {
        allowedNavigationOrigin: ALLOWED_ORIGIN,
        modeChooserFilePath: CHOOSER_PATH,
        kind: 'set_window_open',
      });
      expect(res.decision).toBe('deny');
    }

    // Mas will-navigate para o arquivo exato do mode-chooser.html é permitido
    expect(
      classifyDesktopUrl(CHOOSER_URL, {
        allowedNavigationOrigin: null,
        modeChooserFilePath: CHOOSER_PATH,
        kind: 'will_navigate',
      }),
    ).toEqual({decision: 'allow_chooser'});
  });
});
