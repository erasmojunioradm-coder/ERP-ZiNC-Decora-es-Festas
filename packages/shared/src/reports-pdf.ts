export interface TabularPdfReportOptions {
  companyName?: string;
  title: string;
  subtitle?: string;
  generatedAtText?: string;
  headers: string[];
  rows: Array<Array<string | number | null | undefined>>;
  summaryLines?: string[];
  disclaimer?: string;
  colWeights?: number[];
}

function normalizeToLatin1(text: string): string {
  return text
    .normalize('NFC')
    .replace(/\u2014|\u2013/g, '-')
    .replace(/\s+/g, ' ')
    .trim();
}

function escapePdfText(text: string, maxChars = 120): string {
  const normalized = normalizeToLatin1(text).slice(0, maxChars);
  let out = '';
  for (let i = 0; i < normalized.length; i++) {
    const ch = normalized[i]!;
    const code = normalized.charCodeAt(i);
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
  const bytes = new Uint8Array(str.length);
  for (let i = 0; i < str.length; i++) {
    bytes[i] = str.charCodeAt(i) & 0xff;
  }
  return bytes;
}

/**
 * Gera relatório tabular A4 Paisagem PDF 1.4 100% offline para contador, seguradora e estoque.
 */
export function generateTabularReportPdfBytes(options: TabularPdfReportOptions): Uint8Array {
  // A4 Paisagem
  const pageWidth = 841.89;
  const pageHeight = 595.28;
  const marginX = 28;
  const usableWidth = pageWidth - marginX * 2;
  const rowsPerPage = 24;

  const colCount = Math.max(1, options.headers.length);
  const weights =
    options.colWeights && options.colWeights.length === colCount
      ? options.colWeights
      : new Array<number>(colCount).fill(1);
  const totalWeight = weights.reduce((acc, w) => acc + Math.max(0.2, w), 0);
  const colWidths = weights.map((w) => (Math.max(0.2, w) / totalWeight) * usableWidth);

  const safeRows = options.rows.length > 0 ? options.rows : [['Sem registros no filtro informado']];
  const totalPages = Math.max(1, Math.ceil(safeRows.length / rowsPerPage));
  const pageStreams: string[] = [];

  for (let pageIdx = 0; pageIdx < totalPages; pageIdx++) {
    const slice = safeRows.slice(pageIdx * rowsPerPage, (pageIdx + 1) * rowsPerPage);
    const ops: string[] = [];

    // Cabeçalho superior violeta discreto
    ops.push('q 0.486 0.227 0.929 rg');
    ops.push(`${marginX} ${pageHeight - 48} ${usableWidth} 24 re f Q`);

    const company = escapePdfText(options.companyName || 'ZiNC Decoracoes & Festas', 60);
    ops.push('BT /F2 9 Tf 1 1 1 rg');
    ops.push(`1 0 0 1 ${marginX + 10} ${pageHeight - 39} Tm (${company}) Tj`);
    ops.push('ET');

    const pageInfo = escapePdfText(`Pagina ${pageIdx + 1} de ${totalPages}`, 30);
    ops.push('BT /F1 8 Tf 0.95 0.92 1 rg');
    ops.push(`1 0 0 1 ${pageWidth - marginX - 78} ${pageHeight - 39} Tm (${pageInfo}) Tj`);
    ops.push('ET');

    // Título e subtítulo
    ops.push('BT /F2 13 Tf 0.06 0.09 0.16 rg');
    ops.push(`1 0 0 1 ${marginX} ${pageHeight - 70} Tm (${escapePdfText(options.title, 95)}) Tj`);
    ops.push('ET');

    const subtitleLine = [options.subtitle, options.generatedAtText].filter(Boolean).join(' | ');
    if (subtitleLine) {
      ops.push('BT /F1 8 Tf 0.35 0.40 0.48 rg');
      ops.push(`1 0 0 1 ${marginX} ${pageHeight - 84} Tm (${escapePdfText(subtitleLine, 125)}) Tj`);
      ops.push('ET');
    }

    // Cabeçalho da tabela
    const headerYTop = pageHeight - 98;
    const rowHeight = 16;
    ops.push('q 0.94 0.95 0.97 rg');
    ops.push(`${marginX} ${headerYTop - rowHeight} ${usableWidth} ${rowHeight} re f Q`);
    ops.push('q 0.80 0.83 0.88 RG 0.6 w');
    ops.push(`${marginX} ${headerYTop - rowHeight} ${usableWidth} ${rowHeight} re S Q`);

    let curX = marginX;
    for (let c = 0; c < colCount; c++) {
      const w = colWidths[c]!;
      const maxChars = Math.max(6, Math.floor((w - 6) / 4.2));
      const label = escapePdfText(String(options.headers[c] ?? ''), maxChars);
      ops.push('BT /F2 7 Tf 0.12 0.16 0.24 rg');
      ops.push(`1 0 0 1 ${(curX + 4).toFixed(2)} ${(headerYTop - 11).toFixed(2)} Tm (${label}) Tj`);
      ops.push('ET');
      curX += w;
    }

    // Linhas da tabela
    slice.forEach((row, rIdx) => {
      const yTop = headerYTop - rowHeight * (rIdx + 1);
      const yBottom = yTop - rowHeight;
      if (rIdx % 2 === 1) {
        ops.push('q 0.98 0.98 0.99 rg');
        ops.push(`${marginX} ${yBottom.toFixed(2)} ${usableWidth.toFixed(2)} ${rowHeight} re f Q`);
      }
      ops.push('q 0.90 0.92 0.95 RG 0.4 w');
      ops.push(
        `${marginX} ${yBottom.toFixed(2)} m ${marginX + usableWidth} ${yBottom.toFixed(2)} l S Q`,
      );

      let cellX = marginX;
      for (let c = 0; c < colCount; c++) {
        const w = colWidths[c]!;
        const maxChars = Math.max(6, Math.floor((w - 6) / 4.0));
        const val = row[c] === null || row[c] === undefined ? '' : String(row[c]);
        ops.push('BT /F1 6.8 Tf 0.15 0.20 0.28 rg');
        ops.push(`1 0 0 1 ${(cellX + 4).toFixed(2)} ${(yTop - 11).toFixed(2)} Tm (${escapePdfText(val, maxChars)}) Tj`);
        ops.push('ET');
        cellX += w;
      }
    });

    // Resumo na última página
    if (pageIdx === totalPages - 1 && options.summaryLines && options.summaryLines.length > 0) {
      let summaryY = Math.max(62, headerYTop - rowHeight * (slice.length + 2));
      for (const line of options.summaryLines.slice(0, 4)) {
        ops.push('BT /F2 7.8 Tf 0.08 0.12 0.20 rg');
        ops.push(`1 0 0 1 ${marginX} ${summaryY.toFixed(2)} Tm (${escapePdfText(line, 130)}) Tj`);
        ops.push('ET');
        summaryY -= 11;
      }
    }

    // Rodapé / Aviso contábil-legal obrigatório quando aplicável
    if (options.disclaimer) {
      ops.push('q 0.85 0.87 0.91 RG 0.5 w');
      ops.push(`${marginX} 34 m ${marginX + usableWidth} 34 l S Q`);
      ops.push('BT /F1 6.5 Tf 0.42 0.46 0.54 rg');
      ops.push(`1 0 0 1 ${marginX} 23 Tm (${escapePdfText(options.disclaimer, 160)}) Tj`);
      ops.push('ET');
    }

    pageStreams.push(ops.join('\n'));
  }

  const objects: string[] = [];
  const pageObjNumbers: number[] = [];

  objects.push('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');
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

  const parts: Uint8Array[] = [encodeLatin1('%PDF-1.4\n')];
  let byteOffset = parts[0]!.length;
  const offsets: number[] = [0];

  for (const objStr of objects) {
    offsets.push(byteOffset);
    const bytes = encodeLatin1(objStr);
    parts.push(bytes);
    byteOffset += bytes.length;
  }

  const xrefOffset = byteOffset;
  const xrefLines = [`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`];
  for (let i = 1; i < offsets.length; i++) {
    xrefLines.push(`${String(offsets[i]).padStart(10, '0')} 00000 n \n`);
  }
  const trailer = `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  parts.push(encodeLatin1(xrefLines.join('') + trailer));

  const totalLen = parts.reduce((acc, p) => acc + p.length, 0);
  const result = new Uint8Array(totalLen);
  let pos = 0;
  for (const p of parts) {
    result.set(p, pos);
    pos += p.length;
  }
  return result;
}
