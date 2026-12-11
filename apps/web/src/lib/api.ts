import {ErrorCode} from '@zinc/shared';
import {recordApiEvent} from '../diagnostics/diagnostics-store.js';

let memorySessionToken: string | null = null;

export function setMemorySessionToken(token: string | null): void {
  memorySessionToken = token;
}

export function getMemorySessionToken(): string | null {
  return memorySessionToken;
}

export class ApiClientError extends Error {
  public readonly code: string;
  public readonly status: number;
  public readonly requestId?: string;
  public readonly isNetworkError: boolean;
  public readonly method?: string;
  public readonly path?: string;
  public readonly requestBody?: unknown;
  public readonly details?: unknown;

  constructor(params: {
    code: string;
    message: string;
    status: number;
    requestId?: string;
    isNetworkError?: boolean;
    method?: string;
    path?: string;
    requestBody?: unknown;
    details?: unknown;
  }) {
    super(params.message);
    this.name = 'ApiClientError';
    this.code = params.code;
    this.status = params.status;
    this.requestId = params.requestId;
    this.isNetworkError = Boolean(params.isNetworkError);
    this.method = params.method;
    this.path = params.path;
    this.requestBody = params.requestBody;
    this.details = params.details;
  }
}

export async function apiFetch<T>(
  path: string,
  options: Omit<RequestInit, 'body'> & {body?: unknown} = {},
): Promise<T> {
  const method = (options.method ?? 'GET').toUpperCase();
  const headers = new Headers(options.headers);
  headers.set('X-Requested-With', 'ZiNC-Web');

  if (options.body !== undefined && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (memorySessionToken && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${memorySessionToken}`);
  }

  const startedAt = performance.now();
  let response: Response;
  try {
    response = await fetch(path, {
      ...options,
      method,
      headers,
      credentials: 'include',
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    });
  } catch (err) {
    const durationMs = Math.round(performance.now() - startedAt);
    const networkMsg =
      err instanceof Error
        ? `Servidor inacessível: ${err.message}`
        : 'Não foi possível alcançar o servidor da ZiNC Decorações & Festas.';

    recordApiEvent({
      method,
      path,
      status: 0,
      durationMs,
      ok: false,
      errorCode: ErrorCode.SERVICE_UNAVAILABLE,
      errorMessage: networkMsg,
      requestBody: options.body,
      isNetworkError: true,
    });

    throw new ApiClientError({
      code: ErrorCode.SERVICE_UNAVAILABLE,
      message: 'Servidor inacessível no momento. Verifique se o computador Servidor está ligado e na rede.',
      status: 0,
      isNetworkError: true,
      method,
      path,
      requestBody: options.body,
    });
  }

  const durationMs = Math.round(performance.now() - startedAt);
  const headerReqId = response.headers.get('X-Request-Id') || undefined;

  const text = await response.text();
  let parsed: unknown = null;
  if (text) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = null;
    }
  }

  if (!response.ok) {
    const errObj = (
      parsed as {
        error?: {code?: string; message?: string; requestId?: string; details?: unknown};
      } | null
    )?.error;
    const code = errObj?.code ?? ErrorCode.INTERNAL_ERROR;
    const message =
      errObj?.message ?? `Erro na comunicação com o servidor (HTTP ${response.status}).`;
    const requestId = errObj?.requestId ?? headerReqId;

    recordApiEvent({
      method,
      path,
      status: response.status,
      durationMs,
      requestId,
      ok: false,
      errorCode: code,
      errorMessage: message,
      requestBody: options.body,
      isNetworkError: false,
    });

    throw new ApiClientError({
      code,
      message,
      status: response.status,
      requestId,
      isNetworkError: false,
      method,
      path,
      requestBody: options.body,
      details: errObj?.details,
    });
  }

  recordApiEvent({
    method,
    path,
    status: response.status,
    durationMs,
    requestId: headerReqId,
    ok: true,
  });

  return parsed as T;
}

export async function fetchAuthenticatedFile(
  urlPath: string,
  options: Omit<RequestInit, 'body'> & {body?: unknown} = {},
): Promise<{blob: Blob; filename?: string}> {
  const method = (options.method ?? 'GET').toUpperCase();
  const headers = new Headers(options.headers);
  headers.set('X-Requested-With', 'ZiNC-Web');
  if (options.body !== undefined && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (memorySessionToken && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${memorySessionToken}`);
  }
  const resp = await fetch(urlPath, {
    ...options,
    method,
    credentials: 'include',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  if (!resp.ok) {
    throw new Error(`Falha ao carregar arquivo (HTTP ${resp.status}).`);
  }
  const disp = resp.headers.get('Content-Disposition') ?? '';
  const match = disp.match(/filename="?([^";]+)"?/i);
  return {
    blob: await resp.blob(),
    filename: match?.[1],
  };
}

export async function fetchAuthenticatedBlob(urlPath: string): Promise<Blob> {
  const {blob} = await fetchAuthenticatedFile(urlPath);
  return blob;
}
