import {generateQrMatrix} from './barcodes.js';
import {formatBRL} from './money.js';
import {
  FISCAL_ENVIRONMENT_LABELS,
  FISCAL_MODEL_LABELS,
  FISCAL_STATUS_META,
  PIX_CHARGE_STATUS_META,
  formatFiscalAccessKey,
  type FiscalDocumentLineItem,
  type FiscalDocumentModel,
  type FiscalDocumentStatus,
  type FiscalEnvironment,
  type PixChargeStatus,
} from './payments.js';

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

function buildSinglePagePdf(contentStream: string): Uint8Array {
  const objects: string[] = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R /F2 5 0 R >> >> /Contents 6 0 R >>\nendobj\n',
    '4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>\nendobj\n',
    '5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>\nendobj\n',
    `6 0 obj\n<< /Length ${contentStream.length} >>\nstream\n${contentStream}\nendstream\nendobj\n`,
  ];

  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [0];
  for (const obj of objects) {
    offsets.push(pdf.length);
    pdf += obj;
  }

  const xrefOffset = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n`;
  pdf += '0000000000 65535 f \n';
  for (let i = 1; i < offsets.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`;

  return encodeLatin1(pdf);
}

function drawQrInPdf(
  cmds: string[],
  payload: string,
  topLeftX: number,
  topLeftY: number,
  boxSizePt: number,
): void {
  const qr = generateQrMatrix(payload);
  const quietZone = 2;
  const totalModules = qr.size + quietZone * 2;
  const modSize = boxSizePt / totalModules;

  // Fundo branco do QR
  cmds.push(
    `1 1 1 rg ${topLeftX.toFixed(2)} ${(topLeftY - boxSizePt).toFixed(2)} ${boxSizePt.toFixed(2)} ${boxSizePt.toFixed(2)} re f`,
  );
  // Borda sutil
  cmds.push(
    `0.82 0.85 0.90 RG 0.6 w ${topLeftX.toFixed(2)} ${(topLeftY - boxSizePt).toFixed(2)} ${boxSizePt.toFixed(2)} ${boxSizePt.toFixed(2)} re S`,
  );

  // Módulos escuros
  cmds.push('0.07 0.09 0.14 rg');
  for (let r = 0; r < qr.size; r++) {
    for (let c = 0; c < qr.size; c++) {
      if (qr.modules[r]![c] === 1) {
        const x = topLeftX + (c + quietZone) * modSize;
        const y = topLeftY - (r + quietZone + 1) * modSize;
        cmds.push(`${x.toFixed(2)} ${y.toFixed(2)} ${(modSize + 0.05).toFixed(2)} ${(modSize + 0.05).toFixed(2)} re f`);
      }
    }
  }
  cmds.push('0 0 0 rg');
}

// ============================================================================
// PDF 1: COBRANCA / COMPROVANTE PIX OFFLINE
// ============================================================================

export interface PixChargeReceiptPdfOptions {
  companyName: string;
  companyLegalName?: string | null;
  companyCnpj?: string | null;
  companyPhone?: string | null;
  companyAddress?: string | null;
  chargeCode: string;
  txId: string;
  status: PixChargeStatus;
  amountCents: number;
  pixKey: string;
  pixKeyType: string;
  description: string;
  brCode: string;
  customerName?: string | null;
  customerDocument?: string | null;
  createdAtLabel: string;
  expiresAtLabel?: string | null;
  paidAtLabel?: string | null;
}

export function generatePixChargeReceiptPdfBytes(
  options: PixChargeReceiptPdfOptions,
): Uint8Array {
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

  let y = 795;
  drawText(left, y, options.companyName, 14, true, 60);
  drawRightText(y, options.chargeCode, 13, true);
  y -= 16;

  drawText(left, y, 'COBRANCA PIX (BR CODE OFFLINE)', 11, true, 64);
  drawRightText(y, `Emitido em ${options.createdAtLabel}`, 8, false);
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
  y -= 20;

  // Bloco com QR Code à esquerda e dados principais à direita
  const qrSize = 156;
  drawQrInPdf(cmds, options.brCode, left, y, qrSize);

  const infoX = left + qrSize + 20;
  let iy = y - 8;
  drawText(infoX, iy, 'VALOR DA COBRANCA', 8.5, true, 40);
  iy -= 18;
  drawText(infoX, iy, formatBRL(options.amountCents), 18, true, 30);
  iy -= 18;

  const statusLabel = PIX_CHARGE_STATUS_META[options.status]?.label ?? options.status;
  drawText(infoX, iy, `Situacao: ${statusLabel}`, 10, true, 52);
  iy -= 15;
  drawText(infoX, iy, `Identificador (txId): ${options.txId}`, 9, false, 52);
  iy -= 14;
  drawText(infoX, iy, `Chave Pix (${options.pixKeyType}): ${options.pixKey}`, 9, false, 54);
  iy -= 14;
  if (options.customerName) {
    const doc = options.customerDocument ? ` (${options.customerDocument})` : '';
    drawText(infoX, iy, `Pagador: ${options.customerName}${doc}`, 9, false, 54);
    iy -= 14;
  }
  if (options.paidAtLabel) {
    drawText(infoX, iy, `Confirmado em: ${options.paidAtLabel}`, 9, true, 54);
  } else if (options.expiresAtLabel) {
    drawText(infoX, iy, `Validade sugerida: ${options.expiresAtLabel}`, 9, false, 54);
  }

  y = y - qrSize - 24;
  drawRule(y);
  y -= 18;

  drawText(left, y, 'DESCRICAO', 9.5, true, 40);
  y -= 14;
  for (const line of wrapText(options.description || 'Cobranca Pix loja', 92)) {
    drawText(left, y, line, 9.5, false, 96);
    y -= 13;
  }

  y -= 10;
  drawText(left, y, 'PIX COPIA E COLA (EMV BR CODE)', 9.5, true, 60);
  y -= 14;
  for (let i = 0; i < options.brCode.length; i += 86) {
    drawText(left, y, options.brCode.slice(i, i + 86), 8.5, false, 90);
    y -= 12;
  }

  y -= 14;
  drawRule(y);
  y -= 14;
  drawText(
    left,
    y,
    'Instrucao: abra o aplicativo do seu banco, escolha Pix -> Pagar com QR Code ou Pix Copia e Cola e confira o favorecido antes de confirmar.',
    8,
    false,
    115,
  );

  return buildSinglePagePdf(cmds.join('\n'));
}

// ============================================================================
// PDF 2: DANFE AUXILIAR / DOCUMENTO FISCAL OFFLINE (NFC-e / NF-e / NFS-e)
// ============================================================================

export interface FiscalDanfeAuxPdfOptions {
  companyName: string;
  companyLegalName?: string | null;
  companyCnpj?: string | null;
  companyStateRegistration?: string | null;
  companyPhone?: string | null;
  companyAddress?: string | null;
  documentCode: string;
  model: FiscalDocumentModel;
  environment: FiscalEnvironment;
  status: FiscalDocumentStatus;
  series: number;
  documentNumber: number;
  accessKey: string;
  protocolNumber?: string | null;
  natureOfOperation: string;
  issuedAtLabel: string;
  customerName?: string | null;
  customerDocument?: string | null;
  items: FiscalDocumentLineItem[];
  subtotalCents: number;
  discountCents: number;
  totalCents: number;
  estimatedFederalTaxCents: number;
  estimatedStateTaxCents: number;
  estimatedMunicipalTaxCents: number;
  estimatedTotalTaxCents: number;
  paymentSummaryLabel: string;
  qrConsultUrl: string;
  cancellationReason?: string | null;
}

export function generateFiscalDanfeAuxPdfBytes(
  options: FiscalDanfeAuxPdfOptions,
): Uint8Array {
  const cmds: string[] = [];
  const left = 44;
  const right = 551;

  const drawText = (x: number, y: number, text: string, size = 10, bold = false, maxChars = 98) => {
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

  let y = 795;
  drawText(left, y, options.companyLegalName || options.companyName, 13, true, 56);
  drawRightText(y, `Serie ${String(options.series).padStart(3, '0')} · Nº ${String(options.documentNumber).padStart(6, '0')}`, 10, true);
  y -= 14;

  const docHeader = `DANFE AUXILIAR · ${FISCAL_MODEL_LABELS[options.model] ?? options.model}`;
  drawText(left, y, docHeader, 9.5, true, 68);
  drawRightText(y, options.documentCode, 9.5, true);
  y -= 12;

  const emitterMeta = [
    options.companyCnpj ? `CNPJ: ${options.companyCnpj}` : null,
    options.companyStateRegistration ? `IE: ${options.companyStateRegistration}` : null,
    options.companyPhone ? `Tel: ${options.companyPhone}` : null,
  ].filter(Boolean);
  if (emitterMeta.length > 0) {
    drawText(left, y, emitterMeta.join(' · '), 8.5, false, 96);
    y -= 11;
  }
  if (options.companyAddress) {
    drawText(left, y, options.companyAddress, 8.5, false, 96);
    y -= 11;
  }

  y -= 3;
  drawRule(y);
  y -= 14;

  const statusMeta = FISCAL_STATUS_META[options.status];
  drawText(left, y, `Ambiente: ${FISCAL_ENVIRONMENT_LABELS[options.environment]}`, 8.5, true, 76);
  drawRightText(y, `Situacao: ${statusMeta.label}`, 8.5, true);
  y -= 12;
  drawText(left, y, `Natureza da Operacao: ${options.natureOfOperation}`, 8.5, false, 70);
  drawRightText(y, `Emissao: ${options.issuedAtLabel}`, 8.5, false);
  y -= 12;

  const destDoc = options.customerDocument ? ` · CPF/CNPJ: ${options.customerDocument}` : '';
  drawText(left, y, `Destinatario / Consumidor: ${options.customerName || 'CONSUMIDOR NAO IDENTIFICADO'}${destDoc}`, 8.5, false, 96);
  y -= 12;
  if (options.cancellationReason) {
    drawText(left, y, `MOTIVO CANCELAMENTO: ${options.cancellationReason}`, 8.5, true, 96);
    y -= 12;
  }

  y -= 2;
  drawRule(y);
  y -= 13;

  // Chave de acesso
  drawText(left, y, 'CHAVE DE ACESSO (MOD. 11)', 8, true, 50);
  y -= 12;
  drawText(left, y, formatFiscalAccessKey(options.accessKey), 9.5, true, 64);
  if (options.protocolNumber) {
    drawRightText(y, `Protocolo: ${options.protocolNumber}`, 8, false);
  }
  y -= 10;
  drawRule(y);
  y -= 14;

  // Cabeçalho da tabela de itens
  drawText(left, y, 'ITEM / DESCRICAO', 8, true, 40);
  drawText(left + 215, y, 'NCM / CFOP', 8, true, 20);
  drawText(left + 310, y, 'QTD', 8, true, 10);
  drawText(left + 365, y, 'UNIT', 8, true, 14);
  drawRightText(y, 'TOTAL', 8, true);
  y -= 10;
  drawRule(y);
  y -= 12;

  const maxItems = Math.min(options.items.length, 18);
  for (let i = 0; i < maxItems; i++) {
    const item = options.items[i]!;
    drawText(left, y, `${item.code} - ${item.name}`, 8, false, 40);
    drawText(left + 215, y, `${item.ncm}/${item.cfop}`, 8, false, 18);
    drawText(left + 310, y, `${item.quantity} ${item.unit}`, 8, false, 10);
    drawText(left + 365, y, formatBRL(item.unitPriceCents), 8, false, 14);
    drawRightText(y, formatBRL(item.totalCents), 8, true);
    y -= 13;
  }
  if (options.items.length > maxItems) {
    drawText(left, y, `... mais ${options.items.length - maxItems} item(ns) no XML fiscal.`, 8, false, 70);
    y -= 13;
  }

  y -= 4;
  drawRule(y);
  y -= 16;

  // QR Code à esquerda + Totais e Tributos à direita
  const qrSize = 104;
  const qrStartY = y;
  drawQrInPdf(cmds, options.qrConsultUrl, left, qrStartY, qrSize);

  const tx = left + qrSize + 20;
  let ty = qrStartY - 4;
  drawText(tx, ty, `Subtotal dos Itens: ${formatBRL(options.subtotalCents)}`, 9, false, 52);
  ty -= 13;
  drawText(tx, ty, `Descontos: ${formatBRL(options.discountCents)}`, 9, false, 52);
  ty -= 15;
  drawText(tx, ty, `VALOR TOTAL DA NOTA: ${formatBRL(options.totalCents)}`, 11, true, 52);
  ty -= 15;
  drawText(tx, ty, `Forma de Pagamento: ${options.paymentSummaryLabel}`, 8.5, false, 56);
  ty -= 14;
  drawText(
    tx,
    ty,
    `Tributos aprox. (Lei 12.741): Fed ${formatBRL(options.estimatedFederalTaxCents)} · Est ${formatBRL(options.estimatedStateTaxCents)} · Mun ${formatBRL(options.estimatedMunicipalTaxCents)} (Total ${formatBRL(options.estimatedTotalTaxCents)})`,
    7.5,
    false,
    80,
  );

  y = qrStartY - qrSize - 16;
  drawRule(y);
  y -= 12;
  drawText(
    left,
    y,
    options.environment === 'HOMOLOGATION'
      ? 'EMITIDA EM AMBIENTE DE HOMOLOGACAO / CONTINGENCIA OFFLINE - SEM VALIDADE JURIDICA SEFAZ.'
      : 'Documento auxiliar gerado offline pelo sistema ZiNC Decoracoes & Festas.',
    7.5,
    true,
    108,
  );

  return buildSinglePagePdf(cmds.join('\n'));
}
