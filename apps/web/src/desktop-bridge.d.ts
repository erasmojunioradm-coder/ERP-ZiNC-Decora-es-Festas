export interface DesktopModeConfig {
  mode: 'server' | 'client' | null;
  serverAddress: string;
  port: number;
}

export interface ZincDesktopBridge {
  isElectron: boolean;
  platform: string;
  getConfig: () => Promise<DesktopModeConfig>;
  setServerMode: () => Promise<{ok: boolean; url: string; error?: string}>;
  testClientConnection: (address: string) => Promise<{
    ok: boolean;
    message: string;
    health?: unknown;
  }>;
  setClientMode: (address: string) => Promise<{ok: boolean; url?: string; error?: string}>;
  resetMode: () => Promise<void>;
}

declare global {
  interface Window {
    zincDesktop?: ZincDesktopBridge;
  }
}

export {};
