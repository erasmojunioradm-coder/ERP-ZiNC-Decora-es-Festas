import {app, BrowserWindow, dialog, ipcMain, Menu, shell} from 'electron';
import {spawn, type ChildProcess} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {sanitizeDiagnosticText, SYSTEM_CONSTANTS, type HealthResponse} from '@zinc/shared';
import {assertTrustedSender, buildEmbeddedServerEnv} from './ipc-security.js';
import {classifyDesktopUrl} from './window-policy.js';

interface DesktopConfig {
  mode: 'server' | 'client' | null;
  serverAddress: string;
  port: number;
  localOnly: boolean;
}

const __dirname = path.dirname(fileURLToPath(import.meta.url));
let mainWindow: BrowserWindow | null = null;
let serverProcess: ChildProcess | null = null;
let allowedNavigationOrigin: string | null = null;
let isStoppingServerManually = false;
let isAppQuitting = false;
let isHandlingServerCrash = false;
const serverRestartTimestamps: number[] = [];

const SERVER_CRASH_WINDOW_MS = 5 * 60 * 1000;
const MAX_SERVER_AUTO_RESTARTS = 3;

class WrongPortServiceError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'WrongPortServiceError';
  }
}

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
      localOnly: false,
    };
  }
  try {
    const raw = JSON.parse(fs.readFileSync(filePath, 'utf8')) as Partial<DesktopConfig>;
    return {
      mode: raw.mode === 'server' || raw.mode === 'client' ? raw.mode : null,
      serverAddress: raw.serverAddress || `127.0.0.1:${SYSTEM_CONSTANTS.DEFAULT_PORT}`,
      port: typeof raw.port === 'number' ? raw.port : SYSTEM_CONSTANTS.DEFAULT_PORT,
      localOnly: Boolean(raw.localOnly),
    };
  } catch {
    return {
      mode: null,
      serverAddress: `127.0.0.1:${SYSTEM_CONSTANTS.DEFAULT_PORT}`,
      port: SYSTEM_CONSTANTS.DEFAULT_PORT,
      localOnly: false,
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
      if (health.service !== 'zinc-server') {
        throw new WrongPortServiceError(
          `A porta ${port} já está ocupada por outro programa (${health.service || 'serviço desconhecido'}) que não é o servidor da ZiNC Decorações & Festas. Encerre o outro aplicativo ou altere ZINC_PORT.`,
        );
      }
      if (health.ok) return health;
    } catch (err) {
      if (err instanceof WrongPortServiceError) {
        throw err;
      }
      // Aguardar servidor iniciar
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error('O servidor local demorou demais para responder.');
}

async function handleUnexpectedServerExit(code: number | null, signal: string | null): Promise<void> {
  if (isStoppingServerManually || isAppQuitting || isHandlingServerCrash) {
    return;
  }
  const cfg = readConfig();
  if (cfg.mode !== 'server') {
    return;
  }

  isHandlingServerCrash = true;
  try {
    const now = Date.now();
    while (
      serverRestartTimestamps.length > 0 &&
      now - serverRestartTimestamps[0]! > SERVER_CRASH_WINDOW_MS
    ) {
      serverRestartTimestamps.shift();
    }

    if (serverRestartTimestamps.length < MAX_SERVER_AUTO_RESTARTS) {
      serverRestartTimestamps.push(now);
      const attemptNum = serverRestartTimestamps.length;
      appendDesktopLog(
        'warn',
        'embedded_server_auto_restart',
        `Servidor embutido encerrou inesperadamente (código ${code ?? 'n/a'}, sinal ${signal ?? 'n/a'}). Tentativa automática ${attemptNum}/${MAX_SERVER_AUTO_RESTARTS}.`,
      );
      await new Promise((resolve) => setTimeout(resolve, 800));
      try {
        const health = await startEmbeddedServer(cfg.port, cfg.localOnly);
        if (mainWindow) {
          const url = `http://127.0.0.1:${cfg.port}/?firstSetup=${health.hasCompany ? '0' : '1'}`;
          allowedNavigationOrigin = new URL(url).origin;
          await mainWindow.loadURL(url);
        }
        return;
      } catch (restartErr) {
        const errMsg = restartErr instanceof Error ? restartErr.message : String(restartErr);
        appendDesktopLog('error', 'embedded_server_auto_restart_failed', errMsg);
      }
    }

    const choice = await dialog.showMessageBox({
      type: 'error',
      title: 'Servidor local interrompido',
      message: 'O servidor interno da ZiNC Decorações & Festas parou de funcionar.',
      detail: `Código de saída: ${code ?? 'desconhecido'}. Você pode tentar reiniciar o servidor manualmente agora ou trocar o modo deste computador.`,
      buttons: ['Reiniciar servidor agora', 'Trocar modo (Servidor / Cliente)', 'Fechar aplicativo'],
    });

    if (choice.response === 0) {
      serverRestartTimestamps.length = 0;
      await launchActiveMode();
    } else if (choice.response === 1) {
      stopEmbeddedServer();
      saveConfig({...cfg, mode: null});
      await openModeChooser();
    } else {
      app.quit();
    }
  } finally {
    isHandlingServerCrash = false;
  }
}

async function startEmbeddedServer(port: number, localOnly = false): Promise<HealthResponse> {
  if (serverProcess) {
    return waitForLocalServer(port);
  }

  const dataDir = resolveUserDataDir();
  const {entry, staticDir} = resolveServerPaths();

  if (!fs.existsSync(entry)) {
    throw new Error(`Arquivo do servidor não encontrado: ${entry}`);
  }

  // Verificar antes de subir se a porta já está respondendo outro serviço
  try {
    const existing = await checkServerHealth(`http://127.0.0.1:${port}`);
    if (existing.service !== 'zinc-server') {
      throw new WrongPortServiceError(
        `A porta ${port} já está ocupada por outro programa que não é o servidor da ZiNC Decorações & Festas. Encerre o outro aplicativo ou altere ZINC_PORT.`,
      );
    }
  } catch (err) {
    if (err instanceof WrongPortServiceError) {
      throw err;
    }
    // Porta livre para subir o servidor embutido
  }

  isStoppingServerManually = false;
  const bindHost = localOnly ? '127.0.0.1' : '0.0.0.0';
  const childEnv = buildEmbeddedServerEnv({
    baseEnv: process.env,
    port,
    host: bindHost,
    dataDir,
    staticDir,
  });

  const child = spawn(process.execPath, [entry], {
    env: childEnv,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  serverProcess = child;

  child.stdout?.on('data', (chunk) => {
    const msg = String(chunk).trim();
    console.log(`[server] ${msg}`);
    appendDesktopLog('info', 'embedded_server_stdout', msg);
  });

  child.stderr?.on('data', (chunk) => {
    const msg = String(chunk).trim();
    console.error(`[server-err] ${msg}`);
    appendDesktopLog('error', 'embedded_server_stderr', msg);
  });

  child.on('exit', (code, signal) => {
    appendDesktopLog(
      'warn',
      'embedded_server_exit',
      `Processo do servidor encerrado (código ${code ?? 'n/a'}, sinal ${signal ?? 'n/a'}).`,
    );
    if (serverProcess === child) {
      serverProcess = null;
    }
    void handleUnexpectedServerExit(code, signal);
  });

  return waitForLocalServer(port);
}

function stopEmbeddedServer(): void {
  if (serverProcess) {
    isStoppingServerManually = true;
    serverProcess.kill();
    serverProcess = null;
  }
}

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
      const health = await startEmbeddedServer(cfg.port, cfg.localOnly);
      const url = `http://127.0.0.1:${cfg.port}/?firstSetup=${health.hasCompany ? '0' : '1'}`;
      allowedNavigationOrigin = new URL(url).origin;
      await mainWindow.loadURL(url);
    } catch (error) {
      stopEmbeddedServer();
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
      const health = await checkServerHealth(targetUrl);
      if (health.service !== 'zinc-server') {
        throw new WrongPortServiceError(
          'O endereço respondeu, mas não é um servidor da ZiNC Decorações & Festas.',
        );
      }
      allowedNavigationOrigin = new URL(targetUrl).origin;
      await mainWindow.loadURL(targetUrl);
    } catch (err) {
      const detailMsg =
        err instanceof WrongPortServiceError
          ? err.message
          : 'Deseja tentar novamente ou escolher outro modo/endereço?';
      const choice = await dialog.showMessageBox({
        type: 'warning',
        title: 'Servidor não encontrado',
        message: `Não foi possível conectar ao servidor em ${cfg.serverAddress}.`,
        detail: detailMsg,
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

function attachChildWindowSecurity(childWindow: BrowserWindow): void {
  const modeChooserPath = resolveModeChooserPath();

  // Janela filha de PDF/visualização nunca abre novas janelas
  childWindow.webContents.setWindowOpenHandler((details) => {
    const decision = classifyDesktopUrl(details.url, {
      allowedNavigationOrigin,
      modeChooserFilePath: modeChooserPath,
      kind: 'set_window_open',
    });
    if (decision.decision === 'open_external') {
      void shell.openExternal(decision.url);
    }
    return {action: 'deny'};
  });

  const guardChildNav = (event: {preventDefault(): void}, url: string, kind: 'will_navigate' | 'will_redirect') => {
    const decision = classifyDesktopUrl(url, {
      allowedNavigationOrigin,
      modeChooserFilePath: modeChooserPath,
      kind,
    });
    if (decision.decision === 'allow_same_origin_app') {
      return;
    }
    if (decision.decision === 'open_external') {
      event.preventDefault();
      void shell.openExternal(decision.url);
      return;
    }
    event.preventDefault();
    appendDesktopLog(
      'warn',
      'blocked_child_navigation',
      `Navegação bloqueada na janela auxiliar (${kind}): ${url}`,
    );
  };

  childWindow.webContents.on('will-navigate', (event, targetUrl) =>
    guardChildNav(event, targetUrl, 'will_navigate'),
  );
  childWindow.webContents.on('will-redirect', (event, targetUrl) =>
    guardChildNav(event, targetUrl, 'will_redirect'),
  );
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

function getIpcSenderContext() {
  return {
    allowedNavigationOrigin,
    modeChooserFilePath: resolveModeChooserPath(),
  };
}

function registerIpcHandlers(): void {
  ipcMain.handle('zinc:get-config', (event) => {
    assertTrustedSender(event, 'chooser_or_app', getIpcSenderContext(), 'zinc:get-config');
    return readConfig();
  });

  ipcMain.handle('zinc:set-server-mode', async (event, rawOptions: unknown) => {
    assertTrustedSender(event, 'chooser_only', getIpcSenderContext(), 'zinc:set-server-mode');
    const options =
      rawOptions && typeof rawOptions === 'object' ? (rawOptions as {localOnly?: unknown}) : {};
    const localOnly = options.localOnly === true;

    try {
      const current = readConfig();
      if (serverProcess && current.localOnly !== localOnly) {
        stopEmbeddedServer();
      }
      const next: DesktopConfig = {...current, mode: 'server', localOnly};
      saveConfig(next);
      const health = await startEmbeddedServer(next.port, localOnly);
      const url = `http://127.0.0.1:${next.port}/?firstSetup=${health.hasCompany ? '0' : '1'}`;
      allowedNavigationOrigin = new URL(url).origin;
      if (mainWindow) {
        await mainWindow.loadURL(url);
      }
      return {ok: true, url};
    } catch (error) {
      stopEmbeddedServer();
      return {
        ok: false,
        url: '',
        error: error instanceof Error ? error.message : 'Falha ao iniciar servidor local.',
      };
    }
  });

  ipcMain.handle('zinc:test-client-connection', async (event, address: unknown) => {
    assertTrustedSender(
      event,
      'chooser_only',
      getIpcSenderContext(),
      'zinc:test-client-connection',
    );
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

  ipcMain.handle('zinc:set-client-mode', async (event, address: unknown) => {
    assertTrustedSender(event, 'chooser_only', getIpcSenderContext(), 'zinc:set-client-mode');
    const raw = typeof address === 'string' ? address.trim() : '';
    const targetUrl = normalizeClientUrl(raw);
    if (!targetUrl) {
      return {ok: false, error: 'Informe um endereço IP:porta ou http(s):// válido.'};
    }
    try {
      const health = await checkServerHealth(targetUrl);
      if (health.service !== 'zinc-server') {
        return {
          ok: false,
          error: 'O endereço respondeu, mas não é um servidor da ZiNC Decorações & Festas.',
        };
      }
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

  ipcMain.handle('zinc:reset-mode', async (event) => {
    assertTrustedSender(event, 'chooser_or_app', getIpcSenderContext(), 'zinc:reset-mode');
    stopEmbeddedServer();
    const current = readConfig();
    saveConfig({...current, mode: null});
    await openModeChooser();
  });

  ipcMain.handle('zinc:get-diagnostic-context', (event) => {
    assertTrustedSender(
      event,
      'chooser_or_app',
      getIpcSenderContext(),
      'zinc:get-diagnostic-context',
    );
    const cfg = readConfig();
    return {
      mode: cfg.mode,
      serverAddress: cfg.serverAddress,
      os: `${os.type()} ${os.release()} (${os.arch()})`,
      appVersion: SYSTEM_CONSTANTS.APP_VERSION,
      recentLogs: readRecentDesktopLogs(20),
    };
  });

  ipcMain.handle('zinc:report-error', (event, rawPayload: unknown) => {
    assertTrustedSender(event, 'chooser_or_app', getIpcSenderContext(), 'zinc:report-error');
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
      sandbox: true,
    },
  });

  const modeChooserPath = resolveModeChooserPath();

  mainWindow.webContents.setWindowOpenHandler((details) => {
    const decision = classifyDesktopUrl(details.url, {
      allowedNavigationOrigin,
      modeChooserFilePath: modeChooserPath,
      kind: 'set_window_open',
    });

    if (decision.decision === 'allow_child_window') {
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          width: 1040,
          height: 780,
          minWidth: 720,
          minHeight: 540,
          title: SYSTEM_CONSTANTS.APP_NAME,
          backgroundColor: '#ffffff',
          autoHideMenuBar: true,
          webPreferences: {
            preload: undefined,
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: true,
            session: mainWindow?.webContents.session,
          },
        },
      };
    }

    if (decision.decision === 'open_external') {
      void shell.openExternal(decision.url);
      return {action: 'deny'};
    }

    appendDesktopLog(
      'warn',
      'blocked_window_open',
      `Abertura de janela bloqueada (${decision.decision === 'deny' ? decision.reason : 'não permitida'}): ${details.url}`,
    );
    return {action: 'deny'};
  });

  mainWindow.webContents.on('did-create-window', (childWindow) => {
    attachChildWindowSecurity(childWindow);
  });

  const guardMainNavigation = (
    event: {preventDefault(): void},
    targetUrl: string,
    kind: 'will_navigate' | 'will_redirect',
  ) => {
    const decision = classifyDesktopUrl(targetUrl, {
      allowedNavigationOrigin,
      modeChooserFilePath: modeChooserPath,
      kind,
    });
    if (decision.decision === 'allow_chooser' || decision.decision === 'allow_same_origin_app') {
      return;
    }
    if (decision.decision === 'open_external') {
      event.preventDefault();
      void shell.openExternal(decision.url);
      return;
    }
    event.preventDefault();
    appendDesktopLog(
      'warn',
      'blocked_navigation',
      `Navegação externa bloqueada (${kind}): ${targetUrl}`,
    );
  };

  mainWindow.webContents.on('will-navigate', (event, targetUrl) =>
    guardMainNavigation(event, targetUrl, 'will_navigate'),
  );

  mainWindow.webContents.on('will-redirect', (event, targetUrl) =>
    guardMainNavigation(event, targetUrl, 'will_redirect'),
  );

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

const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) {
        mainWindow.restore();
      }
      mainWindow.focus();
    }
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
}

app.on('window-all-closed', () => {
  isAppQuitting = true;
  stopEmbeddedServer();
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

app.on('before-quit', () => {
  isAppQuitting = true;
  stopEmbeddedServer();
});
