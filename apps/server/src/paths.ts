import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {SYSTEM_CONSTANTS} from '@zinc/shared';

export interface DataPaths {
  rootDir: string;
  dbDir: string;
  dbFile: string;
  attachmentsDir: string;
  logsDir: string;
  backupsDir: string;
  setupTokenFile: string;
}

export function resolveDefaultDataDir(): string {
  if (process.env.ZINC_DATA_DIR && process.env.ZINC_DATA_DIR.trim() !== '') {
    return path.resolve(process.env.ZINC_DATA_DIR.trim());
  }

  if (process.platform === 'win32') {
    const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
    return path.join(appData, SYSTEM_CONSTANTS.DATA_DIR_NAME);
  }

  if (process.platform === 'darwin') {
    return path.join(os.homedir(), 'Library', 'Application Support', SYSTEM_CONSTANTS.DATA_DIR_NAME);
  }

  const xdgData = process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share');
  return path.join(xdgData, SYSTEM_CONSTANTS.DATA_DIR_NAME);
}

export function ensureDataPaths(customDir?: string): DataPaths {
  const rootDir = customDir ? path.resolve(customDir) : resolveDefaultDataDir();
  const dbDir = path.join(rootDir, 'db');
  const dbFile = path.join(dbDir, 'zinc.db');
  const attachmentsDir = path.join(rootDir, 'attachments');
  const logsDir = path.join(rootDir, 'logs');
  const backupsDir = path.join(rootDir, 'backups');
  const setupTokenFile = path.join(rootDir, '.zinc-setup.token');

  for (const dir of [rootDir, dbDir, attachmentsDir, logsDir, backupsDir]) {
    fs.mkdirSync(dir, {recursive: true});
  }

  return {
    rootDir,
    dbDir,
    dbFile,
    attachmentsDir,
    logsDir,
    backupsDir,
    setupTokenFile,
  };
}

export function resolveServerPort(): number {
  const raw = process.env.ZINC_PORT;
  if (!raw) return SYSTEM_CONSTANTS.DEFAULT_PORT;
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 65535) {
    return SYSTEM_CONSTANTS.DEFAULT_PORT;
  }
  return parsed;
}
