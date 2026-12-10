import {app, BrowserWindow, dialog, ipcMain, Menu} from 'electron';
import {spawn, type ChildProcess} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {SYSTEM_CONSTANTS, type HealthResponse} from '@zinc/shared';

interface DesktopConfig {
  mode: 'server' | 'client' | null;
  serverAddress: string;
  port: number;
}

const __dirname = path.dirname(fileURLToPath(import.meta.url));
let mainWindow: BrowserWindow | null = null;
let serverProcess: ChildProcess | null = null;

function getConfigFilePath(): string {
  return path.join(app.getPath('userData'), 'desktop-config.json');
}

function readConfig(): DesktopConfig {
  const filePath = getConfigFilePath();
  if (!fs.existsSync(filePath)) {
    return {
      mode: null,
      serverAddress: `127.0.0.1:${SYSTEM_CONSTANTS.DEFAULT_PORT}`,
      port: SYSTEM_CONSTANTS.DEFAULT_PORT,
    };
  }
  try {
    const raw = JSON.parse(fs.readFileSync(filePath, 'utf8')) as Partial<DesktopConfig>;
    return {
      mode: raw.mode === 'server' || raw.mode === 'client' ? raw.mode : null,
      serverAddress: raw.serverAddress || `127.0.0.1:${SYSTEM_CONSTANTS.DEFAULT_PORT}`,
      port: typeof raw.port === 'number' ? raw.port : SYSTEM_CONSTANTS.DEFAULT_PORT,
    };
  } catch {
    return {
      mode: null,
      serverAddress: `127.0.0.1:${SYSTEM_CONSTANTS.DEFAULT_PORT}`,
      port: SYSTEM_CONSTANTS.DEFAULT_PORT,
    };
  }
}

function saveConfig(config: DesktopConfig): void {
  const filePath = getConfigFilePath();
  fs.mkdirSync(path.dirname(filePath), {recursive: true});
  fs.writeFileSync(filePath, JSON.stringify(config, null, 2), 'utf8');
}

function resolveUserDataDir(): string {
  if (process.platform === 'win32') {
    const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
    return path.join(appData, SYSTEM_CONSTANTS.DATA_DIR_NAME);
  }
  if (process.platform === 'darwin') {
    return path.join(os.homedir(), 'Library', 'Application Support', SYSTEM_CONSTANTS.DATA_DIR_NAME);
  }
  const xdg = process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share');
  return path.join(xdg, SYSTEM_CONSTANTS.DATA_DIR_NAME);
}

function resolveServerPaths(): {entry: string; staticDir: string} {
  if (app.isPackaged) {
    const resourcesRoot = (process as unknown as {resourcesPath: string}).resourcesPath;
    return {
      entry: path.join(resourcesRoot, 'server', 'index.js'),
      staticDir: path.join(resourcesRoot, 'web'),
    };
  }
  const repoRoot = path.resolve(__dirname, '../../..');
  return {
    entry: path.join(repoRoot, 'apps', 'server', 'dist', 'index.js'),
    staticDir: path.join(repoRoot, 'apps', 'web', 'dist'),
  };
}

function resolveModeChooserPath(): string {
  if (app.isPackaged) {
    const resourcesRoot = (process as unknown as {resourcesPath: string}).resourcesPath;
    return path.join(resourcesRoot, 'mode-chooser.html');
  }
  return path.resolve(__dirname, '../src/mode-chooser.html');
}

async function checkServerHealth(baseUrl: string): Promise<HealthResponse> {
  const cleanUrl = baseUrl.replace(/\/+$/, '');
  const response = await fetch(`${cleanUrl}/health`, {
    signal: AbortSignal.timeout(3000),
  });
  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }
  return (await response.json()) as HealthResponse;
}

async function waitForLocalServer(port: number): Promise<HealthResponse> {
  const target = `http://127.0.0.1:${port}`;
  for (let attempt = 0; attempt < 40; attempt++) {
    try {
      const health = await checkServerHealth(target);
      if (health.ok) return health;
    } catch {
      // Aguardar servidor iniciar
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error('O servidor local demorou demais para responder.');
}

async function startEmbeddedServer(port: number): Promise<HealthResponse> {
  if (serverProcess) {
    return waitForLocalServer(port);
  }

  const dataDir = resolveUserDataDir();
  const {entry, staticDir} = resolveServerPaths();

  if (!fs.existsSync(entry)) {
    throw new Error(`Arquivo do servidor não encontrado: ${entry}`);
  }

  serverProcess = spawn(process.execPath, [entry], {
    env: {
      ...process.env,
      ELECTRON_RUN_AS_NODE: '1',
      ZINC_PORT: String(port),
      ZINC_DATA_DIR: dataDir,
      ZINC_STATIC_DIR: staticDir,
      NODE_ENV: 'production',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  serverProcess.stdout?.on('data', (chunk) => {
    console.log(`[server] ${String(chunk).trim()}`);
  });

  serverProcess.stderr?.on('data', (chunk) => {
    console.error(`[server-err] ${String(chunk).trim()}`);
  });

  serverProcess.on('exit', () => {
    serverProcess = null;
  });

  return waitForLocalServer(port);
}

function stopEmbeddedServer(): void {
  if (serverProcess) {
    serverProcess.kill();
    serverProcess = null;
  }
}

function normalizeClientUrl(address: string): string {
  const cleaned = address.trim().replace(/\/+$/, '');
  if (/^https?:\/\//i.test(cleaned)) {
    return cleaned;
  }
  return `http://${cleaned}`;
}

async function openModeChooser(): Promise<void> {
  if (!mainWindow) return;
  await mainWindow.loadFile(resolveModeChooserPath());
}

async function launchActiveMode(): Promise<void> {
  if (!mainWindow) return;
  const cfg = readConfig();

  if (cfg.mode === 'server') {
    try {
      const health = await startEmbeddedServer(cfg.port);
      const url = `http://127.0.0.1:${cfg.port}/?firstSetup=${health.hasCompany ? '0' : '1'}`;
      await mainWindow.loadURL(url);
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Erro desconhecido';
      dialog.showErrorBox('Erro ao iniciar Servidor ZiNC', msg);
      await openModeChooser();
    }
    return;
  }

  if (cfg.mode === 'client') {
    const targetUrl = normalizeClientUrl(cfg.serverAddress);
    try {
      await checkServerHealth(targetUrl);
      await mainWindow.loadURL(targetUrl);
    } catch {
      const choice = await dialog.showMessageBox({
        type: 'warning',
        title: 'Servidor não encontrado',
        message: `Não foi possível conectar ao servidor em ${cfg.serverAddress}.`,
        detail: 'Deseja tentar novamente ou escolher outro modo/endereço?',
        buttons: ['Tentar novamente', 'Trocar configuração'],
      });
      if (choice.response === 0) {
        await launchActiveMode();
      } else {
        await openModeChooser();
      }
    }
    return;
  }

  await openModeChooser();
}

function installDesktopMenu(): void {
  const menu = Menu.buildFromTemplate([
    {
      label: 'ZiNC Decorações & Festas',
      submenu: [
        {
          label: 'Trocar modo (Servidor / Cliente)',
          click: async () => {
            stopEmbeddedServer();
            const current = readConfig();
            saveConfig({...current, mode: null});
            await openModeChooser();
          },
        },
        {type: 'separator'},
        {
          label: 'Sair',
          click: () => app.quit(),
        },
      ],
    },
  ]);
  Menu.setApplicationMenu(menu);
}

function registerIpcHandlers(): void {
  ipcMain.handle('zinc:get-config', () => readConfig());

  ipcMain.handle('zinc:set-server-mode', async () => {
    try {
      const current = readConfig();
      const next: DesktopConfig = {...current, mode: 'server'};
      saveConfig(next);
      const health = await startEmbeddedServer(next.port);
      const url = `http://127.0.0.1:${next.port}/?firstSetup=${health.hasCompany ? '0' : '1'}`;
      if (mainWindow) {
        await mainWindow.loadURL(url);
      }
      return {ok: true, url};
    } catch (error) {
      return {
        ok: false,
        url: '',
        error: error instanceof Error ? error.message : 'Falha ao iniciar servidor local.',
      };
    }
  });

  ipcMain.handle('zinc:test-client-connection', async (_event, address: unknown) => {
    const raw = typeof address === 'string' ? address : '';
    const targetUrl = normalizeClientUrl(raw);
    try {
      const health = await checkServerHealth(targetUrl);
      if (health.service !== 'zinc-server') {
        return {
          ok: false,
          message: 'O endereço respondeu, mas não é um servidor da ZiNC Decorações & Festas.',
        };
      }
      return {
        ok: true,
        message: `Conectado com sucesso à loja ${health.companyName} (versão ${health.version}).`,
        health,
      };
    } catch (error) {
      return {
        ok: false,
        message:
          error instanceof Error
            ? `Não foi possível conectar em ${raw}: ${error.message}`
            : `Não foi possível conectar em ${raw}.`,
      };
    }
  });

  ipcMain.handle('zinc:set-client-mode', async (_event, address: unknown) => {
    const raw = typeof address === 'string' ? address.trim() : '';
    if (!raw) {
      return {ok: false, error: 'Informe o endereço IP:porta do servidor.'};
    }
    const targetUrl = normalizeClientUrl(raw);
    try {
      await checkServerHealth(targetUrl);
      stopEmbeddedServer();
      const current = readConfig();
      saveConfig({...current, mode: 'client', serverAddress: raw});
      if (mainWindow) {
        await mainWindow.loadURL(targetUrl);
      }
      return {ok: true, url: targetUrl};
    } catch (error) {
      return {
        ok: false,
        error:
          error instanceof Error
            ? `Não foi possível conectar ao servidor: ${error.message}`
            : 'Falha ao conectar ao servidor informado.',
      };
    }
  });

  ipcMain.handle('zinc:reset-mode', async () => {
    stopEmbeddedServer();
    const current = readConfig();
    saveConfig({...current, mode: null});
    await openModeChooser();
  });
}

async function createWindow(): Promise<void> {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 840,
    minWidth: 1024,
    minHeight: 700,
    title: SYSTEM_CONSTANTS.APP_NAME,
    backgroundColor: '#f8fafc',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  await launchActiveMode();
}

app.whenReady().then(async () => {
  installDesktopMenu();
  registerIpcHandlers();
  await createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      void createWindow();
    }
  });
});

app.on('window-all-closed', () => {
  stopEmbeddedServer();
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

app.on('before-quit', () => {
  stopEmbeddedServer();
});
