import {formatBRL} from './money.js';

export type CustomOrderPdfKind = 'RECEIPT' | 'DELIVERY_PROOF';

export interface CustomOrderPdfOptions {
  kind: CustomOrderPdfKind;
  companyName: string;
  companyLegalName?: string | null;
  companyCnpj?: string | null;
  companyPhone?: string | null;
  companyAddress?: string | null;
  orderCode: string;
  orderTypeLabel: string;
  stageLabel: string;
  customerName: string;
  customerDocument?: string | null;
  customerPhone?: string | null;
  title: string;
  description: string;
  colorsPalette?: string | null;
  theme?: string | null;
  dimensionsText?: string | null;
  dueDate: string;
  dueTime?: string | null;
  deliveryModeLabel: string;
  deliveryAddress?: string | null;
  assignedName?: string | null;
  deliveredAtLabel?: string | null;
  deliveredToName?: string | null;
  subtotalCents: number;
  discountCents: number;
  extraFeeCents: number;
  totalCents: number;
  paidCents: number;
  remainingCents: number;
  paymentMethodLabel: string;
  notes?: string | null;
  issuedAtLabel: string;
}

function normalizeLatin1(text: string): string {
  return text
    .normalize('NFC')
    .replace(/\u2014|\u2013/g, '-')
    .replace(/\s+/g, ' ')
    .trim();
}

function escapePdfText(text: string, maxChars = 98): string {
  const safe = normalizeLatin1(text).slice(0, maxChars);
  let out = '';
  for (let i = 0; i < safe.length; i++) {
    const ch = safe[i]!;
    const code = safe.charCodeAt(i);
    if (ch === '\\' || ch === '(' || ch === ')') {
      out += `\\${ch}`;
    } else if (code >= 32 && code <= 255) {
      out += ch;
    } else {
      out += '?';
    }
  }
  return out;
}

function encodeLatin1(str: string): Uint8Array {
  const arr = new Uint8Array(str.length);
  for (let i = 0; i < str.length; i++) {
    arr[i] = str.charCodeAt(i) & 0xff;
  }
  return arr;
}

function wrapText(text: string, maxChars: number): string[] {
  const clean = normalizeLatin1(text);
  if (!clean) return [];
  const words = clean.split(' ');
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    if ((current + ' ' + word).trim().length <= maxChars) {
      current = (current + ' ' + word).trim();
    } else {
      if (current) lines.push(current);
      current = word.slice(0, maxChars);
    }
  }
  if (current) lines.push(current);
  return lines;
}

/**
 * Gera PDF A4 offline (PDF 1.4 sem dependências externas) para:
 * - Recibo de Pedido de Encomenda Sob Medida
 * - Comprovante de Entrega / Retirada com espaço para assinatura do recebedor
 */
export function generateCustomOrderPdfBytes(options: CustomOrderPdfOptions): Uint8Array {
  const cmds: string[] = [];
  const left = 44;
  const right = 551;

  const drawText = (x: number, y: number, text: string, size = 10, bold = false, maxChars = 96) => {
    const font = bold ? '/F2' : '/F1';
    cmds.push(`BT ${font} ${size} Tf 1 0 0 1 ${x} ${y} Tm (${escapePdfText(text, maxChars)}) Tj ET`);
  };

  const drawRightText = (y: number, text: string, size = 10, bold = false) => {
    const safe = escapePdfText(text, 64);
    const approxWidth = safe.length * size * 0.52;
    const x = Math.max(left, Math.round(right - approxWidth));
    const font = bold ? '/F2' : '/F1';
    cmds.push(`BT ${font} ${size} Tf 1 0 0 1 ${x} ${y} Tm (${safe}) Tj ET`);
  };

  const drawRule = (y: number) => {
    cmds.push(`0.82 0.85 0.90 RG 0.7 w ${left} ${y} m ${right} ${y} l S`);
  };

  // Cabeçalho empresa e documento
  let y = 795;
  drawText(left, y, options.companyName, 14, true, 60);
  drawRightText(y, options.orderCode, 13, true);
  y -= 16;

  const docTitle =
    options.kind === 'DELIVERY_PROOF'
      ? 'COMPROVANTE DE ENTREGA / RETIRADA DE ENCOMENDA'
      : 'RECIBO DE ENCOMENDA SOB MEDIDA';
  drawText(left, y, docTitle, 11, true, 64);
  drawRightText(y, `Emitido em ${options.issuedAtLabel}`, 8, false);
  y -= 13;

  const companyLineParts = [
    options.companyLegalName,
    options.companyCnpj ? `CNPJ ${options.companyCnpj}` : null,
    options.companyPhone ? `Tel: ${options.companyPhone}` : null,
  ].filter(Boolean);
  if (companyLineParts.length > 0) {
    drawText(left, y, companyLineParts.join(' · '), 8.5, false, 96);
    y -= 11;
  }
  if (options.companyAddress) {
    drawText(left, y, options.companyAddress, 8.5, false, 96);
    y -= 11;
  }

  y -= 4;
  drawRule(y);
  y -= 18;

  // Dados do cliente & entrega
  drawText(left, y, 'DADOS DO CLIENTE E PRAZO', 9.5, true);
  y -= 14;
  drawText(
    left,
    y,
    `Cliente: ${options.customerName}${options.customerDocument ? ` (${options.customerDocument})` : ''}`,
    9.5,
    false,
  );
  y -= 13;
  if (options.customerPhone) {
    drawText(left, y, `Telefone / WhatsApp: ${options.customerPhone}`, 9.5, false);
    y -= 13;
  }
  drawText(
    left,
    y,
    `Previsão: ${options.dueDate}${options.dueTime ? ` às ${options.dueTime}` : ''} · ${options.deliveryModeLabel}`,
    9.5,
    true,
  );
  y -= 13;
  if (options.deliveryAddress) {
    for (const ln of wrapText(`Endereço: ${options.deliveryAddress}`, 90)) {
      drawText(left, y, ln, 9, false);
      y -= 12;
    }
  }
  drawText(
    left,
    y,
    `Etapa atual: ${options.stageLabel}${options.assignedName ? ` · Responsável: ${options.assignedName}` : ''}`,
    9,
    false,
  );
  y -= 10;
  drawRule(y);
  y -= 18;

  // Especificação artística e técnica da encomenda
  drawText(left, y, 'ESPECIFICAÇÃO DA PRODUÇÃO SOB MEDIDA', 9.5, true);
  y -= 15;
  drawText(left, y, `${options.orderTypeLabel}: ${options.title}`, 10.5, true, 88);
  y -= 14;
  if (options.theme || options.colorsPalette || options.dimensionsText) {
    const meta = [
      options.theme ? `Tema: ${options.theme}` : null,
      options.colorsPalette ? `Cores: ${options.colorsPalette}` : null,
      options.dimensionsText ? `Dimensões: ${options.dimensionsText}` : null,
    ]
      .filter(Boolean)
      .join(' · ');
    for (const ln of wrapText(meta, 90)) {
      drawText(left, y, ln, 9, false);
      y -= 12;
    }
  }
  for (const ln of wrapText(`Detalhes: ${options.description}`, 92).slice(0, 8)) {
    drawText(left, y, ln, 9, false);
    y -= 12;
  }
  if (options.notes) {
    for (const ln of wrapText(`Observações: ${options.notes}`, 92).slice(0, 4)) {
      drawText(left, y, ln, 8.5, false);
      y -= 11;
    }
  }

  y -= 8;
  drawRule(y);
  y -= 18;

  // Resumo financeiro
  drawText(left, y, 'RESUMO FINANCEIRO', 9.5, true);
  y -= 14;
  drawText(left, y, 'Valor base da encomenda:', 9.5, false);
  drawRightText(y, formatBRL(options.subtotalCents), 9.5, false);
  y -= 13;

  if (options.extraFeeCents > 0) {
    drawText(left, y, 'Taxa de entrega / montagem:', 9.5, false);
    drawRightText(y, formatBRL(options.extraFeeCents), 9.5, false);
    y -= 13;
  }
  if (options.discountCents > 0) {
    drawText(left, y, 'Desconto aplicado:', 9.5, false);
    drawRightText(y, `- ${formatBRL(options.discountCents)}`, 9.5, false);
    y -= 13;
  }

  drawText(left, y, 'TOTAL DA ENCOMENDA:', 10.5, true);
  drawRightText(y, formatBRL(options.totalCents), 10.5, true);
  y -= 14;

  drawText(left, y, `Sinal / valor já pago (${options.paymentMethodLabel}):`, 9.5, false);
  drawRightText(y, formatBRL(options.paidCents), 9.5, true);
  y -= 14;

  drawText(left, y, 'SALDO RESTANTE A RECEBER:', 10, true);
  drawRightText(y, formatBRL(options.remainingCents), 10, true);
  y -= 14;

  if (options.kind === 'DELIVERY_PROOF') {
    y -= 8;
    drawRule(y);
    y -= 20;
    drawText(left, y, 'CONFIRMAÇÃO DE ENTREGA / RETIRADA', 9.5, true);
    y -= 14;
    drawText(
      left,
      y,
      `Data/hora da entrega ou retirada: ${options.deliveredAtLabel || '____/____/______ às ____:____'}`,
      9,
      false,
    );
    y -= 14;
    drawText(
      left,
      y,
      `Recebido por: ${options.deliveredToName || '________________________________________________'}`,
      9,
      false,
    );
    y -= 16;
    drawText(
      left,
      y,
      'Declaro ter conferido e recebido a encomenda descrita acima em perfeitas condições de acabamento e cores.',
      8.5,
      false,
      96,
    );
    y -= 36;
    cmds.push(`0.2 0.25 0.35 RG 0.8 w ${left} ${y} m 285 ${y} l S`);
    cmds.push(`0.2 0.25 0.35 RG 0.8 w 315 ${y} m ${right} ${y} l S`);
    y -= 12;
    drawText(left, y, 'Assinatura do Cliente / Recebedor', 8.5, false);
    drawText(315, y, `Conferência ${options.companyName}`, 8.5, false, 36);
  }

  // Rodapé
  drawRule(42);
  drawText(
    left,
    28,
    `${options.companyName} · Documento gerado offline pelo sistema da loja`,
    8,
    false,
    95,
  );

  const streamContent = cmds.join('\n');
  const streamBytes = encodeLatin1(streamContent);

  const objects: Uint8Array[] = [];
  const addObj = (body: string | Uint8Array) => {
    objects.push(typeof body === 'string' ? encodeLatin1(body) : body);
    return objects.length;
  };

  addObj('<< /Type /Catalog /Pages 2 0 R >>');
  addObj('<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
  addObj(
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R /F2 5 0 R >> >> /Contents 6 0 R >>',
  );
  addObj('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
  addObj('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');

  const prefix = encodeLatin1(`<< /Length ${streamBytes.length} >>\nstream\n`);
  const suffix = encodeLatin1('\nendstream');
  const obj6 = new Uint8Array(prefix.length + streamBytes.length + suffix.length);
  obj6.set(prefix, 0);
  obj6.set(streamBytes, prefix.length);
  obj6.set(suffix, prefix.length + streamBytes.length);
  addObj(obj6);

  const chunks: Uint8Array[] = [encodeLatin1('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n')];
  let offset = chunks[0]!.length;
  const offsets: number[] = [];

  for (let i = 0; i < objects.length; i++) {
    offsets.push(offset);
    const header = encodeLatin1(`${i + 1} 0 obj\n`);
    const footer = encodeLatin1('\nendobj\n');
    const body = objects[i]!;
    chunks.push(header, body, footer);
    offset += header.length + body.length + footer.length;
  }

  const xrefStart = offset;
  let xref = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const off of offsets) {
    xref += `${String(off).padStart(10, '0')} 00000 n \n`;
  }
  xref += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`;
  chunks.push(encodeLatin1(xref));

  const totalLen = chunks.reduce((acc, c) => acc + c.length, 0);
  const out = new Uint8Array(totalLen);
  let pos = 0;
  for (const c of chunks) {
    out.set(c, pos);
    pos += c.length;
  }
  return out;
}
