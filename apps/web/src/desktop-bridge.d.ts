export interface DesktopModeConfig {
  mode: 'server' | 'client' | null;
  serverAddress: string;
  port: number;
  localOnly?: boolean;
}

export interface DesktopDiagnosticContext {
  mode: 'server' | 'client' | null;
  serverAddress: string;
  os: string;
  appVersion: string;
  recentLogs: string[];
}

export interface ZincDesktopBridge {
  isElectron: boolean;
  platform: string;
  getConfig: () => Promise<DesktopModeConfig>;
  setServerMode: (options?: {localOnly?: boolean}) => Promise<{ok: boolean; url: string; error?: string}>;
  testClientConnection: (address: string) => Promise<{
    ok: boolean;
    message: string;
    health?: unknown;
  }>;
  setClientMode: (address: string) => Promise<{ok: boolean; url?: string; error?: string}>;
  resetMode: () => Promise<void>;
  getDiagnosticContext: () => Promise<DesktopDiagnosticContext>;
  reportError: (payload: {message: string; stack?: string; route?: string}) => Promise<void>;
}

declare global {
  interface Window {
    zincDesktop?: ZincDesktopBridge;
  }
}

export {};
