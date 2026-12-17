import {strFromU8, strToU8, unzipSync, zipSync} from 'fflate';

export type PersonType = 'PF' | 'PJ';

export type CustomerStatus =
  | 'ACTIVE'
  | 'BLOCKED_DEFAULT'
  | 'RESTRICTED_DAMAGE'
  | 'INACTIVE';

export type CustomerAddressType =
  | 'ENTREGA_MONTAGEM'
  | 'COBRANCA'
  | 'RESIDENCIAL'
  | 'COMERCIAL';

export type StaffRoleType =
  | 'DECORADOR'
  | 'MONTADOR_PAINEL_ARCO'
  | 'MOTORISTA_ENTREGADOR'
  | 'CONFERENTE_ACERVO'
  | 'ATENDENTE'
  | 'CAIXA'
  | 'ADMINISTRATIVO';

export type EmploymentType = 'CLT' | 'MEI' | 'DIARISTA';

export type AttachmentCategory =
  | 'DOCUMENT'
  | 'RECEIPT'
  | 'DELIVERY_RETURN_PHOTO'
  | 'ARCH_ORDER_REFERENCE'
  | 'OTHER';

export const CUSTOMER_STATUS_META: Record<
  CustomerStatus,
  {label: string; tone: 'success' | 'danger' | 'warning' | 'neutral'; description: string}
> = {
  ACTIVE: {
    label: 'Ativo',
    tone: 'success',
    description: 'Cliente liberado para compras, locações e encomendas.',
  },
  BLOCKED_DEFAULT: {
    label: 'Bloqueado por inadimplência',
    tone: 'danger',
    description: 'Possui pendências financeiras em aberto; exige liberação gerencial.',
  },
  RESTRICTED_DAMAGE: {
    label: 'Restrito por avarias em peças',
    tone: 'warning',
    description: 'Registro anterior de avaria em itens alugados; atenção à caução.',
  },
  INACTIVE: {
    label: 'Inativo',
    tone: 'neutral',
    description: 'Cadastro inativado (exclusão lógica).',
  },
};

export const CUSTOMER_ADDRESS_TYPE_LABELS: Record<CustomerAddressType, string> = {
  ENTREGA_MONTAGEM: 'Entrega / Montagem de decoração',
  COBRANCA: 'Cobrança',
  RESIDENCIAL: 'Residencial',
  COMERCIAL: 'Comercial',
};

export const CUSTOMER_ORIGIN_OPTIONS = [
  'Indicação',
  'Instagram',
  'WhatsApp',
  'Google',
  'Vitrine / Fachada',
  'Evento anterior',
  'Parceria / Cerimonialista',
  'Outros',
] as const;

export const SUPPLIER_CATEGORY_OPTIONS = [
  'Balões e Gás Hélio',
  'Descartáveis e Embalagens',
  'Painéis, Estruturas e Móveis',
  'Artigos de Festa e Velas',
  'Flores, Tecidos e Folhagens',
  'Gráfica e Adesivos',
  'Logística e Embalagens',
  'Outros',
] as const;

export const STAFF_ROLE_LABELS: Record<StaffRoleType, string> = {
  DECORADOR: 'Decorador(a)',
  MONTADOR_PAINEL_ARCO: 'Montador de Painel / Arco',
  MOTORISTA_ENTREGADOR: 'Motorista / Entregador',
  CONFERENTE_ACERVO: 'Conferente de Acervo',
  ATENDENTE: 'Atendente / Vendedor(a)',
  CAIXA: 'Operador(a) de Caixa',
  ADMINISTRATIVO: 'Administrativo',
};

export const EMPLOYMENT_TYPE_LABELS: Record<EmploymentType, string> = {
  CLT: 'CLT',
  MEI: 'MEI',
  DIARISTA: 'Diarista',
};

export const ATTACHMENT_CATEGORY_LABELS: Record<AttachmentCategory, string> = {
  DOCUMENT: 'Documento (RG, CPF, Contrato)',
  RECEIPT: 'Comprovante de pagamento',
  DELIVERY_RETURN_PHOTO: 'Foto de entrega / devolução',
  ARCH_ORDER_REFERENCE: 'Referência de arco / encomenda',
  OTHER: 'Outro anexo',
};

export function normalizePhoneDigits(value: string): string {
  return value.replace(/\D/g, '');
}

export function formatPhoneBR(value: string): string {
  const digits = normalizePhoneDigits(value);
  if (digits.length === 11) {
    return `(${digits.slice(0, 2)}) ${digits.slice(2, 7)}-${digits.slice(7)}`;
  }
  if (digits.length === 10) {
    return `(${digits.slice(0, 2)}) ${digits.slice(2, 6)}-${digits.slice(6)}`;
  }
  return value.trim();
}

/**
 * Converte pontos-base (ex.: 350 -> 3,50%) em texto legível.
 */
export function formatBpsPercent(bps: number): string {
  const safe = Number.isFinite(bps) ? Math.max(0, Math.round(bps)) : 0;
  return `${(safe / 100).toFixed(2).replace('.', ',')}%`;
}

/**
 * Converte percentual digitado (ex.: "3,5" ou "3.50") em pontos-base inteiros (350).
 */
export function parsePercentToBps(input: string | number): number {
  if (typeof input === 'number') {
    if (!Number.isFinite(input) || input < 0) return 0;
    return Math.round(input * 100);
  }
  const normalized = input.replace('%', '').trim().replace(',', '.');
  if (!normalized) return 0;
  const num = Number(normalized);
  if (!Number.isFinite(num) || num < 0) return 0;
  return Math.min(10000, Math.round(num * 100));
}

export interface ParsedSpreadsheet {
  headers: string[];
  rows: Record<string, string>[];
}

/**
 * Parser CSV compatível com vírgula ou ponto-e-vírgula, aspas duplas e BOM UTF-8.
 */
const MAX_CSV_CHARS = 5 * 1024 * 1024;
const MAX_SPREADSHEET_ROWS = 10_000;
const MAX_XLSX_COMPRESSED_BYTES = 5 * 1024 * 1024;
const MAX_XLSX_DECOMPRESSED_BYTES = 10 * 1024 * 1024;

export function parseCsvText(rawText: string): ParsedSpreadsheet {
  if (rawText.length > MAX_CSV_CHARS) {
    throw new Error('O arquivo CSV excede o tamanho máximo permitido (5 MB).');
  }
  const clean = rawText.replace(/^\uFEFF/, '');
  const lines: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i]!;
    const next = clean[i + 1];
    if (ch === '"') {
      current += ch;
      if (inQuotes && next === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if ((ch === '\n' || ch === '\r') && !inQuotes) {
      if (ch === '\r' && next === '\n') i++;
      if (current.trim().length > 0) {
        lines.push(current);
        if (lines.length > MAX_SPREADSHEET_ROWS + 1) {
          throw new Error(`O arquivo CSV excede o limite de ${MAX_SPREADSHEET_ROWS} linhas por importação.`);
        }
      }
      current = '';
    } else {
      current += ch;
    }
  }
  if (current.trim().length > 0) {
    lines.push(current);
    if (lines.length > MAX_SPREADSHEET_ROWS + 1) {
      throw new Error(`O arquivo CSV excede o limite de ${MAX_SPREADSHEET_ROWS} linhas por importação.`);
    }
  }

  if (lines.length === 0) {
    return {headers: [], rows: []};
  }

  const headerLine = lines[0]!;
  const semicolonCount = (headerLine.match(/;/g) ?? []).length;
  const commaCount = (headerLine.match(/,/g) ?? []).length;
  const delimiter = semicolonCount >= commaCount ? ';' : ',';

  const splitRow = (line: string): string[] => {
    const cells: string[] = [];
    let cell = '';
    let quoted = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i]!;
      const next = line[i + 1];
      if (ch === '"') {
        if (quoted && next === '"') {
          cell += '"';
          i++;
        } else {
          quoted = !quoted;
        }
      } else if (ch === delimiter && !quoted) {
        cells.push(cell.trim());
        cell = '';
      } else {
        cell += ch;
      }
    }
    cells.push(cell.trim());
    return cells;
  };

  const rawHeaders = splitRow(headerLine).map((h, idx) => h || `Coluna ${idx + 1}`);
  const rows: Record<string, string>[] = [];

  for (let r = 1; r < lines.length; r++) {
    const vals = splitRow(lines[r]!);
    if (vals.every((v) => !v.trim())) continue;
    const obj: Record<string, string> = {};
    for (let c = 0; c < rawHeaders.length; c++) {
      obj[rawHeaders[c]!] = vals[c] ?? '';
    }
    rows.push(obj);
  }

  return {headers: rawHeaders, rows};
}

export function escapeCsvCellValue(val: string | number | null | undefined): string {
  const raw = val === null || val === undefined ? '' : String(val);
  // Previne Formula Injection em Excel/LibreOffice mantendo números negativos válidos intactos
  const needsFormulaNeutralization =
    /^[=+\-@\t\r]/.test(raw) && !/^-\d+([.,]\d+)?$/.test(raw.trim());
  const safe = needsFormulaNeutralization ? `'${raw}` : raw;

  if (safe.includes(';') || safe.includes('"') || safe.includes('\n') || safe.includes('\r')) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export function generateCsvText(headers: string[], dataRows: Array<Array<string | number | null | undefined>>): string {
  const lines = [
    headers.map(escapeCsvCellValue).join(';'),
    ...dataRows.map((row) => row.map(escapeCsvCellValue).join(';')),
  ];
  return `\uFEFF${lines.join('\r\n')}`;
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function decodeXmlEntities(value: string): string {
  return value
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_m, dec: string) => String.fromCharCode(Number(dec)))
    .replace(/&amp;/g, '&');
}

function colIndexToLetters(index: number): string {
  let n = index + 1;
  let letters = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    letters = String.fromCharCode(65 + rem) + letters;
    n = Math.floor((n - 1) / 26);
  }
  return letters;
}

function colLettersToIndex(letters: string): number {
  let index = 0;
  for (let i = 0; i < letters.length; i++) {
    index = index * 26 + (letters.charCodeAt(i) - 64);
  }
  return index - 1;
}

/**
 * Gera um arquivo .xlsx real (OOXML compatível com Microsoft Excel e LibreOffice Calc),
 * rodando 100% offline no navegador ou Node.js via fflate.
 */
export function generateXlsxBytes(
  sheetName: string,
  headers: string[],
  dataRows: Array<Array<string | number | null | undefined>>,
): Uint8Array {
  const safeSheet = escapeXml(sheetName.slice(0, 31) || 'Modelo');
  const allRows = [headers, ...dataRows];

  const rowsXml = allRows
    .map((row, rIdx) => {
      const cellsXml = row
        .map((cell, cIdx) => {
          const ref = `${colIndexToLetters(cIdx)}${rIdx + 1}`;
          const text = cell === null || cell === undefined ? '' : String(cell);
          return `<c r="${ref}" t="inlineStr"><is><t>${escapeXml(text)}</t></is></c>`;
        })
        .join('');
      return `<row r="${rIdx + 1}">${cellsXml}</row>`;
    })
    .join('');

  const worksheetXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
    `<sheetData>${rowsXml}</sheetData>` +
    `</worksheet>`;

  const workbookXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
    `<sheets><sheet name="${safeSheet}" sheetId="1" r:id="rId1"/></sheets>` +
    `</workbook>`;

  const contentTypesXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
    `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
    `<Default Extension="xml" ContentType="application/xml"/>` +
    `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>` +
    `<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>` +
    `</Types>`;

  const rootRelsXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>` +
    `</Relationships>`;

  const workbookRelsXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>` +
    `</Relationships>`;

  return zipSync({
    '[Content_Types].xml': strToU8(contentTypesXml),
    '_rels/.rels': strToU8(rootRelsXml),
    'xl/workbook.xml': strToU8(workbookXml),
    'xl/_rels/workbook.xml.rels': strToU8(workbookRelsXml),
    'xl/worksheets/sheet1.xml': strToU8(worksheetXml),
  });
}

/**
 * Lê a primeira planilha de um arquivo .xlsx real sem depender de APIs do navegador.
 */
export function parseXlsxBytes(bytes: Uint8Array): ParsedSpreadsheet {
  if (bytes.byteLength > MAX_XLSX_COMPRESSED_BYTES) {
    throw new Error('O arquivo Excel (.xlsx) excede o tamanho máximo permitido (5 MB).');
  }

  let totalDecompressed = 0;
  let entryCount = 0;
  const entries = unzipSync(bytes, {
    filter: (file) => {
      entryCount += 1;
      if (entryCount > 256) {
        throw new Error('Arquivo .xlsx contém entradas ZIP em excesso.');
      }
      const isNeeded =
        file.name === 'xl/sharedStrings.xml' ||
        /^xl\/worksheets\/sheet\d+\.xml$/i.test(file.name);
      if (!isNeeded) return false;
      if (file.originalSize > MAX_XLSX_DECOMPRESSED_BYTES) {
        throw new Error('Planilha .xlsx excede o limite de segurança após descompressão (10 MB).');
      }
      totalDecompressed += file.originalSize;
      if (totalDecompressed > MAX_XLSX_DECOMPRESSED_BYTES) {
        throw new Error('Conteúdo total do arquivo .xlsx excede o limite de segurança (10 MB).');
      }
      return true;
    },
  });

  const sharedStringsRaw = entries['xl/sharedStrings.xml']
    ? strFromU8(entries['xl/sharedStrings.xml']!)
    : '';
  if (sharedStringsRaw.length > MAX_XLSX_DECOMPRESSED_BYTES) {
    throw new Error('Conteúdo de textos do arquivo .xlsx excede o limite permitido.');
  }

  const sharedStrings: string[] = [];
  if (sharedStringsRaw) {
    const siMatches = sharedStringsRaw.matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g);
    for (const match of siMatches) {
      const inner = match[1] ?? '';
      const textParts = Array.from(inner.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)).map((t) =>
        decodeXmlEntities(t[1] ?? ''),
      );
      sharedStrings.push(textParts.join(''));
      if (sharedStrings.length > 200_000) {
        throw new Error('Quantidade excessiva de células em sharedStrings.');
      }
    }
  }

  const sheetEntryKey =
    Object.keys(entries)
      .filter((k) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(k))
      .sort()[0] ?? '';

  if (!sheetEntryKey || !entries[sheetEntryKey]) {
    throw new Error('Não foi encontrada nenhuma planilha válida dentro do arquivo Excel (.xlsx).');
  }

  const sheetXml = strFromU8(entries[sheetEntryKey]!);
  if (sheetXml.length > MAX_XLSX_DECOMPRESSED_BYTES) {
    throw new Error('A planilha selecionada excede o tamanho XML permitido (10 MB).');
  }
  const matrix: string[][] = [];

  const rowMatches = sheetXml.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g);
  for (const rowMatch of rowMatches) {
    const rowBody = rowMatch[1] ?? '';
    const rowCells: string[] = [];
    let fallbackCol = 0;

    const cellMatches = rowBody.matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g);
    for (const cellMatch of cellMatches) {
      const attrs = cellMatch[1] ?? '';
      const body = cellMatch[2] ?? '';

      const refMatch = attrs.match(/\br="([A-Z]+)\d+"/i);
      const colIdx = refMatch?.[1] ? colLettersToIndex(refMatch[1].toUpperCase()) : fallbackCol;
      if (colIdx > 256) continue;
      fallbackCol = colIdx + 1;

      const typeMatch = attrs.match(/\bt="([^"]+)"/i);
      const cellType = typeMatch?.[1] ?? '';

      let value: string;
      if (cellType === 'inlineStr') {
        const parts = Array.from(body.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)).map((t) =>
          decodeXmlEntities(t[1] ?? ''),
        );
        value = parts.join('');
      } else {
        const vMatch = body.match(/<v\b[^>]*>([\s\S]*?)<\/v>/);
        const rawVal = vMatch?.[1] ?? '';
        if (cellType === 's') {
          const idx = Number(rawVal);
          value = Number.isInteger(idx) && sharedStrings[idx] !== undefined ? sharedStrings[idx]! : '';
        } else if (cellType === 'b') {
          value = rawVal === '1' ? 'SIM' : 'NÃO';
        } else {
          value = decodeXmlEntities(rawVal);
        }
      }

      rowCells[colIdx] = value.trim();
    }

    if (rowCells.some((c) => Boolean(c && c.trim()))) {
      matrix.push(rowCells);
      if (matrix.length > MAX_SPREADSHEET_ROWS + 1) {
        throw new Error(`A planilha .xlsx excede o limite de ${MAX_SPREADSHEET_ROWS} linhas por importação.`);
      }
    }
  }

  if (matrix.length === 0) {
    return {headers: [], rows: []};
  }

  const headers = matrix[0]!.map((h, i) => (h?.trim() ? h.trim() : `Coluna ${i + 1}`));
  const rows: Record<string, string>[] = [];

  for (let r = 1; r < matrix.length; r++) {
    const rowCells = matrix[r]!;
    if (rowCells.every((v) => !v || !v.trim())) continue;
    const obj: Record<string, string> = {};
    for (let c = 0; c < headers.length; c++) {
      obj[headers[c]!] = rowCells[c] ?? '';
    }
    rows.push(obj);
  }

  return {headers, rows};
}
