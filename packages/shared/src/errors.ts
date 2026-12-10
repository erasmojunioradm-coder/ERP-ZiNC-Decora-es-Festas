export enum ErrorCode {
  VALIDATION_ERROR = 'VALIDATION_ERROR',
  UNAUTHORIZED = 'UNAUTHORIZED',
  FORBIDDEN = 'FORBIDDEN',
  NOT_FOUND = 'NOT_FOUND',
  CONFLICT = 'CONFLICT',
  ACCOUNT_LOCKED = 'ACCOUNT_LOCKED',
  INVALID_DOCUMENT = 'INVALID_DOCUMENT',
  BUSINESS_RULE_ERROR = 'BUSINESS_RULE_ERROR',
  DATABASE_ERROR = 'DATABASE_ERROR',
  SERVICE_UNAVAILABLE = 'SERVICE_UNAVAILABLE',
  INTERNAL_ERROR = 'INTERNAL_ERROR',
}

export interface ApiErrorPayload {
  code: ErrorCode;
  message: string;
  requestId?: string;
  details?: unknown;
}

export interface ApiErrorResponse {
  error: ApiErrorPayload;
}

export class AppError extends Error {
  public readonly code: ErrorCode;
  public readonly statusCode: number;
  public readonly details?: unknown;
  public readonly requestId?: string;

  constructor(params: {
    code: ErrorCode;
    message: string;
    statusCode?: number;
    details?: unknown;
    requestId?: string;
  }) {
    super(params.message);
    this.name = 'AppError';
    this.code = params.code;
    this.statusCode = params.statusCode ?? AppError.defaultStatusForCode(params.code);
    this.details = params.details;
    this.requestId = params.requestId;
  }

  public static defaultStatusForCode(code: ErrorCode): number {
    switch (code) {
      case ErrorCode.VALIDATION_ERROR:
      case ErrorCode.INVALID_DOCUMENT:
        return 400;
      case ErrorCode.UNAUTHORIZED:
        return 401;
      case ErrorCode.FORBIDDEN:
        return 403;
      case ErrorCode.NOT_FOUND:
        return 404;
      case ErrorCode.CONFLICT:
        return 409;
      case ErrorCode.BUSINESS_RULE_ERROR:
        return 422;
      case ErrorCode.ACCOUNT_LOCKED:
        return 423;
      case ErrorCode.SERVICE_UNAVAILABLE:
        return 503;
      case ErrorCode.DATABASE_ERROR:
      case ErrorCode.INTERNAL_ERROR:
      default:
        return 500;
    }
  }

  public toJSON(requestId?: string): ApiErrorResponse {
    return {
      error: {
        code: this.code,
        message: this.message,
        requestId: requestId ?? this.requestId,
        ...(this.details !== undefined ? {details: this.details} : {}),
      },
    };
  }
}

export const SYSTEM_CONSTANTS = {
  APP_NAME: 'ERP ZiNC Decorações & Festas',
  COMPANY_DISPLAY_NAME: 'ZiNC Decorações & Festas',
  APP_ID: 'com.zinc.decoracoes',
  APP_VERSION: '0.1.0',
  DEFAULT_PORT: 4320,
  DATA_DIR_NAME: 'ZINC-Decoracoes',
} as const;

export interface HealthResponse {
  ok: boolean;
  service: string;
  companyName: string;
  version: string;
  schemaVersion: string;
  dbStatus: 'ok' | 'error';
  journalMode: string;
  hasCompany: boolean;
  port: number;
  timestamp: string;
}
