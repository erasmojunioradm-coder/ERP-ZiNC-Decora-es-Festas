import {ErrorCode} from '@zinc/shared';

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

  constructor(params: {code: string; message: string; status: number; requestId?: string}) {
    super(params.message);
    this.name = 'ApiClientError';
    this.code = params.code;
    this.status = params.status;
    this.requestId = params.requestId;
  }
}

export async function apiFetch<T>(
  path: string,
  options: Omit<RequestInit, 'body'> & {body?: unknown} = {},
): Promise<T> {
  const headers = new Headers(options.headers);
  headers.set('X-Requested-With', 'ZiNC-Web');

  if (options.body !== undefined && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (memorySessionToken && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${memorySessionToken}`);
  }

  const response = await fetch(path, {
    ...options,
    headers,
    credentials: 'include',
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });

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
    const errObj = (parsed as {error?: {code?: string; message?: string; requestId?: string}} | null)
      ?.error;
    throw new ApiClientError({
      code: errObj?.code ?? ErrorCode.INTERNAL_ERROR,
      message:
        errObj?.message ?? `Erro na comunicação com o servidor (HTTP ${response.status}).`,
      status: response.status,
      requestId: errObj?.requestId,
    });
  }

  return parsed as T;
}
