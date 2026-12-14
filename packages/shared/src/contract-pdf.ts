import {CONTRACT_LEGAL_REVIEW_NOTICE} from './contracts.js';
import {formatBRL} from './money.js';
import type {DecodedRasterImage, PngDecoderFn} from './quote-pdf.js';

export interface ContractPdfItem {
  code: string;
  name: string;
  typeLabel: string;
  quantity: number;
  days: number;
  unitPriceCents: number;
  totalCents: number;
  replacementValueCents?: number;
  photoDataUrl?: string | null;
}

export interface ContractPdfInstallment {
  installmentNumber: number;
  totalInstallments: number;
  dueDate: string;
  amountCents: number;
  statusLabel: string;
}

export interface ContractPdfOptions {
  companyName: string;
  companyLegalName?: string | null;
  companyCnpj?: string | null;
  companyPhone?: string | null;
  companyAddress?: string | null;
  companyResponsibleName?: string | null;
  companyResponsibleCpf?: string | null;
  companyLogoDataUrl?: string | null;

  contractCode: string;
  versionNumber: number;
  contractTypeLabel: string;
  statusLabel: string;
  issuedAtDate: string;

  customerName: string;
  customerDocument?: string | null;
  customerPhone?: string | null;
  customerEmail?: string | null;
  customerAddress?: string | null;

  pickupDate?: string | null;
  pickupTime?: string | null;
  returnDate?: string | null;
  returnTime?: string | null;
  deliveryModeLabel?: string | null;

  totalCents: number;
  depositCents: number;
  signalCents: number;
  paymentSummary: string;

  renderedBody: string;
  items: ContractPdfItem[];
  installments: ContractPdfInstallment[];
  checklistLines?: string[];

  signatureInfo?: {
    signed: boolean;
    methodLabel?: string | null;
    signedAtSP?: string | null;
    signerName?: string | null;
    signerDocument?: string | null;
    signedIp?: string | null;
    documentHash?: string | null;
    signatureImageDataUrl?: string | null;
    physicalAttachmentName?: string | null;
  };

  decodePng?: PngDecoderFn;
}

function normalizeLatin1(text: string): string {
  return text
    .normalize('NFC')
    .replace(/\u2014|\u2013/g, '-')
    .replace(/\u2022/g, '*')
    .trim();
}

function escapePdfText(text: string, maxChars = 115): string {
  const safe = normalizeLatin1(text).replace(/\s+/g, ' ').slice(0, maxChars);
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

function decodeBase64ToBytes(b64: string): Uint8Array | null {
  try {
    const clean = b64.replace(/\s+/g, '');
    const binary = globalThis.atob(clean);
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      out[i] = binary.charCodeAt(i);
    }
    return out;
  } catch {
    return null;
  }
}

function parseJpegDimensions(
  bytes: Uint8Array,
): {width: number; height: number; components: number} | null {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) {
    return null;
  }
  let offset = 2;
  while (offset + 4 < bytes.length) {
    if (bytes[offset] !== 0xff) {
      offset++;
      continue;
    }
    const marker = bytes[offset + 1]!;
    if (marker === 0xd9 || marker === 0xda) break;
    if (marker === 0x00 || (marker >= 0xd0 && marker <= 0xd8)) {
      offset += 2;
      continue;
    }
    if (offset + 3 >= bytes.length) break;
    const segLen = ((bytes[offset + 2]! << 8) | bytes[offset + 3]!) >>> 0;
    if (segLen < 2) break;
    if (
      (marker >= 0xc0 && marker <= 0xc3) ||
      (marker >= 0xc5 && marker <= 0xc7) ||
      (marker >= 0xc9 && marker <= 0xcb) ||
      (marker >= 0xcd && marker <= 0xcf)
    ) {
      if (offset + 8 < bytes.length) {
        const height = (bytes[offset + 5]! << 8) | bytes[offset + 6]!;
        const width = (bytes[offset + 7]! << 8) | bytes[offset + 8]!;
        const components = bytes[offset + 9] ?? 3;
        if (width > 0 && height > 0) {
          return {width, height, components};
        }
      }
      return null;
    }
    offset += 2 + segLen;
  }
  return null;
}

function decodeDataUrlForPdf(
  dataUrl: string | null | undefined,
  decodePng?: PngDecoderFn,
): DecodedRasterImage | null {
  if (!dataUrl) return null;
  const match = /^data:image\/(jpeg|jpg|png);base64,([A-Za-z0-9+/=]+)$/i.exec(dataUrl.trim());
  if (!match) return null;
  const kind = match[1]!.toLowerCase();
  const raw = decodeBase64ToBytes(match[2]!);
  if (!raw || raw.length < 16) return null;

  if (kind === 'jpeg' || kind === 'jpg') {
    const dims = parseJpegDimensions(raw);
    if (!dims || (dims.components !== 1 && dims.components !== 3)) {
      return null;
    }
    return {
      width: dims.width,
      height: dims.height,
      colorSpace: dims.components === 1 ? 'DeviceGray' : 'DeviceRGB',
      bytes: raw,
      filter: 'DCTDecode',
    };
  }

  if (kind === 'png' && decodePng) {
    const decoded = decodePng(raw);
    if (!decoded || decoded.width <= 0 || decoded.height <= 0) return null;
    return {
      width: decoded.width,
      height: decoded.height,
      colorSpace: 'DeviceRGB',
      bytes: decoded.rgbBytes,
      filter: 'None',
    };
  }

  return null;
}

function wrapContractTextLines(body: string, maxChars = 94): Array<{text: string; bold: boolean}> {
  const out: Array<{text: string; bold: boolean}> = [];
  const paragraphs = body.replace(/\r\n/g, '\n').split('\n');

  for (const rawParagraph of paragraphs) {
    const line = rawParagraph.trim();
    if (!line) {
      out.push({text: '', bold: false});
      continue;
    }
    const isHeading =
      /^(CONTRATO|ADITIVO|\d+\.\s+[A-Z0-9\s,./-]+|CLAUSULA)/i.test(line) && line.length <= 92;

    const words = line.split(/\s+/);
    let current = '';
    for (const w of words) {
      if (!current) {
        current = w;
      } else if (current.length + 1 + w.length <= maxChars) {
        current = `${current} ${w}`;
      } else {
        out.push({text: current, bold: isHeading});
        current = w;
      }
    }
    if (current) {
      out.push({text: current, bold: isHeading});
    }
  }

  return out;
}

/**
 * Gera PDF A4 Retrato profissional e 100% offline para Contrato da ZiNC Decorações & Festas,
 * com logotipo, numeração exclusiva, cláusulas renderizadas, tabela de itens com fotos,
 * cronograma de parcelas, checklist de retirada e selo/assinatura digital ou espaço físico.
 */
export function generateContractPdfBytes(options: ContractPdfOptions): Uint8Array {
  const pageWidth = 595.28;
  const pageHeight = 841.89;
  const marginX = 34;
  const usableWidth = pageWidth - marginX * 2;
  const minY = 52;

  interface RegisteredImage {
    name: string;
    image: DecodedRasterImage;
    objNum: number;
  }

  const registeredImages: RegisteredImage[] = [];
  let imageCounter = 0;

  const tryRegisterImage = (dataUrl: string | null | undefined): string | null => {
    const decoded = decodeDataUrlForPdf(dataUrl, options.decodePng);
    if (!decoded) return null;
    imageCounter += 1;
    const name = `/Im${imageCounter}`;
    registeredImages.push({name, image: decoded, objNum: 0});
    return name;
  };

  const logoImgName = tryRegisterImage(options.companyLogoDataUrl);
  const itemImgNames = options.items.map((item) => tryRegisterImage(item.photoDataUrl));
  const signatureImgName = tryRegisterImage(options.signatureInfo?.signatureImageDataUrl);

  // Construção paginada dinâmica baseada no cursor vertical curY
  const pagesOps: string[][] = [];
  let currentOps: string[] = [];
  let curY = pageHeight - 106;

  const drawHeader = (ops: string[], isFirstPage: boolean) => {
    ops.push('q 0.486 0.227 0.929 rg');
    ops.push(`${marginX} ${pageHeight - 92} ${usableWidth} 62 re f Q`);

    let textStartX = marginX + 14;
    if (logoImgName && isFirstPage) {
      ops.push('q 1 1 1 rg');
      ops.push(`${marginX + 10} ${pageHeight - 85} 48 48 re f Q`);
      ops.push('q');
      ops.push(`44 0 0 44 ${marginX + 12} ${pageHeight - 83} cm`);
      ops.push(`${logoImgName} Do`);
      ops.push('Q');
      textStartX = marginX + 68;
    }

    ops.push('BT /F2 12.5 Tf 1 1 1 rg');
    ops.push(
      `1 0 0 1 ${textStartX} ${pageHeight - 50} Tm (${escapePdfText(options.companyName || 'ZiNC Decoracoes & Festas', 42)}) Tj`,
    );
    ops.push('ET');

    const companySub = [
      options.companyCnpj ? `CNPJ: ${options.companyCnpj}` : null,
      options.companyPhone ? `Tel: ${options.companyPhone}` : null,
    ]
      .filter(Boolean)
      .join(' | ');
    if (companySub) {
      ops.push('BT /F1 8 Tf 0.95 0.92 1 rg');
      ops.push(`1 0 0 1 ${textStartX} ${pageHeight - 64} Tm (${escapePdfText(companySub, 62)}) Tj`);
      ops.push('ET');
    }
    if (options.companyAddress) {
      ops.push('BT /F1 7.3 Tf 0.92 0.88 1 rg');
      ops.push(
        `1 0 0 1 ${textStartX} ${pageHeight - 77} Tm (${escapePdfText(options.companyAddress, 72)}) Tj`,
      );
      ops.push('ET');
    }

    const versionSuffix = options.versionNumber > 1 ? ` (v${options.versionNumber})` : '';
    ops.push('BT /F2 10.5 Tf 1 1 1 rg');
    ops.push(
      `1 0 0 1 ${pageWidth - marginX - 165} ${pageHeight - 50} Tm (${escapePdfText(`CONTRATO ${options.contractCode}${versionSuffix}`, 30)}) Tj`,
    );
    ops.push('ET');

    ops.push('BT /F1 7.8 Tf 0.95 0.92 1 rg');
    ops.push(
      `1 0 0 1 ${pageWidth - marginX - 165} ${pageHeight - 64} Tm (${escapePdfText(options.contractTypeLabel, 38)}) Tj`,
    );
    ops.push('ET');

    ops.push('BT /F1 7.5 Tf 0.92 0.88 1 rg');
    ops.push(
      `1 0 0 1 ${pageWidth - marginX - 165} ${pageHeight - 77} Tm (${escapePdfText(`Status: ${options.statusLabel} | Emissao: ${options.issuedAtDate}`, 38)}) Tj`,
    );
    ops.push('ET');
  };

  const startNewPage = (isFirst = false) => {
    if (currentOps.length > 0) {
      pagesOps.push(currentOps);
    }
    currentOps = [];
    drawHeader(currentOps, isFirst);
    curY = pageHeight - 106;
  };

  const ensureSpace = (neededHeight: number) => {
    if (curY - neededHeight < minY) {
      startNewPage(false);
    }
  };

  // Página 1
  startNewPage(true);

  // Aviso jurídico destacado
  currentOps.push('q 1.00 0.97 0.90 rg 0.92 0.72 0.30 RG 0.7 w');
  currentOps.push(`${marginX} ${curY - 26} ${usableWidth} 26 re B Q`);
  currentOps.push('BT /F2 7.2 Tf 0.55 0.33 0.04 rg');
  currentOps.push(
    `1 0 0 1 ${marginX + 8} ${curY - 15} Tm (${escapePdfText(CONTRACT_LEGAL_REVIEW_NOTICE, 118)}) Tj`,
  );
  currentOps.push('ET');
  curY -= 36;

  // Bloco Partes e Resumo Financeiro
  ensureSpace(96);
  currentOps.push('q 0.98 0.98 0.99 rg 0.86 0.88 0.92 RG 0.7 w');
  currentOps.push(`${marginX} ${curY - 88} ${usableWidth} 88 re B Q`);

  currentOps.push('BT /F2 8.5 Tf 0.12 0.16 0.24 rg');
  currentOps.push(
    `1 0 0 1 ${marginX + 10} ${curY - 15} Tm (${escapePdfText(`Contratante: ${options.customerName}`, 64)}) Tj`,
  );
  currentOps.push('ET');

  const docPhone = [
    options.customerDocument ? `CPF/CNPJ: ${options.customerDocument}` : null,
    options.customerPhone ? `Fone: ${options.customerPhone}` : null,
    options.customerEmail ? `E-mail: ${options.customerEmail}` : null,
  ]
    .filter(Boolean)
    .join(' | ');
  if (docPhone) {
    currentOps.push('BT /F1 7.6 Tf 0.32 0.37 0.46 rg');
    currentOps.push(
      `1 0 0 1 ${marginX + 10} ${curY - 28} Tm (${escapePdfText(docPhone, 92)}) Tj`,
    );
    currentOps.push('ET');
  }

  if (options.customerAddress) {
    currentOps.push('BT /F1 7.4 Tf 0.38 0.43 0.52 rg');
    currentOps.push(
      `1 0 0 1 ${marginX + 10} ${curY - 40} Tm (${escapePdfText(`Endereco: ${options.customerAddress}`, 95)}) Tj`,
    );
    currentOps.push('ET');
  }

  const periodStr =
    options.pickupDate && options.returnDate
      ? `Retirada/Entrega: ${options.pickupDate} ${options.pickupTime ?? '09:00'}  |  Devolucao: ${options.returnDate} ${options.returnTime ?? '18:00'}${options.deliveryModeLabel ? ` (${options.deliveryModeLabel})` : ''}`
      : 'Operacao sem janela de devolucao de acervo.';
  currentOps.push('BT /F2 7.6 Tf 0.35 0.16 0.65 rg');
  currentOps.push(
    `1 0 0 1 ${marginX + 10} ${curY - 55} Tm (${escapePdfText(periodStr, 96)}) Tj`,
  );
  currentOps.push('ET');

  const finStr = `Valor Total: ${formatBRL(options.totalCents)}  |  Caucao: ${formatBRL(options.depositCents)}  |  Sinal: ${formatBRL(options.signalCents)}  |  ${options.paymentSummary}`;
  currentOps.push('BT /F2 7.6 Tf 0.14 0.18 0.28 rg');
  currentOps.push(
    `1 0 0 1 ${marginX + 10} ${curY - 70} Tm (${escapePdfText(finStr, 98)}) Tj`,
  );
  currentOps.push('ET');

  curY -= 100;

  // Tabela de Itens Contratados com fotos
  if (options.items.length > 0) {
    ensureSpace(64);
    currentOps.push('BT /F2 9 Tf 0.32 0.16 0.62 rg');
    currentOps.push(`1 0 0 1 ${marginX} ${curY - 12} Tm (1. QUADRO RESUMO DE ITENS E VALORES) Tj`);
    currentOps.push('ET');
    curY -= 18;

    const drawItemsTableHeader = () => {
      currentOps.push('q 0.94 0.95 0.98 rg 0.82 0.85 0.90 RG 0.6 w');
      currentOps.push(`${marginX} ${curY - 18} ${usableWidth} 18 re B Q`);
      currentOps.push('BT /F2 7.2 Tf 0.15 0.20 0.28 rg');
      currentOps.push(`1 0 0 1 ${marginX + 8} ${curY - 12} Tm (Foto / Item Contratado) Tj`);
      currentOps.push(`1 0 0 1 ${marginX + 275} ${curY - 12} Tm (Qtd / Dias) Tj`);
      currentOps.push(`1 0 0 1 ${marginX + 340} ${curY - 12} Tm (Reposicao) Tj`);
      currentOps.push(`1 0 0 1 ${marginX + 412} ${curY - 12} Tm (Unitario) Tj`);
      currentOps.push(`1 0 0 1 ${marginX + 472} ${curY - 12} Tm (Subtotal) Tj`);
      currentOps.push('ET');
      curY -= 18;
    };

    drawItemsTableHeader();
    const rowH = 38;

    options.items.forEach((item, idx) => {
      if (curY - rowH < minY) {
        startNewPage(false);
        drawItemsTableHeader();
      }
      const imgName = itemImgNames[idx] ?? null;
      const yBottom = curY - rowH;

      if (idx % 2 === 1) {
        currentOps.push('q 0.985 0.985 0.995 rg');
        currentOps.push(`${marginX} ${yBottom} ${usableWidth} ${rowH} re f Q`);
      }
      currentOps.push('q 0.88 0.90 0.94 RG 0.5 w');
      currentOps.push(`${marginX} ${yBottom} m ${marginX + usableWidth} ${yBottom} l S Q`);

      const thumbX = marginX + 6;
      const thumbY = yBottom + 4;
      currentOps.push('q 0.95 0.95 0.97 rg 0.82 0.85 0.90 RG 0.5 w');
      currentOps.push(`${thumbX} ${thumbY} 30 30 re B Q`);
      if (imgName) {
        currentOps.push('q');
        currentOps.push(`28 0 0 28 ${thumbX + 1} ${thumbY + 1} cm`);
        currentOps.push(`${imgName} Do`);
        currentOps.push('Q');
      } else {
        currentOps.push('BT /F2 6.5 Tf 0.55 0.50 0.70 rg');
        currentOps.push(`1 0 0 1 ${thumbX + 6} ${thumbY + 12} Tm (ZiNC) Tj`);
        currentOps.push('ET');
      }

      currentOps.push('BT /F2 7.8 Tf 0.10 0.14 0.22 rg');
      currentOps.push(`1 0 0 1 ${marginX + 42} ${curY - 14} Tm (${escapePdfText(item.name, 42)}) Tj`);
      currentOps.push('ET');

      currentOps.push('BT /F1 6.9 Tf 0.42 0.47 0.55 rg');
      currentOps.push(
        `1 0 0 1 ${marginX + 42} ${curY - 26} Tm (${escapePdfText(`${item.code} · ${item.typeLabel}`, 42)}) Tj`,
      );
      currentOps.push('ET');

      currentOps.push('BT /F1 7.4 Tf 0.22 0.27 0.35 rg');
      currentOps.push(
        `1 0 0 1 ${marginX + 275} ${curY - 20} Tm (${escapePdfText(`${item.quantity}x / ${item.days}d`, 14)}) Tj`,
      );
      currentOps.push(
        `1 0 0 1 ${marginX + 340} ${curY - 20} Tm (${escapePdfText(
          item.replacementValueCents && item.replacementValueCents > 0
            ? formatBRL(item.replacementValueCents)
            : '-',
          14,
        )}) Tj`,
      );
      currentOps.push(
        `1 0 0 1 ${marginX + 412} ${curY - 20} Tm (${escapePdfText(formatBRL(item.unitPriceCents), 13)}) Tj`,
      );
      currentOps.push('ET');

      currentOps.push('BT /F2 7.6 Tf 0.10 0.14 0.22 rg');
      currentOps.push(
        `1 0 0 1 ${marginX + 472} ${curY - 20} Tm (${escapePdfText(formatBRL(item.totalCents), 13)}) Tj`,
      );
      currentOps.push('ET');

      curY = yBottom;
    });

    curY -= 14;
  }

  // Cronograma de Parcelas (se houver)
  if (options.installments.length > 0) {
    ensureSpace(46);
    currentOps.push('BT /F2 9 Tf 0.32 0.16 0.62 rg');
    currentOps.push(`1 0 0 1 ${marginX} ${curY - 12} Tm (2. CRONOGRAMA DE PARCELAS E RECEBIMENTOS) Tj`);
    currentOps.push('ET');
    curY -= 18;

    currentOps.push('q 0.94 0.95 0.98 rg 0.82 0.85 0.90 RG 0.6 w');
    currentOps.push(`${marginX} ${curY - 16} ${usableWidth} 16 re B Q`);
    currentOps.push('BT /F2 7.2 Tf 0.15 0.20 0.28 rg');
    currentOps.push(`1 0 0 1 ${marginX + 8} ${curY - 11} Tm (Parcela) Tj`);
    currentOps.push(`1 0 0 1 ${marginX + 130} ${curY - 11} Tm (Vencimento) Tj`);
    currentOps.push(`1 0 0 1 ${marginX + 260} ${curY - 11} Tm (Situacao) Tj`);
    currentOps.push(`1 0 0 1 ${marginX + 430} ${curY - 11} Tm (Valor) Tj`);
    currentOps.push('ET');
    curY -= 16;

    for (const inst of options.installments) {
      ensureSpace(18);
      currentOps.push('q 0.88 0.90 0.94 RG 0.4 w');
      currentOps.push(`${marginX} ${curY - 16} m ${marginX + usableWidth} ${curY - 16} l S Q`);
      currentOps.push('BT /F1 7.4 Tf 0.18 0.22 0.30 rg');
      currentOps.push(
        `1 0 0 1 ${marginX + 8} ${curY - 11} Tm (${escapePdfText(`Parcela ${inst.installmentNumber}/${inst.totalInstallments}`, 20)}) Tj`,
      );
      currentOps.push(`1 0 0 1 ${marginX + 130} ${curY - 11} Tm (${escapePdfText(inst.dueDate, 16)}) Tj`);
      currentOps.push(
        `1 0 0 1 ${marginX + 260} ${curY - 11} Tm (${escapePdfText(inst.statusLabel, 26)}) Tj`,
      );
      currentOps.push(
        `1 0 0 1 ${marginX + 430} ${curY - 11} Tm (${escapePdfText(formatBRL(inst.amountCents), 16)}) Tj`,
      );
      currentOps.push('ET');
      curY -= 16;
    }

    curY -= 14;
  }

  // Texto integral e cláusulas do contrato
  ensureSpace(36);
  currentOps.push('BT /F2 9 Tf 0.32 0.16 0.62 rg');
  currentOps.push(`1 0 0 1 ${marginX} ${curY - 12} Tm (3. CLAUSULAS E CONDICOES DO CONTRATO) Tj`);
  currentOps.push('ET');
  curY -= 20;

  const textLines = wrapContractTextLines(options.renderedBody, 94);
  for (const tl of textLines) {
    if (!tl.text) {
      curY -= 6;
      continue;
    }
    ensureSpace(14);
    currentOps.push(
      `BT ${tl.bold ? '/F2 7.8 Tf 0.12 0.16 0.24 rg' : '/F1 7.5 Tf 0.20 0.24 0.32 rg'}`,
    );
    currentOps.push(`1 0 0 1 ${marginX} ${curY - 10} Tm (${escapePdfText(tl.text, 98)}) Tj`);
    currentOps.push('ET');
    curY -= 12.5;
  }

  curY -= 12;

  // Checklist de Retirada / Termo de Responsabilidade
  if (options.checklistLines && options.checklistLines.length > 0) {
    ensureSpace(48);
    currentOps.push('BT /F2 9 Tf 0.32 0.16 0.62 rg');
    currentOps.push(
      `1 0 0 1 ${marginX} ${curY - 12} Tm (4. CHECKLIST DE CONFERENCIA E TERMO DE RESPONSABILIDADE) Tj`,
    );
    currentOps.push('ET');
    curY -= 18;

    for (const cLine of options.checklistLines.slice(0, 20)) {
      ensureSpace(14);
      currentOps.push('BT /F1 7.3 Tf 0.22 0.26 0.34 rg');
      currentOps.push(`1 0 0 1 ${marginX + 4} ${curY - 10} Tm (${escapePdfText(`[ ] ${cLine}`, 96)}) Tj`);
      currentOps.push('ET');
      curY -= 12.5;
    }
    curY -= 10;
  }

  // Bloco final de assinaturas e carimbo criptográfico
  ensureSpace(142);
  const sigBoxH = 132;
  const sigTop = curY;
  const sigBottom = sigTop - sigBoxH;

  currentOps.push('q 0.98 0.97 1.00 rg 0.78 0.72 0.94 RG 0.8 w');
  currentOps.push(`${marginX} ${sigBottom} ${usableWidth} ${sigBoxH} re B Q`);

  currentOps.push('BT /F2 8.5 Tf 0.36 0.16 0.68 rg');
  currentOps.push(
    `1 0 0 1 ${marginX + 12} ${sigTop - 16} Tm (ASSINATURAS E PROVA DE AUTENTICIDADE) Tj`,
  );
  currentOps.push('ET');

  // Coluna esquerda: CONTRATADA
  currentOps.push('q 0.60 0.65 0.72 RG 0.6 w');
  currentOps.push(`${marginX + 16} ${sigBottom + 44} m ${marginX + 235} ${sigBottom + 44} l S Q`);
  currentOps.push('BT /F2 7.5 Tf 0.15 0.20 0.28 rg');
  currentOps.push(
    `1 0 0 1 ${marginX + 16} ${sigBottom + 32} Tm (${escapePdfText(options.companyName, 36)}) Tj`,
  );
  currentOps.push('ET');
  currentOps.push('BT /F1 7 Tf 0.40 0.45 0.54 rg');
  currentOps.push(
    `1 0 0 1 ${marginX + 16} ${sigBottom + 21} Tm (${escapePdfText(
      `Responsavel: ${options.companyResponsibleName || 'Administracao da Loja'}`,
      38,
    )}) Tj`,
  );
  currentOps.push('ET');

  // Coluna direita: CONTRATANTE (digital ou linha física)
  const rightColX = marginX + 258;
  if (options.signatureInfo?.signed) {
    if (signatureImgName) {
      currentOps.push('q 1 1 1 rg 0.84 0.86 0.90 RG 0.5 w');
      currentOps.push(`${rightColX} ${sigBottom + 48} 195 56 re B Q`);
      currentOps.push('q');
      currentOps.push(`185 0 0 50 ${rightColX + 5} ${sigBottom + 51} cm`);
      currentOps.push(`${signatureImgName} Do`);
      currentOps.push('Q');
    } else {
      currentOps.push('q 0.94 0.99 0.95 rg 0.65 0.86 0.72 RG 0.6 w');
      currentOps.push(`${rightColX} ${sigBottom + 52} 245 48 re B Q`);
      currentOps.push('BT /F2 7.5 Tf 0.08 0.48 0.24 rg');
      currentOps.push(
        `1 0 0 1 ${rightColX + 10} ${sigBottom + 80} Tm (${escapePdfText(
          options.signatureInfo.physicalAttachmentName
            ? `DOCUMENTO FISICO ASSINADO ANEXADO`
            : `ASSINADO DIGITALMENTE`,
          38,
        )}) Tj`,
      );
      currentOps.push('ET');
      if (options.signatureInfo.physicalAttachmentName) {
        currentOps.push('BT /F1 7 Tf 0.16 0.38 0.24 rg');
        currentOps.push(
          `1 0 0 1 ${rightColX + 10} ${sigBottom + 66} Tm (${escapePdfText(
            `Arquivo: ${options.signatureInfo.physicalAttachmentName}`,
            42,
          )}) Tj`,
        );
        currentOps.push('ET');
      }
    }

    currentOps.push('BT /F2 7.4 Tf 0.12 0.16 0.24 rg');
    currentOps.push(
      `1 0 0 1 ${rightColX} ${sigBottom + 36} Tm (${escapePdfText(
        `Assinante: ${options.signatureInfo.signerName || options.customerName}`,
        44,
      )}) Tj`,
    );
    currentOps.push('ET');

    const proofMeta = [
      options.signatureInfo.methodLabel,
      options.signatureInfo.signedAtSP ? `Em: ${options.signatureInfo.signedAtSP}` : null,
      options.signatureInfo.signedIp ? `IP: ${options.signatureInfo.signedIp}` : null,
    ]
      .filter(Boolean)
      .join(' · ');
    currentOps.push('BT /F1 6.8 Tf 0.35 0.40 0.48 rg');
    currentOps.push(
      `1 0 0 1 ${rightColX} ${sigBottom + 25} Tm (${escapePdfText(proofMeta, 54)}) Tj`,
    );
    currentOps.push('ET');

    if (options.signatureInfo.documentHash) {
      currentOps.push('BT /F1 6.4 Tf 0.38 0.22 0.64 rg');
      currentOps.push(
        `1 0 0 1 ${marginX + 12} ${sigBottom + 8} Tm (${escapePdfText(
          `Hash SHA-256 de integridade: ${options.signatureInfo.documentHash}`,
          96,
        )}) Tj`,
      );
      currentOps.push('ET');
    }
  } else {
    currentOps.push('q 0.60 0.65 0.72 RG 0.6 w');
    currentOps.push(`${rightColX} ${sigBottom + 44} m ${rightColX + 235} ${sigBottom + 44} l S Q`);
    currentOps.push('BT /F2 7.5 Tf 0.15 0.20 0.28 rg');
    currentOps.push(
      `1 0 0 1 ${rightColX} ${sigBottom + 32} Tm (${escapePdfText(`Contratante: ${options.customerName}`, 38)}) Tj`,
    );
    currentOps.push('ET');
    currentOps.push('BT /F1 7 Tf 0.40 0.45 0.54 rg');
    currentOps.push(
      `1 0 0 1 ${rightColX} ${sigBottom + 21} Tm (${escapePdfText(
        `CPF/CNPJ: ${options.customerDocument || '________________________'}`,
        38,
      )}) Tj`,
    );
    currentOps.push('ET');
  }

  if (currentOps.length > 0) {
    pagesOps.push(currentOps);
  }

  const totalPages = pagesOps.length;
  const pageStreams = pagesOps.map((ops, pageIdx) => {
    const withFooter = [...ops];
    withFooter.push('q 0.86 0.88 0.92 RG 0.5 w');
    withFooter.push(`${marginX} 34 m ${marginX + usableWidth} 34 l S Q`);
    withFooter.push('BT /F1 7 Tf 0.45 0.50 0.58 rg');
    withFooter.push(
      `1 0 0 1 ${marginX} 22 Tm (${escapePdfText(
        `${options.companyName} - Contrato ${options.contractCode} - Pagina ${pageIdx + 1}/${totalPages}`,
        110,
      )}) Tj`,
    );
    withFooter.push('ET');
    return withFooter.join('\n');
  });

  // Montar objetos PDF 1.4
  const objectsBytes: Uint8Array[] = [];
  const pushTextObj = (text: string) => objectsBytes.push(encodeLatin1(text));

  pushTextObj('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');
  pushTextObj('');
  pushTextObj(
    '3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>\nendobj\n',
  );
  pushTextObj(
    '4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>\nendobj\n',
  );

  let nextObjNum = 5;
  for (const reg of registeredImages) {
    reg.objNum = nextObjNum++;
    const filterPart = reg.image.filter === 'DCTDecode' ? '/Filter /DCTDecode ' : '';
    const header = encodeLatin1(
      `${reg.objNum} 0 obj\n<< /Type /XObject /Subtype /Image /Width ${reg.image.width} /Height ${reg.image.height} /ColorSpace /${reg.image.colorSpace} /BitsPerComponent 8 ${filterPart}/Length ${reg.image.bytes.length} >>\nstream\n`,
    );
    const footer = encodeLatin1('\nendstream\nendobj\n');
    const combined = new Uint8Array(header.length + reg.image.bytes.length + footer.length);
    combined.set(header, 0);
    combined.set(reg.image.bytes, header.length);
    combined.set(footer, header.length + reg.image.bytes.length);
    objectsBytes.push(combined);
  }

  const xObjectDictEntries = registeredImages
    .map((reg) => `${reg.name} ${reg.objNum} 0 R`)
    .join(' ');
  const xObjectSection = xObjectDictEntries ? ` /XObject << ${xObjectDictEntries} >>` : '';

  const pageObjNumbers: number[] = [];
  for (const stream of pageStreams) {
    const pageObj = nextObjNum++;
    const contentObj = nextObjNum++;
    pageObjNumbers.push(pageObj);
    pushTextObj(
      `${pageObj} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageWidth.toFixed(2)} ${pageHeight.toFixed(2)}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >>${xObjectSection} >> /Contents ${contentObj} 0 R >>\nendobj\n`,
    );
    pushTextObj(
      `${contentObj} 0 obj\n<< /Length ${stream.length} >>\nstream\n${stream}\nendstream\nendobj\n`,
    );
  }

  objectsBytes[1] = encodeLatin1(
    `2 0 obj\n<< /Type /Pages /Kids [${pageObjNumbers.map((n) => `${n} 0 R`).join(' ')}] /Count ${pageObjNumbers.length} >>\nendobj\n`,
  );

  const parts: Uint8Array[] = [encodeLatin1('%PDF-1.4\n')];
  let byteOffset = parts[0]!.length;
  const offsets: number[] = [0];

  for (const objBytes of objectsBytes) {
    offsets.push(byteOffset);
    parts.push(objBytes);
    byteOffset += objBytes.length;
  }

  const xrefOffset = byteOffset;
  const xrefLines = [`xref\n0 ${objectsBytes.length + 1}\n0000000000 65535 f \n`];
  for (let i = 1; i < offsets.length; i++) {
    xrefLines.push(`${String(offsets[i]).padStart(10, '0')} 00000 n \n`);
  }
  const trailer = `trailer\n<< /Size ${objectsBytes.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  parts.push(encodeLatin1(xrefLines.join('') + trailer));

  const totalLen = parts.reduce((acc, p) => acc + p.length, 0);
  const out = new Uint8Array(totalLen);
  let pos = 0;
  for (const p of parts) {
    out.set(p, pos);
    pos += p.length;
  }
  return out;
}
