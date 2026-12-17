import path from 'node:path';
import {fileURLToPath} from 'node:url';

export type IpcTrustLevel = 'chooser_only' | 'chooser_or_app';

export interface TrustedSenderContext {
  allowedNavigationOrigin: string | null;
  modeChooserFilePath: string;
}

export interface IpcInvokeEventLike {
  senderFrame?: {url?: string | null} | null;
  sender?: {getURL?: () => string} | null;
}

export function isModeChooserUrl(rawUrl: string, modeChooserFilePath: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'file:') return false;
    const candidate = path.resolve(fileURLToPath(parsed));
    const expected = path.resolve(modeChooserFilePath);
    if (process.platform === 'win32') {
      return candidate.toLowerCase() === expected.toLowerCase();
    }
    return candidate === expected;
  } catch {
    return false;
  }
}

export function isTrustedSenderUrl(
  rawUrl: string | null | undefined,
  level: IpcTrustLevel,
  context: TrustedSenderContext,
): boolean {
  if (!rawUrl || !rawUrl.trim()) {
    return false;
  }

  if (isModeChooserUrl(rawUrl, context.modeChooserFilePath)) {
    return true;
  }

  if (level === 'chooser_only') {
    return false;
  }

  if (!context.allowedNavigationOrigin) {
    return false;
  }

  try {
    const parsed = new URL(rawUrl);
    return (
      (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
      parsed.origin === context.allowedNavigationOrigin
    );
  } catch {
    return false;
  }
}

export function assertTrustedSender(
  event: IpcInvokeEventLike | unknown,
  level: IpcTrustLevel,
  context: TrustedSenderContext,
  channelName: string,
): void {
  const ev = (event ?? {}) as IpcInvokeEventLike;
  const senderUrl = ev.senderFrame?.url ?? null;
  if (!isTrustedSenderUrl(senderUrl, level, context)) {
    throw new Error(
      `Chamada IPC bloqueada em ${channelName}: remetente não autorizado (${senderUrl ?? 'desconhecido'}).`,
    );
  }
}

const SAFE_PASSTHROUGH_OS_ENV_KEYS = [
  'PATH',
  'Path',
  'PATHEXT',
  'SystemRoot',
  'SYSTEMROOT',
  'ComSpec',
  'COMSPEC',
  'WINDIR',
  'windir',
  'APPDATA',
  'LOCALAPPDATA',
  'USERPROFILE',
  'HOME',
  'XDG_DATA_HOME',
  'XDG_CONFIG_HOME',
  'TMPDIR',
  'TEMP',
  'TMP',
  'LANG',
  'LC_ALL',
  'TZ',
  'SSL_CERT_FILE',
  'SSL_CERT_DIR',
  'ZINC_TRUST_PROXY',
  'ZINC_ALLOWED_ORIGINS',
  'ZINC_CREDENTIALS_SECRET',
] as const;

export function buildEmbeddedServerEnv(params: {
  baseEnv: NodeJS.ProcessEnv;
  port: number;
  host: string;
  dataDir: string;
  staticDir: string;
}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const key of SAFE_PASSTHROUGH_OS_ENV_KEYS) {
    const val = params.baseEnv[key];
    if (typeof val === 'string' && val.length > 0) {
      env[key] = val;
    }
  }

  // Variáveis explícitas do servidor embutido empacotado
  env.ELECTRON_RUN_AS_NODE = '1';
  env.NODE_ENV = 'production';
  env.ZINC_PACKAGED = '1';
  env.ZINC_PORT = String(params.port);
  env.ZINC_HOST = params.host;
  env.ZINC_DATA_DIR = params.dataDir;
  env.ZINC_STATIC_DIR = params.staticDir;

  // Garantir explicitamente que variáveis sensíveis/dev nunca vazem para o processo filho
  delete env.APP_URL;
  delete env.GEMINI_API_KEY;
  delete env.NODE_OPTIONS;

  return env;
}
