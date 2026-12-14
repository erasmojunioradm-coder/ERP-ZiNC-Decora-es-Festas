import {formatBRL} from './money.js';
import {
  POS_PAYMENT_METHOD_OPTIONS,
  POS_SALE_KIND_LABELS,
  type PosClosingDiffResult,
  type PosPaymentMethodCode,
  type PosSaleKind,
} from './pos.js';

export interface PosReceiptLineItem {
  code: string;
  name: string;
  typeShortLabel: string;
  quantity: number;
  unitPriceCents: number;
  discountCents: number;
  totalCents: number;
  isRental?: boolean;
}

export interface PosReceiptTenderLine {
  paymentMethod: PosPaymentMethodCode;
  amountCents: number;
  installments?: number;
}

export interface PosReceiptInput {
  companyName: string;
  companyLegalName?: string | null;
  companyCnpj?: string | null;
  companyPhone?: string | null;
  companyAddress?: string | null;
  receiptFooterText?: string | null;
  saleCode: string;
  kind: PosSaleKind;
  issuedAtLabel: string;
  operatorName: string;
  customerName?: string | null;
  customerDocument?: string | null;
  customerPhone?: string | null;
  isRentalOrder?: boolean;
  rentalOrderCode?: string | null;
  pickupDate?: string | null;
  returnDate?: string | null;
  depositCents?: number;
  items: PosReceiptLineItem[];
  subtotalCents: number;
  discountCents: number;
  totalCents: number;
  paidCents: number;
  changeCents: number;
  tenders: PosReceiptTenderLine[];
  notes?: string | null;
}

export type EscPosPaperWidth = '58mm' | '80mm';

function asciiFallback(str: string): string {
  return str
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\u2014|\u2013/g, '-')
    .replace(/[^\x20-\x7e\n]/g, ' ');
}

function rowPair(left: string, right: string, cols: number): string {
  const r = right.slice(0, Math.floor(cols * 0.55));
  const maxLeft = Math.max(1, cols - r.length - 1);
  const l = left.slice(0, maxLeft);
  const gap = Math.max(1, cols - l.length - r.length);
  return l + ' '.repeat(gap) + r;
}

function wrapLines(text: string, cols: number): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const lines: string[] = [];
  let current = '';
  for (const w of words) {
    if (!current) {
      current = w.slice(0, cols);
    } else if (current.length + 1 + w.length <= cols) {
      current += ` ${w}`;
    } else {
      lines.push(current);
      current = w.slice(0, cols);
    }
  }
  if (current) lines.push(current);
  return lines;
}

function encodeBytesBase64(bytes: Uint8Array): string {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i] ?? 0;
    const b1 = i + 1 < bytes.length ? (bytes[i + 1] ?? 0) : 0;
    const b2 = i + 2 < bytes.length ? (bytes[i + 2] ?? 0) : 0;
    const has1 = i + 1 < bytes.length;
    const has2 = i + 2 < bytes.length;
    out += chars[b0 >> 2]!;
    out += chars[((b0 & 0x03) << 4) | (b1 >> 4)]!;
    out += has1 ? chars[((b1 & 0x0f) << 2) | (b2 >> 6)]! : '=';
    out += has2 ? chars[b2 & 0x3f]! : '=';
  }
  return out;
}

function methodLabel(code: PosPaymentMethodCode): string {
  return POS_PAYMENT_METHOD_OPTIONS.find((m) => m.code === code)?.shortLabel ?? code;
}

/**
 * Comando ESC/POS padrao Epson para abertura de gaveta de dinheiro ligada a impressora (pin 2).
 */
export function buildEscPosCashDrawerKickBytes(): Uint8Array {
  return new Uint8Array([0x1b, 0x70, 0x00, 0x19, 0xfa]);
}

/**
 * Gera buffer binario ESC/POS pronto para impressora termica 58mm ou 80mm,
 * incluindo texto formatado para preview e pulso opcional de abertura de gaveta.
 */
export function buildEscPosReceiptCommands(
  input: PosReceiptInput,
  options?: {paperWidth?: EscPosPaperWidth; kickCashDrawer?: boolean},
): {
  rawBytes: Uint8Array;
  base64: string;
  textPreview: string;
  paperWidth: EscPosPaperWidth;
  columns: number;
} {
  const paperWidth: EscPosPaperWidth = options?.paperWidth ?? '80mm';
  const cols = paperWidth === '58mm' ? 32 : 42;
  const sep = '-'.repeat(cols);
  const dblSep = '='.repeat(cols);

  const previewLines: string[] = [];
  const rawChunks: number[] = [];

  const pushBytes = (...b: number[]) => {
    for (const byte of b) rawChunks.push(byte & 0xff);
  };
  const pushAsciiLine = (line: string, recordPreview = true) => {
    const clean = asciiFallback(line);
    for (let i = 0; i < clean.length; i++) {
      rawChunks.push(clean.charCodeAt(i) & 0xff);
    }
    rawChunks.push(0x0a);
    if (recordPreview) previewLines.push(clean);
  };

  // Inicializar impressora
  pushBytes(0x1b, 0x40);
  if (options?.kickCashDrawer) {
    for (const b of buildEscPosCashDrawerKickBytes()) {
      rawChunks.push(b);
    }
  }

  // Cabecalho centralizado com nome em destaque
  pushBytes(0x1b, 0x61, 0x01); // center
  pushBytes(0x1d, 0x21, 0x01); // double height
  for (const l of wrapLines(input.companyName || 'ZiNC Decoracoes & Festas', cols)) {
    pushAsciiLine(l);
  }
  pushBytes(0x1d, 0x21, 0x00); // normal

  if (input.companyLegalName) {
    for (const l of wrapLines(input.companyLegalName, cols)) pushAsciiLine(l);
  }
  if (input.companyCnpj) pushAsciiLine(`CNPJ: ${input.companyCnpj}`);
  if (input.companyPhone) pushAsciiLine(`Tel: ${input.companyPhone}`);
  if (input.companyAddress) {
    for (const l of wrapLines(input.companyAddress, cols)) pushAsciiLine(l);
  }

  pushBytes(0x1b, 0x61, 0x00); // left
  pushAsciiLine(dblSep);
  pushBytes(0x1b, 0x45, 0x01); // bold on
  pushAsciiLine(rowPair(`CUPOM ${input.saleCode}`, POS_SALE_KIND_LABELS[input.kind], cols));
  pushBytes(0x1b, 0x45, 0x00); // bold off
  pushAsciiLine(`Emissao: ${input.issuedAtLabel}`);
  pushAsciiLine(`Operador: ${input.operatorName}`);
  pushAsciiLine(`Cliente: ${input.customerName || 'Consumidor Balcao'}`);
  if (input.customerDocument) pushAsciiLine(`Doc: ${input.customerDocument}`);

  if (input.isRentalOrder || input.pickupDate || input.returnDate) {
    pushAsciiLine(sep);
    if (input.rentalOrderCode) pushAsciiLine(`Locacao: ${input.rentalOrderCode}`);
    if (input.pickupDate) pushAsciiLine(`Retirada: ${input.pickupDate}`);
    if (input.returnDate) pushAsciiLine(`Devolucao prevista: ${input.returnDate}`);
    if ((input.depositCents ?? 0) > 0) {
      pushAsciiLine(rowPair('Caucao combinada:', formatBRL(input.depositCents ?? 0), cols));
    }
  }

  pushAsciiLine(sep);
  pushAsciiLine(rowPair('QTD x DESCRICAO', 'TOTAL', cols));
  pushAsciiLine(sep);

  for (const item of input.items) {
    const titleLines = wrapLines(`[${item.typeShortLabel}] ${item.name}`, cols);
    for (const tl of titleLines) pushAsciiLine(tl);
    const unitStr = `${item.quantity}x ${formatBRL(item.unitPriceCents)}`;
    const totStr = formatBRL(item.totalCents);
    pushAsciiLine(rowPair(`  ${unitStr}`, totStr, cols));
    if (item.discountCents > 0) {
      pushAsciiLine(rowPair('  Desconto item', `-${formatBRL(item.discountCents)}`, cols));
    }
  }

  pushAsciiLine(sep);
  pushAsciiLine(rowPair('Subtotal', formatBRL(input.subtotalCents), cols));
  if (input.discountCents > 0) {
    pushAsciiLine(rowPair('Descontos', `-${formatBRL(input.discountCents)}`, cols));
  }
  pushBytes(0x1b, 0x45, 0x01);
  pushAsciiLine(rowPair('TOTAL A PAGAR', formatBRL(input.totalCents), cols));
  pushBytes(0x1b, 0x45, 0x00);
  pushAsciiLine(sep);

  pushAsciiLine('FORMAS DE PAGAMENTO:');
  for (const t of input.tenders) {
    const lbl =
      t.installments && t.installments > 1
        ? `${methodLabel(t.paymentMethod)} (${t.installments}x)`
        : methodLabel(t.paymentMethod);
    pushAsciiLine(rowPair(`  ${lbl}`, formatBRL(t.amountCents), cols));
  }
  if (input.changeCents > 0) {
    pushAsciiLine(rowPair('Troco devolvido', formatBRL(input.changeCents), cols));
  }

  if (input.notes) {
    pushAsciiLine(sep);
    for (const l of wrapLines(`Obs: ${input.notes}`, cols)) pushAsciiLine(l);
  }

  pushAsciiLine(dblSep);
  pushBytes(0x1b, 0x61, 0x01); // center
  pushAsciiLine('Documento nao fiscal - Controle interno');
  if (input.receiptFooterText) {
    for (const l of wrapLines(input.receiptFooterText, cols)) pushAsciiLine(l);
  } else {
    pushAsciiLine('Obrigado pela preferencia!');
  }
  pushBytes(0x1b, 0x61, 0x00);

  // Avanco e corte parcial GS V 66 3
  pushBytes(0x0a, 0x0a, 0x0a, 0x1d, 0x56, 0x42, 0x03);

  const rawBytes = new Uint8Array(rawChunks);
  return {
    rawBytes,
    base64: encodeBytesBase64(rawBytes),
    textPreview: previewLines.join('\n'),
    paperWidth,
    columns: cols,
  };
}

export function buildWhatsAppPosReceiptUrl(input: PosReceiptInput): string {
  const digits = (input.customerPhone ?? '').replace(/\D+/g, '');
  const withCountry =
    digits.length === 10 || digits.length === 11
      ? `55${digits}`
      : digits.length >= 12
        ? digits
        : '';

  const lines: string[] = [
    `*${input.companyName || 'ZiNC Decorações & Festas'}*`,
    `Comprovante *${input.saleCode}* (${POS_SALE_KIND_LABELS[input.kind]})`,
    `Cliente: ${input.customerName || 'Consumidor Balcão'}`,
    `Data: ${input.issuedAtLabel}`,
    '',
    '*Itens:*',
    ...input.items.map(
      (i) =>
        `• ${i.quantity}x ${i.name} (${i.typeShortLabel}) = *${formatBRL(i.totalCents)}*`,
    ),
    '',
  ];

  if (input.discountCents > 0) {
    lines.push(`Desconto total: -${formatBRL(input.discountCents)}`);
  }
  lines.push(`*Total: ${formatBRL(input.totalCents)}*`);
  lines.push(
    `Pagamento: ${input.tenders
      .map((t) => `${methodLabel(t.paymentMethod)} ${formatBRL(t.amountCents)}`)
      .join(' + ')}`,
  );
  if (input.changeCents > 0) {
    lines.push(`Troco: ${formatBRL(input.changeCents)}`);
  }
  if (input.returnDate) {
    lines.push('', `📅 *Devolução prevista das peças:* ${input.returnDate}`);
  }
  lines.push('', 'Obrigado por escolher a ZiNC Decorações & Festas!');

  const text = encodeURIComponent(lines.join('\n'));
  return withCountry ? `https://wa.me/${withCountry}?text=${text}` : `https://wa.me/?text=${text}`;
}

// ============================================================================
// Gerador 100% offline de PDF 1.4 para Cupom (A4 / Termica 80mm) e Relatorio X/Z
// ============================================================================

function normalizeLatin1(text: string): string {
  return text
    .normalize('NFC')
    .replace(/\u2014|\u2013/g, '-')
    .replace(/\s+/g, ' ')
    .trim();
}

function escapePdfText(text: string, maxChars = 115): string {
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

function assembleSimplePdf(pages: string[], widthPt: number, heightPt: number): Uint8Array {
  const objects: string[] = [];
  const addObj = (body: string): number => {
    objects.push(body);
    return objects.length;
  };

  const fontRegularId = addObj('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
  const fontBoldId = addObj('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
  const fontMonoId = addObj('<< /Type /Font /Subtype /Type1 /BaseFont /Courier /Encoding /WinAnsiEncoding >>');

  const pageIds: number[] = [];
  const pagesObjIdPlaceholder = objects.length + 1 + pages.length * 2;

  for (const stream of pages) {
    const contentId = addObj(
      `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    );
    const pageId = addObj(
      `<< /Type /Page /Parent ${pagesObjIdPlaceholder} 0 R /MediaBox [0 0 ${widthPt.toFixed(2)} ${heightPt.toFixed(2)}] /Resources << /Font << /F1 ${fontRegularId} 0 R /F2 ${fontBoldId} 0 R /F3 ${fontMonoId} 0 R >> >> /Contents ${contentId} 0 R >>`,
    );
    pageIds.push(pageId);
  }

  const pagesId = addObj(
    `<< /Type /Pages /Kids [${pageIds.map((p) => `${p} 0 R`).join(' ')}] /Count ${pageIds.length} >>`,
  );
  const catalogId = addObj(`<< /Type /Catalog /Pages ${pagesId} 0 R >>`);

  const chunks: string[] = ['%PDF-1.4\n%\xFF\xFF\xFF\xFF\n'];
  const offsets: number[] = [0];
  let runningBytes = chunks[0]!.length;

  for (let i = 0; i < objects.length; i++) {
    offsets.push(runningBytes);
    const entry = `${i + 1} 0 obj\n${objects[i]!}\nendobj\n`;
    chunks.push(entry);
    runningBytes += entry.length;
  }

  const xrefStart = runningBytes;
  const xrefRows = [`xref`, `0 ${objects.length + 1}`, `0000000000 65535 f `];
  for (let i = 1; i <= objects.length; i++) {
    xrefRows.push(`${String(offsets[i]!).padStart(10, '0')} 00000 n `);
  }
  const trailer = [
    ...xrefRows,
    'trailer',
    `<< /Size ${objects.length + 1} /Root ${catalogId} 0 R >>`,
    'startxref',
    String(xrefStart),
    '%%EOF',
    '',
  ].join('\n');
  chunks.push(trailer);

  return encodeLatin1(chunks.join(''));
}

export function generatePosReceiptPdfBytes(
  input: PosReceiptInput,
  options?: {format?: 'A4' | 'THERMAL_80MM'},
): Uint8Array {
  const format = options?.format ?? 'A4';
  if (format === 'THERMAL_80MM') {
    const esc = buildEscPosReceiptCommands(input, {paperWidth: '80mm', kickCashDrawer: false});
    const lines = esc.textPreview.split('\n');
    const widthPt = 226.77; // 80mm
    const lineH = 11.5;
    const heightPt = Math.max(320, 48 + lines.length * lineH);
    const cmds: string[] = ['0 0 0 rg'];
    let y = heightPt - 24;
    for (const line of lines) {
      cmds.push(`BT /F3 7.8 Tf 12 ${y.toFixed(2)} Td (${escapePdfText(line, 50)}) Tj ET`);
      y -= lineH;
    }
    return assembleSimplePdf([cmds.join('\n')], widthPt, heightPt);
  }

  // A4 Comprovante completo de Balcao / Locacao
  const widthPt = 595.28;
  const heightPt = 841.89;
  const pages: string[] = [];
  let cmds: string[] = [];
  let y = 800;

  const drawText = (x: number, yPos: number, text: string, size = 9.5, bold = false) => {
    const font = bold ? 'F2' : 'F1';
    cmds.push(`BT /${font} ${size.toFixed(1)} Tf ${x.toFixed(1)} ${yPos.toFixed(1)} Td (${escapePdfText(text)}) Tj ET`);
  };
  const drawRule = (yPos: number) => {
    cmds.push(`0.85 0.87 0.90 RG 0.7 w 40 ${yPos.toFixed(1)} m 555 ${yPos.toFixed(1)} l S 0 0 0 RG`);
  };
  const ensureSpace = (needed: number) => {
    if (y - needed < 54) {
      pages.push(cmds.join('\n'));
      cmds = [];
      y = 800;
    }
  };

  // Tarja superior
  cmds.push('0.45 0.19 0.85 rg 40 760 515 52 re f');
  cmds.push('1 1 1 rg');
  drawText(52, 792, input.companyName || 'ZiNC Decorações & Festas', 15, true);
  drawText(
    52,
    774,
    `${input.companyLegalName || input.companyName || 'ZiNC'} · ${input.companyCnpj ? `CNPJ ${input.companyCnpj}` : 'Comprovante Interno PDV'}`,
    8.5,
    false,
  );
  drawText(415, 792, `CUPOM ${input.saleCode}`, 13, true);
  drawText(415, 774, POS_SALE_KIND_LABELS[input.kind], 9, false);
  cmds.push('0 0 0 rg');

  y = 738;
  drawText(40, y, `Emissao: ${input.issuedAtLabel}   |   Operador: ${input.operatorName}`, 9.5);
  y -= 15;
  drawText(
    40,
    y,
    `Cliente: ${input.customerName || 'Consumidor Balcão'}${input.customerDocument ? ` (${input.customerDocument})` : ''}${input.customerPhone ? ` · Tel: ${input.customerPhone}` : ''}`,
    9.5,
    true,
  );
  if (input.isRentalOrder || input.pickupDate || input.returnDate) {
    y -= 15;
    drawText(
      40,
      y,
      `Locação vinculada: ${input.rentalOrderCode || '-'} · Retirada: ${input.pickupDate || '-'} · Devolução: ${input.returnDate || '-'} · Caução: ${formatBRL(input.depositCents ?? 0)}`,
      9,
    );
  }

  y -= 12;
  drawRule(y);
  y -= 16;
  drawText(40, y, 'ITEM / CODIGO', 8.5, true);
  drawText(330, y, 'TIPO', 8.5, true);
  drawText(385, y, 'QTD', 8.5, true);
  drawText(425, y, 'UNITARIO', 8.5, true);
  drawText(495, y, 'TOTAL', 8.5, true);
  y -= 8;
  drawRule(y);
  y -= 14;

  for (const item of input.items) {
    ensureSpace(24);
    drawText(40, y, `${item.code} - ${item.name}`.slice(0, 52), 9);
    drawText(330, y, item.typeShortLabel, 8.5);
    drawText(388, y, String(item.quantity), 9);
    drawText(425, y, formatBRL(item.unitPriceCents), 9);
    drawText(495, y, formatBRL(item.totalCents), 9, true);
    y -= 15;
    if (item.discountCents > 0) {
      drawText(52, y, `Desconto no item: -${formatBRL(item.discountCents)}`, 8);
      y -= 12;
    }
  }

  ensureSpace(95);
  y -= 4;
  drawRule(y);
  y -= 18;
  drawText(360, y, `Subtotal:`, 9.5);
  drawText(485, y, formatBRL(input.subtotalCents), 9.5);
  y -= 15;
  if (input.discountCents > 0) {
    drawText(360, y, `Descontos:`, 9.5);
    drawText(485, y, `-${formatBRL(input.discountCents)}`, 9.5);
    y -= 15;
  }
  drawText(360, y, `TOTAL:`, 11.5, true);
  drawText(485, y, formatBRL(input.totalCents), 11.5, true);

  y -= 24;
  drawText(40, y, 'FORMAS DE PAGAMENTO:', 9, true);
  y -= 14;
  for (const t of input.tenders) {
    const lbl =
      t.installments && t.installments > 1
        ? `${methodLabel(t.paymentMethod)} (${t.installments}x)`
        : methodLabel(t.paymentMethod);
    drawText(48, y, `• ${lbl}: ${formatBRL(t.amountCents)}`, 9);
    y -= 13;
  }
  if (input.changeCents > 0) {
    drawText(48, y, `• Troco devolvido em dinheiro: ${formatBRL(input.changeCents)}`, 9, true);
    y -= 14;
  }

  if (input.notes) {
    y -= 8;
    drawText(40, y, `Observações: ${input.notes}`, 8.5);
    y -= 14;
  }

  y -= 14;
  drawRule(y);
  y -= 14;
  drawText(
    40,
    y,
    input.receiptFooterText ||
      'Documento de controle interno da loja ZiNC Decorações & Festas (nao possui valor fiscal).',
    8,
  );

  pages.push(cmds.join('\n'));
  return assembleSimplePdf(pages, widthPt, heightPt);
}

export interface PosXOrZReportInput {
  reportKind: 'X' | 'Z';
  companyName: string;
  sessionCode: string;
  registerName: string;
  accountName: string;
  operatorName: string;
  openedAtLabel: string;
  closedAtLabel?: string | null;
  generatedAtLabel: string;
  salesCount: number;
  cancelledCount: number;
  returnsCount: number;
  grossSalesCents: number;
  discountsCents: number;
  netSalesCents: number;
  closingSummary: PosClosingDiffResult;
  notes?: string | null;
}

export function generatePosReportPdfBytes(input: PosXOrZReportInput): Uint8Array {
  const widthPt = 595.28;
  const heightPt = 841.89;
  const cmds: string[] = [];

  const drawText = (x: number, yPos: number, text: string, size = 9.5, bold = false) => {
    const font = bold ? 'F2' : 'F1';
    cmds.push(`BT /${font} ${size.toFixed(1)} Tf ${x.toFixed(1)} ${yPos.toFixed(1)} Td (${escapePdfText(text)}) Tj ET`);
  };
  const drawRule = (yPos: number) => {
    cmds.push(`0.85 0.87 0.90 RG 0.7 w 40 ${yPos.toFixed(1)} m 555 ${yPos.toFixed(1)} l S 0 0 0 RG`);
  };

  cmds.push('0.14 0.16 0.24 rg 40 755 515 56 re f 1 1 1 rg');
  drawText(52, 790, `RELATÓRIO ${input.reportKind} — ${input.reportKind === 'X' ? 'CONFERÊNCIA PARCIAL DO CAIXA' : 'ENCERRAMENTO / FECHAMENTO DO CAIXA'}`, 12, true);
  drawText(52, 770, `${input.companyName} · Sessão ${input.sessionCode} · Terminal: ${input.registerName}`, 9);
  cmds.push('0 0 0 rg');

  let y = 732;
  drawText(40, y, `Conta vinculada: ${input.accountName}   |   Operador: ${input.operatorName}`, 9.5);
  y -= 15;
  drawText(
    40,
    y,
    `Abertura: ${input.openedAtLabel}${input.closedAtLabel ? `   |   Fechamento: ${input.closedAtLabel}` : ''}   |   Emitido: ${input.generatedAtLabel}`,
    9,
  );
  y -= 15;
  drawRule(y);
  y -= 18;

  drawText(40, y, 'RESUMO OPERACIONAL DA SESSÃO', 10, true);
  y -= 16;
  drawText(40, y, `Vendas concluídas: ${input.salesCount}   |   Canceladas: ${input.cancelledCount}   |   Devoluções/Trocas: ${input.returnsCount}`, 9.5);
  y -= 15;
  drawText(
    40,
    y,
    `Bruto: ${formatBRL(input.grossSalesCents)}   |   Descontos: ${formatBRL(input.discountsCents)}   |   Líquido: ${formatBRL(input.netSalesCents)}`,
    9.5,
    true,
  );
  y -= 14;
  drawRule(y);
  y -= 18;

  const cs = input.closingSummary;
  drawText(40, y, 'MOVIMENTAÇÃO DA GAVETA DE DINHEIRO', 10, true);
  y -= 16;
  drawText(40, y, `Fundo de troco inicial: ${formatBRL(cs.openingFloatCents)}`, 9.5);
  drawText(310, y, `Vendas líquidas em dinheiro: ${formatBRL(cs.cashSalesNetCents)}`, 9.5);
  y -= 15;
  drawText(40, y, `Suprimentos (reforços): +${formatBRL(cs.suprimentoCents)}`, 9.5);
  drawText(310, y, `Sangrias (retiradas): -${formatBRL(cs.sangriaCents)}`, 9.5);
  y -= 15;
  drawText(40, y, `Estornos em dinheiro: -${formatBRL(cs.cashRefundsCents)}`, 9.5);
  drawText(310, y, `Saldo esperado na gaveta: ${formatBRL(cs.expectedCashCents)}`, 9.5, true);
  y -= 14;
  drawRule(y);
  y -= 18;

  drawText(40, y, 'CONFERÊNCIA POR FORMA DE PAGAMENTO', 10, true);
  y -= 16;
  drawText(40, y, 'FORMA DE PAGAMENTO', 8.5, true);
  drawText(270, y, 'ESPERADO SISTEMA', 8.5, true);
  drawText(385, y, 'CONTADO CAIXA', 8.5, true);
  drawText(485, y, 'DIFERENÇA', 8.5, true);
  y -= 8;
  drawRule(y);
  y -= 14;

  for (const row of cs.methodBreakdown) {
    drawText(40, y, row.label, 9);
    drawText(270, y, formatBRL(row.expectedCents), 9);
    drawText(385, y, input.reportKind === 'Z' ? formatBRL(row.countedCents) : '-', 9);
    drawText(
      485,
      y,
      input.reportKind === 'Z'
        ? `${row.differenceCents >= 0 ? '+' : ''}${formatBRL(row.differenceCents)}`
        : '-',
      9,
      row.differenceCents !== 0,
    );
    y -= 15;
  }

  y -= 4;
  drawRule(y);
  y -= 18;
  drawText(40, y, 'TOTAIS', 10, true);
  drawText(270, y, formatBRL(cs.expectedTotalCents), 10, true);
  drawText(385, y, input.reportKind === 'Z' ? formatBRL(cs.countedTotalCents) : '-', 10, true);
  drawText(
    485,
    y,
    input.reportKind === 'Z'
      ? `${cs.totalDifferenceCents >= 0 ? '+' : ''}${formatBRL(cs.totalDifferenceCents)}`
      : '-',
    10,
    true,
  );

  if (input.notes) {
    y -= 24;
    drawText(40, y, `Observações do fechamento: ${input.notes}`, 9);
  }

  y -= 48;
  drawRule(y);
  cmds.push(`0.7 0.7 0.7 RG 40 ${y.toFixed(1)} m 250 ${y.toFixed(1)} l S`);
  drawText(40, y - 14, `Assinatura do Operador (${input.operatorName})`, 8.5);
  drawText(330, y - 14, 'Conferência Gerência / Dono', 8.5);

  return assembleSimplePdf([cmds.join('\n')], widthPt, heightPt);
}

export function normalizePosMethodMap(raw: Record<string, unknown>): Partial<Record<PosPaymentMethodCode, number>> {
  const out: Partial<Record<PosPaymentMethodCode, number>> = {};
  for (const opt of POS_PAYMENT_METHOD_OPTIONS) {
    const val = raw[opt.code];
    if (typeof val === 'number' && Number.isFinite(val)) {
      out[opt.code] = Math.max(0, Math.round(val));
    }
  }
  return out;
}
