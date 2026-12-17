import path from 'node:path';
import {fileURLToPath} from 'node:url';

export type WindowNavigationKind = 'set_window_open' | 'will_navigate' | 'will_redirect';

export type DesktopUrlPolicyDecision =
  | {decision: 'allow_chooser'}
  | {decision: 'allow_same_origin_app'}
  | {decision: 'allow_child_window'; url: string}
  | {decision: 'open_external'; url: string}
  | {decision: 'deny'; reason: string};

export interface ClassifyDesktopUrlOptions {
  allowedNavigationOrigin: string | null;
  modeChooserFilePath: string;
  kind: WindowNavigationKind;
}

function isExactChooserFileUrl(parsed: URL, modeChooserFilePath: string): boolean {
  if (parsed.protocol !== 'file:') {
    return false;
  }
  try {
    const candidatePath = path.resolve(fileURLToPath(parsed));
    const expectedPath = path.resolve(modeChooserFilePath);
    if (process.platform === 'win32') {
      return candidatePath.toLowerCase() === expectedPath.toLowerCase();
    }
    return candidatePath === expectedPath;
  } catch {
    return false;
  }
}

function resolveBlobInnerOrigin(parsedBlobUrl: URL): string | null {
  if (parsedBlobUrl.origin && parsedBlobUrl.origin !== 'null') {
    return parsedBlobUrl.origin;
  }
  const inner = parsedBlobUrl.pathname;
  try {
    const innerParsed = new URL(inner);
    if (innerParsed.protocol === 'http:' || innerParsed.protocol === 'https:') {
      return innerParsed.origin;
    }
  } catch {
    // Fallback inválido
  }
  return null;
}

export function classifyDesktopUrl(
  rawUrl: string,
  options: ClassifyDesktopUrlOptions,
): DesktopUrlPolicyDecision {
  const trimmed = (rawUrl ?? '').trim();
  if (!trimmed) {
    return {decision: 'deny', reason: 'URL vazia.'};
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return {decision: 'deny', reason: 'URL malformada.'};
  }

  const allowedOrigin = options.allowedNavigationOrigin;

  if (parsed.protocol === 'file:') {
    if (options.kind !== 'set_window_open' && isExactChooserFileUrl(parsed, options.modeChooserFilePath)) {
      return {decision: 'allow_chooser'};
    }
    return {decision: 'deny', reason: 'Esquema file:// restrito à tela inicial de configuração.'};
  }

  if (parsed.protocol === 'blob:') {
    if (!allowedOrigin) {
      return {decision: 'deny', reason: 'URL blob:// sem origem do servidor autorizada.'};
    }
    const innerOrigin = resolveBlobInnerOrigin(parsed);
    if (innerOrigin === allowedOrigin && options.kind === 'set_window_open') {
      return {decision: 'allow_child_window', url: trimmed};
    }
    return {decision: 'deny', reason: 'URL blob:// fora da origem do servidor ou navegação direta não permitida.'};
  }

  if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
    const isSameOrigin = Boolean(allowedOrigin && parsed.origin === allowedOrigin);
    if (isSameOrigin) {
      if (options.kind === 'set_window_open') {
        return {decision: 'allow_child_window', url: trimmed};
      }
      return {decision: 'allow_same_origin_app'};
    }

    if (parsed.protocol === 'https:') {
      return {decision: 'open_external', url: parsed.toString()};
    }

    return {
      decision: 'deny',
      reason: 'Navegação para URL http:// externa não permitida.',
    };
  }

  return {
    decision: 'deny',
    reason: `Esquema não permitido (${parsed.protocol}).`,
  };
}
