import {app, BrowserWindow, dialog, ipcMain, Menu} from 'electron';
import {spawn, type ChildProcess} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {sanitizeDiagnosticText, SYSTEM_CONSTANTS, type HealthResponse} from '@zinc/shared';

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

function getDesktopLogPath(): string {
  const logsDir = path.join(resolveUserDataDir(), 'logs');
  fs.mkdirSync(logsDir, {recursive: true});
  return path.join(logsDir, 'zinc-desktop.log');
}

function appendDesktopLog(
  level: 'info' | 'warn' | 'error',
  event: string,
  message: string,
  stack?: string,
): void {
  try {
    const filePath = getDesktopLogPath();
    if (fs.existsSync(filePath) && fs.statSync(filePath).size > 1024 * 1024) {
      const backup = `${filePath}.1`;
      if (fs.existsSync(backup)) fs.unlinkSync(backup);
      fs.renameSync(filePath, backup);
    }
    const line = JSON.stringify({
      ts: new Date().toISOString(),
      level,
      event,
      message: sanitizeDiagnosticText(message, 1200),
      ...(stack ? {stack: sanitizeDiagnosticText(stack, 3000)} : {}),
    });
    fs.appendFileSync(filePath, `${line}\n`, 'utf8');
  } catch {
    // Nunca interromper processo desktop por erro em arquivo de log
  }
}

function readRecentDesktopLogs(limit = 20): string[] {
  try {
    const filePath = getDesktopLogPath();
    if (!fs.existsSync(filePath)) return [];
    const lines = fs
      .readFileSync(filePath, 'utf8')
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    return lines.slice(-limit).map((l) => sanitizeDiagnosticText(l, 400));
  } catch {
    return [];
  }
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
    const msg = String(chunk).trim();
    console.log(`[server] ${msg}`);
    appendDesktopLog('info', 'embedded_server_stdout', msg);
  });

  serverProcess.stderr?.on('data', (chunk) => {
    const msg = String(chunk).trim();
    console.error(`[server-err] ${msg}`);
    appendDesktopLog('error', 'embedded_server_stderr', msg);
  });

  serverProcess.on('exit', (code) => {
    appendDesktopLog('warn', 'embedded_server_exit', `Processo do servidor encerrado (código ${code ?? 'n/a'}).`);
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

let allowedNavigationOrigin: string | null = null;

function normalizeClientUrl(address: string): string | null {
  const cleaned = address.trim().replace(/\/+$/, '');
  if (!cleaned) return null;
  const candidate = /^https?:\/\//i.test(cleaned) ? cleaned : `http://${cleaned}`;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    return parsed.toString().replace(/\/+$/, '');
  } catch {
    return null;
  }
}

async function openModeChooser(): Promise<void> {
  if (!mainWindow) return;
  allowedNavigationOrigin = null;
  await mainWindow.loadFile(resolveModeChooserPath());
}

async function launchActiveMode(): Promise<void> {
  if (!mainWindow) return;
  const cfg = readConfig();

  if (cfg.mode === 'server') {
    try {
      const health = await startEmbeddedServer(cfg.port);
      const url = `http://127.0.0.1:${cfg.port}/?firstSetup=${health.hasCompany ? '0' : '1'}`;
      allowedNavigationOrigin = new URL(url).origin;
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
    if (!targetUrl) {
      await openModeChooser();
      return;
    }
    try {
      await checkServerHealth(targetUrl);
      allowedNavigationOrigin = new URL(targetUrl).origin;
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
      allowedNavigationOrigin = new URL(url).origin;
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
    if (!targetUrl) {
      return {ok: false, message: 'Endereço inválido. Use apenas http:// ou https:// com host válido.'};
    }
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
    const targetUrl = normalizeClientUrl(raw);
    if (!targetUrl) {
      return {ok: false, error: 'Informe um endereço IP:porta ou http(s):// válido.'};
    }
    try {
      await checkServerHealth(targetUrl);
      stopEmbeddedServer();
      const current = readConfig();
      saveConfig({...current, mode: 'client', serverAddress: raw});
      allowedNavigationOrigin = new URL(targetUrl).origin;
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

  ipcMain.handle('zinc:get-diagnostic-context', () => {
    const cfg = readConfig();
    return {
      mode: cfg.mode,
      serverAddress: cfg.serverAddress,
      os: `${os.type()} ${os.release()} (${os.arch()})`,
      appVersion: SYSTEM_CONSTANTS.APP_VERSION,
      recentLogs: readRecentDesktopLogs(20),
    };
  });

  ipcMain.handle('zinc:report-error', (_event: unknown, rawPayload: unknown) => {
    const payload = (rawPayload ?? {}) as {message?: string; stack?: string; route?: string};
    appendDesktopLog(
      'error',
      'renderer_reported_error',
      `${payload.route ? `[${payload.route}] ` : ''}${payload.message ?? 'Erro reportado pela interface'}`,
      payload.stack,
    );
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

  mainWindow.webContents.setWindowOpenHandler(() => ({action: 'deny'}));

  mainWindow.webContents.on('will-navigate', (event, targetUrl) => {
    try {
      const parsed = new URL(targetUrl);
      const isAllowedOrigin = allowedNavigationOrigin !== null && parsed.origin === allowedNavigationOrigin;
      const isChooserFile =
        parsed.protocol === 'file:' &&
        path.resolve(decodeURIComponent(parsed.pathname)) === path.resolve(resolveModeChooserPath());
      if (!isAllowedOrigin && !isChooserFile) {
        event.preventDefault();
        appendDesktopLog('warn', 'blocked_navigation', `Navegação externa bloqueada: ${targetUrl}`);
      }
    } catch {
      event.preventDefault();
    }
  });

  mainWindow.webContents.on('render-process-gone', (_event, details) => {
    const reason = JSON.stringify(details ?? {});
    appendDesktopLog('error', 'render_process_gone', `Renderer encerrado inesperadamente: ${reason}`);
  });

  mainWindow.webContents.on(
    'did-fail-load',
    (_event, errorCode, errorDescription, validatedURL) => {
      appendDesktopLog(
        'error',
        'did_fail_load',
        `Falha ao carregar tela (${errorCode}): ${errorDescription} em ${validatedURL}`,
      );
    },
  );

  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  await launchActiveMode();
}

process.on('uncaughtException', (error) => {
  appendDesktopLog('error', 'desktop_uncaught_exception', error.message, error.stack);
});

process.on('unhandledRejection', (reason) => {
  const err = reason instanceof Error ? reason : new Error(String(reason));
  appendDesktopLog('error', 'desktop_unhandled_rejection', err.message, err.stack);
});

app.whenReady().then(async () => {
  appendDesktopLog('info', 'desktop_ready', `Aplicativo Desktop iniciado (${process.platform}).`);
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
