import fs from 'node:fs';
import path from 'node:path';
import {
  sanitizeDiagnosticData,
  sanitizeDiagnosticText,
  toUTCISO,
} from '@zinc/shared';

const LOG_FILE_NAME = 'zinc-server.log';
const MAX_LOG_SIZE_BYTES = 2 * 1024 * 1024; // 2 MB por arquivo
const MAX_ROTATED_FILES = 5;

export interface ServerLogEntry {
  ts: string;
  level: 'info' | 'warn' | 'error';
  event: string;
  requestId?: string;
  method?: string;
  path?: string;
  statusCode?: number;
  durationMs?: number;
  code?: string;
  message: string;
  stack?: string;
  actorName?: string;
  meta?: unknown;
}

function rotateIfNeeded(logFilePath: string): void {
  try {
    if (!fs.existsSync(logFilePath)) return;
    const stats = fs.statSync(logFilePath);
    if (stats.size < MAX_LOG_SIZE_BYTES) return;

    for (let i = MAX_ROTATED_FILES - 1; i >= 1; i--) {
      const src = `${logFilePath}.${i}`;
      const dst = `${logFilePath}.${i + 1}`;
      if (fs.existsSync(src)) {
        if (i === MAX_ROTATED_FILES - 1) {
          fs.unlinkSync(src);
        } else {
          fs.renameSync(src, dst);
        }
      }
    }
    fs.renameSync(logFilePath, `${logFilePath}.1`);
  } catch {
    // Nunca derrubar o servidor por falha de rotação de log
  }
}

export function getServerLogFilePath(logsDir: string): string {
  return path.join(logsDir, LOG_FILE_NAME);
}

export function appendServerLog(logsDir: string, entry: Omit<ServerLogEntry, 'ts'>): void {
  try {
    fs.mkdirSync(logsDir, {recursive: true});
    const logFilePath = getServerLogFilePath(logsDir);
    rotateIfNeeded(logFilePath);

    const sanitizedEntry: ServerLogEntry = {
      ts: toUTCISO(new Date()),
      level: entry.level,
      event: entry.event,
      ...(entry.requestId ? {requestId: entry.requestId} : {}),
      ...(entry.method ? {method: entry.method} : {}),
      ...(entry.path ? {path: sanitizeDiagnosticText(entry.path, 300)} : {}),
      ...(typeof entry.statusCode === 'number' ? {statusCode: entry.statusCode} : {}),
      ...(typeof entry.durationMs === 'number' ? {durationMs: entry.durationMs} : {}),
      ...(entry.code ? {code: entry.code} : {}),
      message: sanitizeDiagnosticText(entry.message, 1500),
      ...(entry.stack ? {stack: sanitizeDiagnosticText(entry.stack, 4000)} : {}),
      ...(entry.actorName ? {actorName: sanitizeDiagnosticText(entry.actorName, 80)} : {}),
      ...(entry.meta !== undefined ? {meta: sanitizeDiagnosticData(entry.meta)} : {}),
    };

    fs.appendFileSync(logFilePath, `${JSON.stringify(sanitizedEntry)}\n`, 'utf8');
  } catch {
    // Falha de disco em log não deve interromper o atendimento da loja
  }
}

export function readRecentServerLogLines(
  logsDir: string,
  options: {limit?: number; requestId?: string} = {},
): string[] {
  const limit = Math.min(200, Math.max(1, options.limit ?? 30));
  const logFilePath = getServerLogFilePath(logsDir);
  if (!fs.existsSync(logFilePath)) return [];

  try {
    const content = fs.readFileSync(logFilePath, 'utf8');
    const allLines = content
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);

    if (options.requestId) {
      const idx = allLines.findIndex((line) => line.includes(options.requestId!));
      if (idx >= 0) {
        const start = Math.max(0, idx - 12);
        const end = Math.min(allLines.length, idx + 8);
        return allLines.slice(start, end).map((line) => sanitizeDiagnosticText(line, 500));
      }
    }

    return allLines.slice(-limit).map((line) => sanitizeDiagnosticText(line, 500));
  } catch {
    return [];
  }
}

export function exportSanitizedServerLogs(logsDir: string, maxLines = 1000): string {
  const lines = readRecentServerLogLines(logsDir, {limit: maxLines});
  return lines.join('\n');
}
