import {formatDateTimeBR} from './date.js';
import {SYSTEM_CONSTANTS} from './errors.js';

export const DIAGNOSTIC_COPY_HEADER =
  'Corrija este erro no ERP ZINC Decoracoes. Altere só o necessário e me diga quais arquivos mudou.';

export interface DiagnosticEventBreadcrumb {
  at: string;
  kind: 'navigation' | 'action' | 'api' | 'error';
  message: string;
  route?: string;
  method?: string;
  path?: string;
  status?: number;
  requestId?: string;
}

export interface DiagnosticReportInput {
  appVersion?: string;
  schemaVersion?: string;
  occurredAt?: string;
  companyName?: string;
  screen?: string;
  route?: string;
  userAction?: string;
  request?: {
    method?: string;
    path?: string;
    status?: number;
    code?: string;
    requestId?: string;
    body?: unknown;
  };
  technicalMessage: string;
  clientStack?: string | null;
  serverStack?: string | null;
  serverStackOmittedReason?: string | null;
  os?: string;
  mode?: string;
  recentLogs?: string[];
  breadcrumbs?: DiagnosticEventBreadcrumb[];
}

const SENSITIVE_KEY_NAMES = new Set([
  'password',
  'currentpassword',
  'newpassword',
  'ownerpassword',
  'provisionalpassword',
  'passwordhash',
  'pin',
  'pinhash',
  'token',
  'rawtoken',
  'tokenhash',
  'sessiontoken',
  'resetcode',
  'secret',
  'authorization',
  'cookie',
  'set-cookie',
  'x-api-key',
  'cvv',
  'cvc',
  'cardnumber',
  'pan',
  'logodataurl',
  'avatardataurl',
]);

const ALLOWED_REQUEST_BODY_FIELDS = new Set([
  'id',
  'mode',
  'roleId',
  'employeeId',
  'name',
  'tradeName',
  'legalName',
  'taxRegime',
  'active',
  'mustChangePassword',
  'page',
  'limit',
  'action',
  'entityType',
  'resolved',
  'source',
  'category',
  'state',
  'city',
  'pixKeyType',
]);

export function maskEmail(email: string): string {
  const parts = email.split('@');
  if (parts.length !== 2) return '[EMAIL PROTEGIDO]';
  const [local, domain] = parts;
  if (!local || !domain) return '[EMAIL PROTEGIDO]';
  const visible = local.slice(0, 1);
  return `${visible}***@${domain}`;
}

export function sanitizeDiagnosticText(input: string, maxLength = 4000): string {
  if (!input) return '';
  let text = String(input);

  // Cabeçalhos Authorization / Bearer / JWT
  text = text.replace(/(Authorization\s*:\s*Bearer\s+)[^\s"']+/gi, '$1[PROTEGIDO]');
  text = text.replace(/\bBearer\s+[A-Za-z0-9\-._~+/]+=*/gi, 'Bearer [PROTEGIDO]');
  text = text.replace(/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g, '[TOKEN_JWT]');

  // Cookies
  text = text.replace(
    /((?:set-)?cookie\s*[:=]\s*)([^\s;\r\n|]+(?:\s*;\s*[^\s;\r\n|]+)*)/gi,
    '$1[PROTEGIDO]',
  );
  text = text.replace(/(zinc_session=)([^\s;|]+)/gi, '$1[PROTEGIDO]');

  // Pares chave=valor / JSON com senha, pin, token, secret, cartão
  text = text.replace(
    /("(?:password|currentPassword|newPassword|ownerPassword|provisionalPassword|pin|token|sessionToken|secret|authorization|cookie|cvv|cardNumber)"\s*:\s*")([^"]*)(")/gi,
    '$1[PROTEGIDO]$3',
  );
  text = text.replace(
    /\b(password|senha|pin|token|secret|cvv)\s*[:=]\s*([^\s,;]+)/gi,
    '$1=[PROTEGIDO]',
  );

  // Códigos de recuperação ZINC-XXXX-XXXX
  text = text.replace(/\bZINC-[A-Z0-9]{4}-[A-Z0-9]{4}\b/gi, 'ZINC-****-****');

  // CNPJ formatado XX.XXX.XXX/XXXX-XX -> **.***.***/****-XX
  text = text.replace(
    /\b\d{2}\.\d{3}\.\d{3}\/\d{4}-(\d{2})\b/g,
    '**.***.***/****-$1',
  );

  // CPF formatado XXX.XXX.XXX-XX -> ***.***.***-XX
  text = text.replace(/\b\d{3}\.\d{3}\.\d{3}-(\d{2})\b/g, '***.***.***-$1');

  // E-mails
  text = text.replace(
    /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g,
    (match) => maskEmail(match),
  );

  // Cartão de crédito (13 a 19 dígitos agrupados com espaço ou hífen)
  text = text.replace(/\b(?:\d{4}[ -]){3}\d{1,7}\b/g, (match) => {
    const digits = match.replace(/\D/g, '');
    return `**** **** **** ${digits.slice(-4)}`;
  });

  // Telefone brasileiro com DDD (11) 99999-9999 ou +55 11 99999-9999
  text = text.replace(
    /(?:\+55\s*)?\(?\d{2}\)?[\s.-]?\d{4,5}[-.\s]\d{4}\b/g,
    (match) => {
      const digits = match.replace(/\D/g, '');
      return `(**) *****-${digits.slice(-4)}`;
    },
  );

  // Documentos numéricos crus em contextos explícitos (cpf/cnpj/cartao)
  text = text.replace(
    /\b(cpf|cnpj|card|cartao)\s*[:=]\s*"?(\d{11,19})"?/gi,
    (_m, label: string, digits: string) => `${label}=[***${digits.slice(-2)}]`,
  );

  // Data URLs gigantes (logos/avatares)
  text = text.replace(/data:image\/[a-zA-Z0-9+.-]+;base64,[A-Za-z0-9+/=]{20,}/g, '[IMAGEM_BASE64]');

  if (text.length > maxLength) {
    return `${text.slice(0, maxLength)}... [truncado]`;
  }
  return text;
}

export function sanitizeDiagnosticData(
  input: unknown,
  options: {allowlistKeys?: Set<string>; depth?: number; maxStringLen?: number} = {},
): unknown {
  const depth = options.depth ?? 0;
  const maxStringLen = options.maxStringLen ?? 240;

  if (input === null || input === undefined) return input;
  if (depth > 4) return '[OBJETO_TRUNCADO]';

  if (typeof input === 'string') {
    return sanitizeDiagnosticText(input, maxStringLen);
  }
  if (typeof input === 'number' || typeof input === 'boolean') {
    return input;
  }
  if (Array.isArray(input)) {
    const sliced = input.slice(0, 20).map((item) =>
      sanitizeDiagnosticData(item, {
        ...options,
        depth: depth + 1,
      }),
    );
    if (input.length > 20) {
      sliced.push(`[+${input.length - 20} itens omitidos]`);
    }
    return sliced;
  }
  if (typeof input === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(input as Record<string, unknown>)) {
      const lower = key.toLowerCase();
      if (SENSITIVE_KEY_NAMES.has(lower)) {
        out[key] = '[PROTEGIDO]';
        continue;
      }
      if (options.allowlistKeys && !options.allowlistKeys.has(key)) {
        if (
          lower === 'cpf' ||
          lower === 'cnpj' ||
          lower === 'legalrepcpf' ||
          lower === 'email' ||
          lower === 'phone' ||
          lower === 'whatsapp'
        ) {
          out[key] = '[PROTEGIDO]';
        } else {
          out[key] = '[OMITIDO]';
        }
        continue;
      }
      if (lower === 'cpf' || lower === 'cnpj' || lower === 'legalrepcpf') {
        const digits = String(value ?? '').replace(/\D/g, '');
        out[key] = digits.length >= 2 ? `***${digits.slice(-2)}` : '[PROTEGIDO]';
        continue;
      }
      if (lower === 'email') {
        out[key] = typeof value === 'string' ? maskEmail(value) : '[PROTEGIDO]';
        continue;
      }
      if (lower === 'phone' || lower === 'whatsapp') {
        const digits = String(value ?? '').replace(/\D/g, '');
        out[key] = digits.length >= 4 ? `(**) *****-${digits.slice(-4)}` : '[PROTEGIDO]';
        continue;
      }
      out[key] = sanitizeDiagnosticData(value, {
        allowlistKeys: undefined,
        depth: depth + 1,
        maxStringLen,
      });
    }
    return out;
  }
  return String(input);
}

export function sanitizeRequestBodyForDiagnostic(body: unknown): Record<string, unknown> | null {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return null;
  }
  return sanitizeDiagnosticData(body, {
    allowlistKeys: ALLOWED_REQUEST_BODY_FIELDS,
    maxStringLen: 160,
  }) as Record<string, unknown>;
}

export function formatDiagnosticReportMarkdown(input: DiagnosticReportInput): string {
  const occurred = input.occurredAt ? formatDateTimeBR(input.occurredAt) : formatDateTimeBR(new Date());
  const company = input.companyName || SYSTEM_CONSTANTS.COMPANY_DISPLAY_NAME;
  const appVer = input.appVersion || SYSTEM_CONSTANTS.APP_VERSION;
  const schemaVer = input.schemaVersion || '0003_etapa4_diagnostics';

  const lines: string[] = [
    DIAGNOSTIC_COPY_HEADER,
    '',
    '## Contexto do Erro — ERP ZiNC Decorações & Festas',
    `- **Versão do sistema / banco:** v${appVer} (esquema ${schemaVer})`,
    `- **Data e hora:** ${occurred}`,
    `- **Empresa ativa:** ${sanitizeDiagnosticText(company, 120)}`,
    `- **Sistema operacional / Modo:** ${sanitizeDiagnosticText(input.os || 'Desconhecido', 80)} (${sanitizeDiagnosticText(input.mode || 'web', 40)})`,
    `- **Tela / Rota:** ${sanitizeDiagnosticText(input.screen || 'Não identificada', 120)} (\`${sanitizeDiagnosticText(input.route || '/', 160)}\`)`,
    `- **Ação do usuário:** ${sanitizeDiagnosticText(input.userAction || 'Navegação / interação na tela', 160)}`,
  ];

  if (input.request && (input.request.path || input.request.requestId || input.request.code)) {
    lines.push(
      '',
      '## Requisição',
      `- **Método / Caminho:** \`${sanitizeDiagnosticText(input.request.method || 'GET', 12)} ${sanitizeDiagnosticText(input.request.path || '-', 240)}\``,
      `- **Status / Código:** ${input.request.status ?? '-'} (\`${sanitizeDiagnosticText(input.request.code || 'INTERNAL_ERROR', 64)}\`)`,
      `- **requestId:** \`${sanitizeDiagnosticText(input.request.requestId || 'sem-request-id', 80)}\``,
    );
    if (input.request.body !== undefined && input.request.body !== null) {
      const sanitizedBody = sanitizeRequestBodyForDiagnostic(input.request.body);
      if (sanitizedBody && Object.keys(sanitizedBody).length > 0) {
        lines.push(`- **Campos enviados (sanitizados):** \`${JSON.stringify(sanitizedBody).slice(0, 300)}\``);
      }
    }
  }

  lines.push(
    '',
    '## Mensagem Técnica',
    '```text',
    sanitizeDiagnosticText(input.technicalMessage || 'Erro não detalhado.', 1500),
    '```',
  );

  if (input.serverStack) {
    lines.push(
      '',
      '## Pilha do Servidor (Stack Trace)',
      '```text',
      sanitizeDiagnosticText(input.serverStack, 3500),
      '```',
    );
  } else if (input.serverStackOmittedReason) {
    lines.push(
      '',
      '## Pilha do Servidor (Stack Trace)',
      `> **Aviso:** Pilha do servidor omitida (${sanitizeDiagnosticText(input.serverStackOmittedReason, 200)}).`,
    );
  }

  if (input.clientStack) {
    lines.push(
      '',
      '## Pilha do Navegador / Interface',
      '```text',
      sanitizeDiagnosticText(input.clientStack, 2000),
      '```',
    );
  }

  if (input.breadcrumbs && input.breadcrumbs.length > 0) {
    lines.push('', '## Últimas Ações do Usuário e Chamadas (Registro Circular)');
    for (const item of input.breadcrumbs.slice(-15)) {
      const time = item.at ? formatDateTimeBR(item.at) : '-';
      const detail = sanitizeDiagnosticText(item.message, 200);
      const reqInfo = item.requestId ? ` [req:${item.requestId.slice(0, 12)}]` : '';
      lines.push(`- [${time}] (${item.kind}) ${detail}${reqInfo}`);
    }
  }

  if (input.recentLogs && input.recentLogs.length > 0) {
    lines.push('', '## Últimas Linhas de Log do Momento', '```text');
    for (const logLine of input.recentLogs.slice(-20)) {
      lines.push(sanitizeDiagnosticText(logLine, 400));
    }
    lines.push('```');
  }

  return lines.join('\n');
}
