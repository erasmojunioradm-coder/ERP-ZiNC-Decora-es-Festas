declare module 'electron' {
  export interface BrowserWindowConstructorOptions {
    width?: number;
    height?: number;
    minWidth?: number;
    minHeight?: number;
    title?: string;
    icon?: string;
    backgroundColor?: string;
    autoHideMenuBar?: boolean;
    webPreferences?: {
      preload?: string;
      contextIsolation?: boolean;
      nodeIntegration?: boolean;
      sandbox?: boolean;
    };
  }

  export class BrowserWindow {
    constructor(options?: BrowserWindowConstructorOptions);
    static getAllWindows(): BrowserWindow[];
    loadURL(url: string): Promise<void>;
    loadFile(filePath: string): Promise<void>;
    close(): void;
    on(event: string, listener: (...args: unknown[]) => void): this;
    webContents: {
      send(channel: string, ...args: unknown[]): void;
      openDevTools(): void;
      setWindowOpenHandler(
        handler: (details: {url: string}) => {action: 'allow' | 'deny'},
      ): void;
      on(
        event: 'will-navigate',
        listener: (event: {preventDefault(): void}, url: string) => void,
      ): void;
      on(event: string, listener: (...args: unknown[]) => void): void;
    };
  }

  export const app: {
    isPackaged: boolean;
    whenReady(): Promise<void>;
    quit(): void;
    getPath(name: 'userData' | 'appData' | 'home' | 'logs'): string;
    on(event: string, listener: (...args: unknown[]) => void): void;
  };

  export const ipcMain: {
    handle(
      channel: string,
      listener: (event: unknown, ...args: unknown[]) => unknown,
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
