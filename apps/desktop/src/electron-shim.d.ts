declare module 'electron' {
  export interface WebPreferences {
    preload?: string;
    contextIsolation?: boolean;
    nodeIntegration?: boolean;
    sandbox?: boolean;
    session?: ElectronSession;
  }

  export interface BrowserWindowConstructorOptions {
    width?: number;
    height?: number;
    minWidth?: number;
    minHeight?: number;
    title?: string;
    icon?: string;
    backgroundColor?: string;
    autoHideMenuBar?: boolean;
    webPreferences?: WebPreferences;
  }

  export interface ElectronSession {
    cookies?: unknown;
  }

  export interface WindowOpenHandlerDetails {
    url: string;
  }

  export type WindowOpenHandlerResponse =
    | {action: 'deny'}
    | {action: 'allow'; overrideBrowserWindowOptions?: BrowserWindowConstructorOptions};

  export class BrowserWindow {
    constructor(options?: BrowserWindowConstructorOptions);
    static getAllWindows(): BrowserWindow[];
    loadURL(url: string): Promise<void>;
    loadFile(filePath: string): Promise<void>;
    isMinimized(): boolean;
    restore(): void;
    focus(): void;
    close(): void;
    on(event: string, listener: (...args: unknown[]) => void): this;
    webContents: {
      session: ElectronSession;
      send(channel: string, ...args: unknown[]): void;
      openDevTools(): void;
      setWindowOpenHandler(
        handler: (details: WindowOpenHandlerDetails) => WindowOpenHandlerResponse,
      ): void;
      on(
        event: 'will-navigate' | 'will-redirect',
        listener: (event: {preventDefault(): void}, url: string) => void,
      ): void;
      on(
        event: 'did-create-window',
        listener: (window: BrowserWindow, details: {url: string}) => void,
      ): void;
      on(event: string, listener: (...args: unknown[]) => void): void;
    };
  }

  export interface IpcMainInvokeEvent {
    senderFrame?: {url?: string} | null;
    sender?: {getURL(): string};
  }

  export const app: {
    isPackaged: boolean;
    whenReady(): Promise<void>;
    requestSingleInstanceLock(): boolean;
    quit(): void;
    getPath(name: 'userData' | 'appData' | 'home' | 'logs'): string;
    on(event: string, listener: (...args: unknown[]) => void): void;
  };

  export const ipcMain: {
    handle(
      channel: string,
      listener: (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown,
    ): void;
  };

  export const ipcRenderer: {
    invoke(channel: string, ...args: unknown[]): Promise<unknown>;
  };

  export const contextBridge: {
    exposeInMainWorld(apiKey: string, api: unknown): void;
  };

  export const dialog: {
    showErrorBox(title: string, content: string): void;
    showMessageBox(
      options: {
        type?: 'none' | 'info' | 'error' | 'question' | 'warning';
        title?: string;
        message: string;
        detail?: string;
        buttons?: string[];
      },
    ): Promise<{response: number}>;
  };

  export const Menu: {
    buildFromTemplate(template: Array<Record<string, unknown>>): unknown;
    setApplicationMenu(menu: unknown): void;
  };

  export const shell: {
    openExternal(url: string): Promise<void>;
  };
}
