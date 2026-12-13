import {formatBRL} from './money.js';

export interface DecodedRasterImage {
  width: number;
  height: number;
  colorSpace: 'DeviceRGB' | 'DeviceGray';
  /** Raw bytes for PDF stream: either JPEG bytes (DCTDecode) or uncompressed RGB/Gray bytes */
  bytes: Uint8Array;
  filter: 'DCTDecode' | 'None';
}

export type PngDecoderFn = (pngBytes: Uint8Array) => {
  width: number;
  height: number;
  rgbBytes: Uint8Array;
} | null;

export interface QuotePdfLineItem {
  code: string;
  name: string;
  typeLabel: string;
  quantity: number;
  days: number;
  unitPriceCents: number;
  discountCents: number;
  totalCents: number;
  photoDataUrl?: string | null;
}

export interface QuotePdfOptions {
  companyName: string;
  companyLegalName?: string | null;
  companyCnpj?: string | null;
  companyPhone?: string | null;
  companyAddress?: string | null;
  companyLogoDataUrl?: string | null;
  quoteCode: string;
  kindLabel: string;
  statusLabel: string;
  customerName: string;
  customerPhone?: string | null;
  customerEmail?: string | null;
  eventDate?: string | null;
  pickupDate: string;
  pickupTime?: string | null;
  returnDate: string;
  returnTime?: string | null;
  deliveryModeLabel: string;
  deliveryAddress?: string | null;
  eventTheme?: string | null;
  validUntil: string;
  provisionalHoldNote?: string | null;
  subtotalCents: number;
  discountCents: number;
  serviceFeeCents: number;
  totalCents: number;
  depositCents: number;
  suggestedSignalCents: number;
  paymentTerms?: string | null;
  notes?: string | null;
  sellerName?: string | null;
  items: QuotePdfLineItem[];
  decodePng?: PngDecoderFn;
}

function normalizeLatin1(text: string): string {
  return text
    .normalize('NFC')
    .replace(/\u2014|\u2013/g, '-')
    .replace(/\s+/g, ' ')
    .trim();
}

function escapePdfText(text: string, maxChars = 110): string {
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

function parseJpegDimensions(bytes: Uint8Array): {width: number; height: number; components: number} | null {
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
    // SOF0..SOF3, SOF5..SOF7, SOF9..SOF11, SOF13..SOF15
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

/**
 * Gera PDF A4 Retrato profissional para Orçamento de Locação/Venda 100% offline,
 * com logotipo da loja e miniaturas de fotos das peças quando em JPEG/PNG.
 */
export function generateQuotePdfBytes(options: QuotePdfOptions): Uint8Array {
  const pageWidth = 595.28;
  const pageHeight = 841.89;
  const marginX = 34;
  const usableWidth = pageWidth - marginX * 2;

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

  const pageStreams: string[] = [];
  const itemsPerFirstPage = 7;
  const itemsPerExtraPage = 12;

  const itemSlices: Array<{startIdx: number; items: QuotePdfLineItem[]; isFirst: boolean}> = [];
  if (options.items.length === 0) {
    itemSlices.push({startIdx: 0, items: [], isFirst: true});
  } else {
    itemSlices.push({
      startIdx: 0,
      items: options.items.slice(0, itemsPerFirstPage),
      isFirst: true,
    });
    let cursor = itemsPerFirstPage;
    while (cursor < options.items.length) {
      itemSlices.push({
        startIdx: cursor,
        items: options.items.slice(cursor, cursor + itemsPerExtraPage),
        isFirst: false,
      });
      cursor += itemsPerExtraPage;
    }
  }

  const totalPages = itemSlices.length;

  itemSlices.forEach((slice, pageIdx) => {
    const ops: string[] = [];

    // Cabeçalho institucional com faixa violeta
    ops.push('q 0.486 0.227 0.929 rg');
    ops.push(`${marginX} ${pageHeight - 92} ${usableWidth} 62 re f Q`);

    let textStartX = marginX + 14;
    if (logoImgName && slice.isFirst) {
      // Fundo branco arredondado visual para o logotipo
      ops.push('q 1 1 1 rg');
      ops.push(`${marginX + 10} ${pageHeight - 85} 48 48 re f Q`);
      ops.push('q');
      ops.push(`44 0 0 44 ${marginX + 12} ${pageHeight - 83} cm`);
      ops.push(`${logoImgName} Do`);
      ops.push('Q');
      textStartX = marginX + 68;
    }

    ops.push('BT /F2 13 Tf 1 1 1 rg');
    ops.push(
      `1 0 0 1 ${textStartX} ${pageHeight - 52} Tm (${escapePdfText(options.companyName || 'ZiNC Decoracoes & Festas', 44)}) Tj`,
    );
    ops.push('ET');

    const companySub = [
      options.companyCnpj ? `CNPJ: ${options.companyCnpj}` : null,
      options.companyPhone ? `Tel/WhatsApp: ${options.companyPhone}` : null,
    ]
      .filter(Boolean)
      .join(' | ');
    if (companySub) {
      ops.push('BT /F1 8 Tf 0.95 0.92 1 rg');
      ops.push(`1 0 0 1 ${textStartX} ${pageHeight - 66} Tm (${escapePdfText(companySub, 64)}) Tj`);
      ops.push('ET');
    }
    if (options.companyAddress) {
      ops.push('BT /F1 7.5 Tf 0.92 0.88 1 rg');
      ops.push(
        `1 0 0 1 ${textStartX} ${pageHeight - 79} Tm (${escapePdfText(options.companyAddress, 74)}) Tj`,
      );
      ops.push('ET');
    }

    // Lado direito do cabeçalho: Código do Orçamento
    ops.push('BT /F2 11 Tf 1 1 1 rg');
    ops.push(
      `1 0 0 1 ${pageWidth - marginX - 155} ${pageHeight - 52} Tm (${escapePdfText(`ORCAMENTO ${options.quoteCode}`, 28)}) Tj`,
    );
    ops.push('ET');

    ops.push('BT /F1 8 Tf 0.95 0.92 1 rg');
    ops.push(
      `1 0 0 1 ${pageWidth - marginX - 155} ${pageHeight - 66} Tm (${escapePdfText(`${options.kindLabel} | ${options.statusLabel}`, 34)}) Tj`,
    );
    ops.push('ET');

    ops.push('BT /F1 7.5 Tf 0.92 0.88 1 rg');
    ops.push(
      `1 0 0 1 ${pageWidth - marginX - 155} ${pageHeight - 79} Tm (${escapePdfText(`Valido ate: ${options.validUntil} | Pag ${pageIdx + 1}/${totalPages}`, 36)}) Tj`,
    );
    ops.push('ET');

    let curY = pageHeight - 108;

    if (slice.isFirst) {
      // Bloco Cliente e Datas do Evento
      ops.push('q 0.98 0.98 0.99 rg');
      ops.push(`${marginX} ${curY - 82} ${usableWidth} 82 re f Q`);
      ops.push('q 0.88 0.90 0.94 RG 0.7 w');
      ops.push(`${marginX} ${curY - 82} ${usableWidth} 82 re S Q`);

      ops.push('BT /F2 9 Tf 0.12 0.16 0.24 rg');
      ops.push(
        `1 0 0 1 ${marginX + 10} ${curY - 16} Tm (${escapePdfText(`Cliente: ${options.customerName}`, 58)}) Tj`,
      );
      ops.push('ET');

      const contactLine = [
        options.customerPhone ? `Fone: ${options.customerPhone}` : null,
        options.customerEmail ? `E-mail: ${options.customerEmail}` : null,
        options.sellerName ? `Atendimento: ${options.sellerName}` : null,
      ]
        .filter(Boolean)
        .join(' · ');
      if (contactLine) {
        ops.push('BT /F1 8 Tf 0.35 0.40 0.48 rg');
        ops.push(`1 0 0 1 ${marginX + 10} ${curY - 30} Tm (${escapePdfText(contactLine, 84)}) Tj`);
        ops.push('ET');
      }

      const periodLine = `Retirada/Entrega: ${options.pickupDate} ${options.pickupTime ?? '09:00'}  |  Devolucao: ${options.returnDate} ${options.returnTime ?? '18:00'}${options.eventDate ? `  |  Evento: ${options.eventDate}` : ''}`;
      ops.push('BT /F2 8 Tf 0.32 0.16 0.62 rg');
      ops.push(`1 0 0 1 ${marginX + 10} ${curY - 46} Tm (${escapePdfText(periodLine, 92)}) Tj`);
      ops.push('ET');

      const logLine = [
        `Modalidade: ${options.deliveryModeLabel}`,
        options.eventTheme ? `Tema: ${options.eventTheme}` : null,
      ]
        .filter(Boolean)
        .join(' · ');
      ops.push('BT /F1 7.8 Tf 0.30 0.35 0.43 rg');
      ops.push(`1 0 0 1 ${marginX + 10} ${curY - 60} Tm (${escapePdfText(logLine, 92)}) Tj`);
      ops.push('ET');

      if (options.deliveryAddress) {
        ops.push('BT /F1 7.5 Tf 0.40 0.45 0.52 rg');
        ops.push(
          `1 0 0 1 ${marginX + 10} ${curY - 73} Tm (${escapePdfText(`Endereco: ${options.deliveryAddress}`, 95)}) Tj`,
        );
        ops.push('ET');
      }

      curY -= 96;
    }

    // Cabeçalho da lista de itens
    ops.push('q 0.94 0.95 0.98 rg');
    ops.push(`${marginX} ${curY - 20} ${usableWidth} 20 re f Q`);
    ops.push('q 0.82 0.85 0.90 RG 0.6 w');
    ops.push(`${marginX} ${curY - 20} ${usableWidth} 20 re S Q`);

    ops.push('BT /F2 7.5 Tf 0.15 0.20 0.28 rg');
    ops.push(`1 0 0 1 ${marginX + 8} ${curY - 13} Tm (Foto / Item do Orcamento) Tj`);
    ops.push(`1 0 0 1 ${marginX + 295} ${curY - 13} Tm (Tipo) Tj`);
    ops.push(`1 0 0 1 ${marginX + 358} ${curY - 13} Tm (Qtd) Tj`);
    ops.push(`1 0 0 1 ${marginX + 394} ${curY - 13} Tm (Unitario) Tj`);
    ops.push(`1 0 0 1 ${marginX + 462} ${curY - 13} Tm (Total) Tj`);
    ops.push('ET');

    curY -= 20;
    const rowH = 44;

    if (slice.items.length === 0) {
      ops.push('BT /F1 8.5 Tf 0.45 0.50 0.58 rg');
      ops.push(`1 0 0 1 ${marginX + 10} ${curY - 22} Tm (Nenhum item informado neste orcamento.) Tj`);
      ops.push('ET');
      curY -= 36;
    } else {
      slice.items.forEach((item, idx) => {
        const globalIdx = slice.startIdx + idx;
        const imgName = itemImgNames[globalIdx] ?? null;
        const yBottom = curY - rowH;

        if (idx % 2 === 1) {
          ops.push('q 0.985 0.985 0.995 rg');
          ops.push(`${marginX} ${yBottom} ${usableWidth} ${rowH} re f Q`);
        }
        ops.push('q 0.88 0.90 0.94 RG 0.5 w');
        ops.push(`${marginX} ${yBottom} m ${marginX + usableWidth} ${yBottom} l S Q`);

        // Miniatura 34x34
        const thumbX = marginX + 6;
        const thumbY = yBottom + 5;
        ops.push('q 0.95 0.95 0.97 rg 0.82 0.85 0.90 RG 0.5 w');
        ops.push(`${thumbX} ${thumbY} 34 34 re B Q`);
        if (imgName) {
          ops.push('q');
          ops.push(`32 0 0 32 ${thumbX + 1} ${thumbY + 1} cm`);
          ops.push(`${imgName} Do`);
          ops.push('Q');
        } else {
          ops.push('BT /F2 7 Tf 0.55 0.50 0.70 rg');
          ops.push(`1 0 0 1 ${thumbX + 7} ${thumbY + 14} Tm (ZiNC) Tj`);
          ops.push('ET');
        }

        ops.push('BT /F2 8.2 Tf 0.08 0.12 0.20 rg');
        ops.push(`1 0 0 1 ${marginX + 48} ${curY - 17} Tm (${escapePdfText(item.name, 46)}) Tj`);
        ops.push('ET');

        ops.push('BT /F1 7.2 Tf 0.42 0.47 0.55 rg');
        ops.push(
          `1 0 0 1 ${marginX + 48} ${curY - 30} Tm (${escapePdfText(`${item.code} · ${item.days} dia(s)`, 46)}) Tj`,
        );
        ops.push('ET');

        ops.push('BT /F1 7.5 Tf 0.20 0.25 0.34 rg');
        ops.push(`1 0 0 1 ${marginX + 295} ${curY - 22} Tm (${escapePdfText(item.typeLabel, 14)}) Tj`);
        ops.push(`1 0 0 1 ${marginX + 358} ${curY - 22} Tm (${item.quantity}) Tj`);
        ops.push(
          `1 0 0 1 ${marginX + 394} ${curY - 22} Tm (${escapePdfText(formatBRL(item.unitPriceCents), 15)}) Tj`,
        );
        ops.push('ET');

        ops.push('BT /F2 8 Tf 0.10 0.14 0.22 rg');
        ops.push(
          `1 0 0 1 ${marginX + 462} ${curY - 22} Tm (${escapePdfText(formatBRL(item.totalCents), 15)}) Tj`,
        );
        ops.push('ET');

        curY = yBottom;
      });
    }

    // Quadro financeiro e observações na última página
    if (pageIdx === totalPages - 1) {
      curY -= 16;
      const boxHeight = 128;
      if (curY - boxHeight > 45) {
        ops.push('q 0.97 0.96 1.00 rg 0.80 0.74 0.96 RG 0.8 w');
        ops.push(`${marginX} ${curY - boxHeight} ${usableWidth} ${boxHeight} re B Q`);

        // Lado esquerdo: Condições, caução e aviso de proposta
        ops.push('BT /F2 8.5 Tf 0.36 0.16 0.68 rg');
        ops.push(`1 0 0 1 ${marginX + 12} ${curY - 18} Tm (Condicoes Comerciais e Reserva) Tj`);
        ops.push('ET');

        const leftLines = [
          options.paymentTerms ? `Pagamento: ${options.paymentTerms}` : 'Pagamento: A combinar na confirmacao',
          `Caucao estimada de garantia: ${formatBRL(options.depositCents)}`,
          `Sinal sugerido para reserva: ${formatBRL(options.suggestedSignalCents)}`,
          options.provisionalHoldNote ||
            'Orcamento nao bloqueia o acervo ate confirmacao e pagamento do sinal.',
          options.notes ? `Obs.: ${options.notes}` : null,
        ].filter(Boolean) as string[];

        leftLines.slice(0, 5).forEach((ln, idx) => {
          ops.push('BT /F1 7.6 Tf 0.22 0.27 0.35 rg');
          ops.push(`1 0 0 1 ${marginX + 12} ${curY - 34 - idx * 14} Tm (${escapePdfText(ln, 62)}) Tj`);
          ops.push('ET');
        });

        // Lado direito: Totais
        const rightX = marginX + usableWidth - 180;
        const summaryPairs: Array<[string, string, boolean]> = [
          ['Subtotal itens:', formatBRL(options.subtotalCents), false],
          ['Servicos (frete/mont.):', formatBRL(options.serviceFeeCents), false],
          ['Descontos:', `- ${formatBRL(options.discountCents)}`, false],
          ['TOTAL DO ORCAMENTO:', formatBRL(options.totalCents), true],
        ];
        summaryPairs.forEach(([label, value, isBold], idx) => {
          const yLine = curY - 24 - idx * 20;
          ops.push(`BT ${isBold ? '/F2 10 Tf 0.42 0.16 0.78 rg' : '/F1 8.2 Tf 0.25 0.30 0.38 rg'}`);
          ops.push(`1 0 0 1 ${rightX} ${yLine} Tm (${escapePdfText(label, 24)}) Tj`);
          ops.push(`1 0 0 1 ${rightX + 115} ${yLine} Tm (${escapePdfText(value, 16)}) Tj`);
          ops.push('ET');
        });
      }
    }

    // Rodapé
    ops.push('q 0.86 0.88 0.92 RG 0.5 w');
    ops.push(`${marginX} 34 m ${marginX + usableWidth} 34 l S Q`);
    ops.push('BT /F1 7 Tf 0.45 0.50 0.58 rg');
    ops.push(
      `1 0 0 1 ${marginX} 22 Tm (${escapePdfText(`${options.companyName} - Sistema de Gestao ZiNC Decoracoes & Festas`, 110)}) Tj`,
    );
    ops.push('ET');

    pageStreams.push(ops.join('\n'));
  });

  // Montagem de objetos PDF 1.4 (suportando stream binário de imagens XObject)
  const objectsBytes: Uint8Array[] = [];
  const pushTextObj = (text: string) => objectsBytes.push(encodeLatin1(text));

  // 1: Catalog, 2: Pages (placeholder), 3: Helvetica, 4: Helvetica-Bold
  pushTextObj('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');
  pushTextObj('');
  pushTextObj(
    '3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>\nendobj\n',
  );
  pushTextObj(
    '4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>\nendobj\n',
  );

  let nextObjNum = 5;

  // Registrar imagens XObject (a partir do objeto 5)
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
