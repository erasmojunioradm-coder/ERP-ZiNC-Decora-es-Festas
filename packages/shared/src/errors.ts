export enum ErrorCode {
  VALIDATION_ERROR = 'VALIDATION_ERROR',
  UNAUTHORIZED = 'UNAUTHORIZED',
  FORBIDDEN = 'FORBIDDEN',
  NOT_FOUND = 'NOT_FOUND',
  CONFLICT = 'CONFLICT',
  ACCOUNT_LOCKED = 'ACCOUNT_LOCKED',
  RATE_LIMITED = 'RATE_LIMITED',
  INVALID_DOCUMENT = 'INVALID_DOCUMENT',
  BUSINESS_RULE_ERROR = 'BUSINESS_RULE_ERROR',
  DATABASE_ERROR = 'DATABASE_ERROR',
  SERVICE_UNAVAILABLE = 'SERVICE_UNAVAILABLE',
  INTERNAL_ERROR = 'INTERNAL_ERROR',
}

export interface ErrorCatalogEntry {
  code: ErrorCode;
  httpStatus: number;
  title: string;
  userMessage: string;
  category: 'validation' | 'auth' | 'business' | 'system';
}

export const ERROR_CATALOG: Record<ErrorCode, ErrorCatalogEntry> = {
  [ErrorCode.VALIDATION_ERROR]: {
    code: ErrorCode.VALIDATION_ERROR,
    httpStatus: 400,
    title: 'Dados inválidos',
    userMessage: 'Algum campo informado precisa ser conferido antes de continuar.',
    category: 'validation',
  },
  [ErrorCode.INVALID_DOCUMENT]: {
    code: ErrorCode.INVALID_DOCUMENT,
    httpStatus: 400,
    title: 'CPF ou CNPJ inválido',
    userMessage: 'O CPF ou CNPJ digitado não é válido. Confira os números informados.',
    category: 'validation',
  },
  [ErrorCode.UNAUTHORIZED]: {
    code: ErrorCode.UNAUTHORIZED,
    httpStatus: 401,
    title: 'Sessão não autenticada',
    userMessage: 'Sua sessão expirou ou você ainda não entrou no sistema.',
    category: 'auth',
  },
  [ErrorCode.FORBIDDEN]: {
    code: ErrorCode.FORBIDDEN,
    httpStatus: 403,
    title: 'Acesso não permitido',
    userMessage: 'Seu perfil de acesso não possui permissão para executar esta ação.',
    category: 'auth',
  },
  [ErrorCode.NOT_FOUND]: {
    code: ErrorCode.NOT_FOUND,
    httpStatus: 404,
    title: 'Registro não encontrado',
    userMessage: 'O item ou recurso solicitado não foi encontrado neste servidor.',
    category: 'business',
  },
  [ErrorCode.CONFLICT]: {
    code: ErrorCode.CONFLICT,
    httpStatus: 409,
    title: 'Conflito de cadastro',
    userMessage: 'Já existe um registro igual cadastrado no sistema.',
    category: 'business',
  },
  [ErrorCode.BUSINESS_RULE_ERROR]: {
    code: ErrorCode.BUSINESS_RULE_ERROR,
    httpStatus: 422,
    title: 'Regra da loja não atendida',
    userMessage: 'A operação não pôde ser concluída pelas regras da loja.',
    category: 'business',
  },
  [ErrorCode.ACCOUNT_LOCKED]: {
    code: ErrorCode.ACCOUNT_LOCKED,
    httpStatus: 423,
    title: 'Conta bloqueada temporariamente',
    userMessage: 'Muitas tentativas incorretas. Aguarde alguns minutos ou peça ao Dono.',
    category: 'auth',
  },
  [ErrorCode.RATE_LIMITED]: {
    code: ErrorCode.RATE_LIMITED,
    httpStatus: 429,
    title: 'Muitas requisições seguidas',
    userMessage: 'Aguarde alguns segundos antes de tentar novamente.',
    category: 'system',
  },
  [ErrorCode.DATABASE_ERROR]: {
    code: ErrorCode.DATABASE_ERROR,
    httpStatus: 500,
    title: 'Falha no banco de dados',
    userMessage: 'Não foi possível ler ou gravar no banco de dados local da loja.',
    category: 'system',
  },
  [ErrorCode.SERVICE_UNAVAILABLE]: {
    code: ErrorCode.SERVICE_UNAVAILABLE,
    httpStatus: 503,
    title: 'Servidor indisponível',
    userMessage: 'O servidor da loja está temporariamente indisponível ou desligado.',
    category: 'system',
  },
  [ErrorCode.INTERNAL_ERROR]: {
    code: ErrorCode.INTERNAL_ERROR,
    httpStatus: 500,
    title: 'Erro inesperado no servidor',
    userMessage: 'Ocorreu uma falha inesperada. Use "Copiar erro para a IA" para diagnosticar.',
    category: 'system',
  },
};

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
    return ERROR_CATALOG[code]?.httpStatus ?? 500;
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
  MAX_MONEY_CENTS: 1_000_000_000,
  MAX_QTY: 1_000_000,
  MAX_ITEMS_ARRAY: 300,
  MAX_UPLOAD_BASE64_LENGTH: 7_500_000,
  MAX_XML_BYTES: 2 * 1024 * 1024,
  MAX_IMPORT_BYTES: 5 * 1024 * 1024,
  MAX_IMPORT_ROWS: 1000,
} as const;

export function sanitizeFilenameForHeader(raw: string | null | undefined, fallback = 'documento'): string {
  const cleaned = String(raw ?? '')
    .trim()
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .replace(/_{2,}/g, '_')
    .replace(/^[_.-]+|[_.-]+$/g, '')
    .slice(0, 80);
  return cleaned || fallback;
}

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
