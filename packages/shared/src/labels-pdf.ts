import {encodeCode128Pattern, generateQrMatrix} from './barcodes.js';
import {formatBRL} from './money.js';

export interface LabelPrintItem {
  kind: 'PRODUCT_SHELF' | 'RENTAL_ASSET' | 'FIXED_ASSET';
  code: string; // SKU/código de barras ou código de patrimônio (ARC-0001 / BEM-0001)
  qrValue?: string; // Conteúdo do QR Code (ex.: ZINC-PAT:ARC-0001 ou ZINC-BEM:BEM-0001)
  title: string;
  subtitle?: string;
  location?: string;
  priceCents?: number;
  priceLabel?: string; // Ex.: "Venda" ou "Diária"
  companyName?: string;
}

function toLatin1Escaped(text: string, maxLen = 46): string {
  const safe = text.replace(/\s+/g, ' ').trim().slice(0, maxLen);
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

function encodeLatin1Bytes(str: string): Uint8Array {
  const arr = new Uint8Array(str.length);
  for (let i = 0; i < str.length; i++) {
    arr[i] = str.charCodeAt(i) & 0xff;
  }
  return arr;
}

/**
 * Gera documento PDF 1.4 válido (A4, grade 3x7 = 21 etiquetas por página)
 * com Código de Barras Code 128 e QR Code vetoriais 100% offline.
 */
export function generateLabelsPdfBytes(items: LabelPrintItem[]): Uint8Array {
  const safeItems: LabelPrintItem[] =
    items.length > 0
      ? items
      : [
          {
            kind: 'PRODUCT_SHELF',
            code: 'ZINC-0001',
            title: 'Etiqueta ZiNC Decorações & Festas',
            companyName: 'ZiNC Decorações & Festas',
          },
        ];

  const pageWidth = 595.28;
  const pageHeight = 841.89;
  const cols = 3;
  const rows = 7;
  const perPage = cols * rows;
  const marginX = 20;
  const marginTop = 22;
  const colGap = 8;
  const rowGap = 6;
  const labelW = (pageWidth - marginX * 2 - colGap * (cols - 1)) / cols; // ~179.7pt
  const labelH = (pageHeight - marginTop * 2 - rowGap * (rows - 1)) / rows; // ~108.8pt

  const pageStreams: string[] = [];

  for (let p = 0; p < safeItems.length; p += perPage) {
    const pageSlice = safeItems.slice(p, p + perPage);
    const ops: string[] = [];

    // Fundo branco explícito opcional + traço leve de recorte
    pageSlice.forEach((item, idx) => {
      const col = idx % cols;
      const row = Math.floor(idx / cols);
      const x = marginX + col * (labelW + colGap);
      const yTop = pageHeight - marginTop - row * (labelH + rowGap);
      const y = yTop - labelH;

      // Borda guia pontilhada leve
      ops.push('q');
      ops.push('0.82 0.84 0.88 RG 0.5 w [2 2] 0 d');
      ops.push(`${x.toFixed(2)} ${y.toFixed(2)} ${labelW.toFixed(2)} ${labelH.toFixed(2)} re S`);
      ops.push('Q');

      // Faixa superior violeta discreta
      ops.push('q 0.486 0.227 0.929 rg');
      ops.push(`${x.toFixed(2)} ${(yTop - 13).toFixed(2)} ${labelW.toFixed(2)} 13 re f Q`);

      const headerLabel =
        item.kind === 'RENTAL_ASSET'
          ? 'PATRIMONIO LOCACAO'
          : item.kind === 'FIXED_ASSET'
            ? 'PATRIMONIO LOJA'
            : 'PRATELEIRA / PRODUTO';
      const companyText = toLatin1Escaped(item.companyName || 'ZiNC Decoracoes & Festas', 24);
      ops.push('BT /F2 6 Tf 1 1 1 rg');
      ops.push(`1 0 0 1 ${(x + 5).toFixed(2)} ${(yTop - 9).toFixed(2)} Tm (${companyText}) Tj`);
      ops.push('ET');

      ops.push('BT /F1 5.5 Tf 0.95 0.92 1 rg');
      ops.push(`1 0 0 1 ${(x + labelW - 72).toFixed(2)} ${(yTop - 9).toFixed(2)} Tm (${headerLabel}) Tj`);
      ops.push('ET');

      // QR Code no canto direito
      const qrSizePt = 48;
      const qrX = x + labelW - qrSizePt - 6;
      const qrY = y + 8;
      const qr = generateQrMatrix(item.qrValue || item.code);
      const modSize = qrSizePt / qr.size;
      ops.push('q 0.06 0.09 0.16 rg');
      for (let r = 0; r < qr.size; r++) {
        for (let c = 0; c < qr.size; c++) {
          if (qr.modules[r]![c] === 1) {
            const mx = qrX + c * modSize;
            const my = qrY + (qr.size - 1 - r) * modSize;
            ops.push(`${mx.toFixed(2)} ${my.toFixed(2)} ${modSize.toFixed(2)} ${modSize.toFixed(2)} re f`);
          }
        }
      }
      ops.push('Q');

      // Textos à esquerda do QR Code
      const textMaxW = 24;
      const title = toLatin1Escaped(item.title, textMaxW);
      ops.push('BT /F2 8 Tf 0.06 0.09 0.16 rg');
      ops.push(`1 0 0 1 ${(x + 6).toFixed(2)} ${(yTop - 25).toFixed(2)} Tm (${title}) Tj`);
      ops.push('ET');

      const subParts = [item.subtitle, item.location ? `Local: ${item.location}` : undefined].filter(
        Boolean,
      );
      const subText = toLatin1Escaped(subParts.join(' · ') || item.code, 28);
      ops.push('BT /F1 6.5 Tf 0.35 0.40 0.48 rg');
      ops.push(`1 0 0 1 ${(x + 6).toFixed(2)} ${(yTop - 35).toFixed(2)} Tm (${subText}) Tj`);
      ops.push('ET');

      if (typeof item.priceCents === 'number') {
        const pricePrefix = item.priceLabel ? `${item.priceLabel}: ` : '';
        const priceTxt = toLatin1Escaped(`${pricePrefix}${formatBRL(item.priceCents)}`, 22);
        ops.push('BT /F2 9 Tf 0.486 0.227 0.929 rg');
        ops.push(`1 0 0 1 ${(x + 6).toFixed(2)} ${(yTop - 48).toFixed(2)} Tm (${priceTxt}) Tj`);
        ops.push('ET');
      }

      // Código de Barras Code 128 abaixo do preço e à esquerda do QR
      const bc = encodeCode128Pattern(item.code);
      const bcAreaW = labelW - qrSizePt - 18;
      const bcX = x + 6;
      const bcY = y + 17;
      const bcH = 22;
      const barUnit = bcAreaW / bc.totalModules;
      ops.push('q 0.06 0.09 0.16 rg');
      let runStart = -1;
      for (let m = 0; m <= bc.bars.length; m++) {
        const bit = m < bc.bars.length ? bc.bars[m] : 0;
        if (bit === 1 && runStart === -1) {
          runStart = m;
        } else if (bit === 0 && runStart !== -1) {
          const rx = bcX + runStart * barUnit;
          const rw = (m - runStart) * barUnit;
          ops.push(`${rx.toFixed(2)} ${bcY.toFixed(2)} ${rw.toFixed(2)} ${bcH.toFixed(2)} re f`);
          runStart = -1;
        }
      }
      ops.push('Q');

      // Texto legível do código abaixo do código de barras
      const codeTxt = toLatin1Escaped(bc.text, 24);
      ops.push('BT /F1 6.5 Tf 0.06 0.09 0.16 rg');
      ops.push(`1 0 0 1 ${(x + 6).toFixed(2)} ${(y + 8).toFixed(2)} Tm (${codeTxt}) Tj`);
      ops.push('ET');
    });

    pageStreams.push(ops.join('\n'));
  }

  // Montar objetos PDF:
  // 1: Catalog, 2: Pages, 3: Font F1 (Helvetica), 4: Font F2 (Helvetica-Bold),
  // depois pares (Page obj, Content stream obj)
  const objects: string[] = [];
  const pageObjNumbers: number[] = [];

  objects.push('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');
  // Placeholder para Pages (idx 1 -> obj 2)
  objects.push('');
  objects.push(
    '3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>\nendobj\n',
  );
  objects.push(
    '4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>\nendobj\n',
  );

  let nextObj = 5;
  for (const stream of pageStreams) {
    const pageObj = nextObj++;
    const contentObj = nextObj++;
    pageObjNumbers.push(pageObj);
    objects.push(
      `${pageObj} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageWidth.toFixed(2)} ${pageHeight.toFixed(2)}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${contentObj} 0 R >>\nendobj\n`,
    );
    objects.push(
      `${contentObj} 0 obj\n<< /Length ${stream.length} >>\nstream\n${stream}\nendstream\nendobj\n`,
    );
  }

  objects[1] = `2 0 obj\n<< /Type /Pages /Kids [${pageObjNumbers.map((n) => `${n} 0 R`).join(' ')}] /Count ${pageObjNumbers.length} >>\nendobj\n`;

  // Serializar com offsets exatos para xref
  const parts: Uint8Array[] = [encodeLatin1Bytes('%PDF-1.4\n')];
  let byteOffset = parts[0]!.length;
  const offsets: number[] = [0];

  for (const objStr of objects) {
    offsets.push(byteOffset);
    const bytes = encodeLatin1Bytes(objStr);
    parts.push(bytes);
    byteOffset += bytes.length;
  }

  const xrefOffset = byteOffset;
  const xrefLines = [`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`];
  for (let i = 1; i < offsets.length; i++) {
    xrefLines.push(`${String(offsets[i]).padStart(10, '0')} 00000 n \n`);
  }
  const trailer = `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  parts.push(encodeLatin1Bytes(xrefLines.join('') + trailer));

  const totalLen = parts.reduce((acc, p) => acc + p.length, 0);
  const result = new Uint8Array(totalLen);
  let pos = 0;
  for (const p of parts) {
    result.set(p, pos);
    pos += p.length;
  }
  return result;
}
