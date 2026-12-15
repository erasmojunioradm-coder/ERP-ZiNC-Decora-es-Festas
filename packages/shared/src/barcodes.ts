/**
 * Geradores 100% offline de Código de Barras (Code 128B) e QR Code (ISO/IEC 18004 ECC-M).
 * Sem uso de CDN ou serviços externos.
 */

export interface BarcodeMatrix {
  text: string;
  bars: number[];
  totalModules: number;
}

// Padrões Code 128 (valores 0..106) -> 6 larguras alternadas (B S B S B S), Stop = 7 larguras
const CODE128_PATTERNS: string[] = [
  '212222', '222122', '222221', '121223', '121322', '131222', '122213', '122312', '132212', '221213',
  '221312', '231212', '112232', '122132', '122231', '113222', '123122', '123221', '223211', '221132',
  '221231', '213212', '223112', '312131', '311222', '321122', '321221', '312212', '322112', '322211',
  '212123', '212321', '232121', '111323', '131123', '131321', '112313', '132113', '132311', '211313',
  '231113', '231311', '112133', '112331', '132131', '113123', '113321', '133121', '313121', '211331',
  '231131', '213113', '213311', '213131', '311123', '311321', '331121', '312113', '312311', '332111',
  '314111', '221411', '431111', '111224', '111422', '121124', '121421', '141122', '141221', '112214',
  '112412', '122114', '122411', '142112', '142211', '241211', '221114', '413111', '241112', '134111',
  '111242', '121142', '121241', '114212', '124112', '124211', '411212', '421112', '421211', '212141',
  '214121', '412121', '111143', '111341', '131141', '114113', '114311', '411113', '411311', '113141',
  '114131', '311141', '411131', '211412', '211214', '211232', '2331112',
];

function appendPattern(bars: number[], pattern: string): void {
  for (let i = 0; i < pattern.length; i++) {
    const width = Number(pattern[i]);
    const isBar = i % 2 === 0 ? 1 : 0;
    for (let w = 0; w < width; w++) {
      bars.push(isBar);
    }
  }
}

export function encodeCode128Pattern(rawText: string): BarcodeMatrix {
  const sanitized =
    rawText
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^\x20-\x7e]/g, '')
      .slice(0, 48) || 'ZINC';

  const startCodeB = 104;
  let checksum = startCodeB;
  const bars: number[] = [];
  appendPattern(bars, CODE128_PATTERNS[startCodeB]!);

  for (let i = 0; i < sanitized.length; i++) {
    const val = sanitized.charCodeAt(i) - 32;
    const clamped = val >= 0 && val <= 94 ? val : 0;
    checksum += clamped * (i + 1);
    appendPattern(bars, CODE128_PATTERNS[clamped]!);
  }

  const checkSymbol = checksum % 103;
  appendPattern(bars, CODE128_PATTERNS[checkSymbol]!);
  appendPattern(bars, CODE128_PATTERNS[106]!); // Stop

  return {
    text: sanitized,
    bars,
    totalModules: bars.length,
  };
}

// =============================================================================
// QR CODE GENERATOR (Versões 1 a 6, Byte mode, ECC Level M)
// =============================================================================

export interface QrMatrix {
  size: number;
  modules: number[][]; // 1 = preto, 0 = branco
}

const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) {
    GF_EXP[i] = GF_EXP[i - 255]!;
  }
})();

function gfMul(a: number, b: number): number {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a]! + GF_LOG[b]!]!;
}

function rsGeneratorPoly(ecCount: number): number[] {
  let poly = [1];
  for (let i = 0; i < ecCount; i++) {
    const next = new Array<number>(poly.length + 1).fill(0);
    const factor = GF_EXP[i]!;
    for (let j = 0; j < poly.length; j++) {
      next[j] = (next[j] ?? 0) ^ poly[j]!;
      next[j + 1] = (next[j + 1] ?? 0) ^ gfMul(poly[j]!, factor);
    }
    poly = next;
  }
  return poly;
}

function rsEncode(data: number[], ecCount: number): number[] {
  const gen = rsGeneratorPoly(ecCount);
  const res = new Array<number>(data.length + ecCount).fill(0);
  for (let i = 0; i < data.length; i++) res[i] = data[i]!;
  for (let i = 0; i < data.length; i++) {
    const coef = res[i]!;
    if (coef !== 0) {
      for (let j = 0; j < gen.length; j++) {
        res[i + j] = (res[i + j] ?? 0) ^ gfMul(gen[j]!, coef);
      }
    }
  }
  return res.slice(data.length);
}

interface QrVersionSpec {
  version: number;
  size: number;
  dataCodewords: number;
  ecPerBlock: number;
  blocks: number[]; // length of data codewords per block
  alignmentCenters: number[];
}

// ECC Level M para Versões 1 a 10 (suporta Pix EMV BR Code completo até ~213 bytes)
const QR_VERSIONS_M: QrVersionSpec[] = [
  {version: 1, size: 21, dataCodewords: 16, ecPerBlock: 10, blocks: [16], alignmentCenters: []},
  {version: 2, size: 25, dataCodewords: 28, ecPerBlock: 16, blocks: [28], alignmentCenters: [6, 18]},
  {version: 3, size: 29, dataCodewords: 44, ecPerBlock: 26, blocks: [44], alignmentCenters: [6, 22]},
  {version: 4, size: 33, dataCodewords: 64, ecPerBlock: 18, blocks: [32, 32], alignmentCenters: [6, 26]},
  {version: 5, size: 37, dataCodewords: 86, ecPerBlock: 24, blocks: [43, 43], alignmentCenters: [6, 30]},
  {
    version: 6,
    size: 41,
    dataCodewords: 108,
    ecPerBlock: 16,
    blocks: [27, 27, 27, 27],
    alignmentCenters: [6, 34],
  },
  {
    version: 7,
    size: 45,
    dataCodewords: 124,
    ecPerBlock: 18,
    blocks: [31, 31, 31, 31],
    alignmentCenters: [6, 22, 38],
  },
  {
    version: 8,
    size: 49,
    dataCodewords: 154,
    ecPerBlock: 22,
    blocks: [38, 38, 39, 39],
    alignmentCenters: [6, 24, 42],
  },
  {
    version: 9,
    size: 53,
    dataCodewords: 182,
    ecPerBlock: 22,
    blocks: [36, 36, 36, 37, 37],
    alignmentCenters: [6, 26, 46],
  },
  {
    version: 10,
    size: 57,
    dataCodewords: 216,
    ecPerBlock: 26,
    blocks: [43, 43, 43, 43, 44],
    alignmentCenters: [6, 28, 50],
  },
];

// Bits de formato pré-calculados para ECC Level M (00) + máscaras 0..7 com BCH(15,5) + XOR 0x5412
const FORMAT_BITS_M = [
  0x5412, // mask 0
  0x5125, // mask 1
  0x5e7c, // mask 2
  0x5b4b, // mask 3
  0x45f9, // mask 4
  0x40ce, // mask 5
  0x4f97, // mask 6
  0x4aa0, // mask 7
];

function createEmptyGrid(size: number): {modules: number[][]; reserved: boolean[][]} {
  return {
    modules: Array.from({length: size}, () => new Array<number>(size).fill(0)),
    reserved: Array.from({length: size}, () => new Array<boolean>(size).fill(false)),
  };
}

function encodeVersionInfo(version: number): number {
  let rem = version << 12;
  const poly = 0x1f25;
  for (let bit = 17; bit >= 12; bit--) {
    if ((rem >> bit) & 1) {
      rem ^= poly << (bit - 12);
    }
  }
  return (version << 12) | rem;
}

function applyVersionInfo(modules: number[][], reserved: boolean[][], version: number): void {
  if (version < 7) return;
  const size = modules.length;
  const bits = encodeVersionInfo(version);
  for (let i = 0; i < 18; i++) {
    const bit = (bits >> i) & 1;
    const a = Math.floor(i / 3);
    const b = size - 11 + (i % 3);
    // Bloco superior direito (6 linhas x 3 colunas)
    reserved[a]![b] = true;
    modules[a]![b] = bit;
    // Bloco inferior esquerdo (3 linhas x 6 colunas)
    reserved[b]![a] = true;
    modules[b]![a] = bit;
  }
}

function placeFinder(
  modules: number[][],
  reserved: boolean[][],
  row: number,
  col: number,
): void {
  const size = modules.length;
  for (let r = -1; r <= 7; r++) {
    for (let c = -1; c <= 7; c++) {
      const rr = row + r;
      const cc = col + c;
      if (rr < 0 || rr >= size || cc < 0 || cc >= size) continue;
      reserved[rr]![cc] = true;
      const isBorder = r === 0 || r === 6 || c === 0 || c === 6;
      const isCenter = r >= 2 && r <= 4 && c >= 2 && c <= 4;
      const inBox = r >= 0 && r <= 6 && c >= 0 && c <= 6;
      modules[rr]![cc] = inBox && (isBorder || isCenter) ? 1 : 0;
    }
  }
}

function placeAlignment(
  modules: number[][],
  reserved: boolean[][],
  centerRow: number,
  centerCol: number,
): void {
  if (reserved[centerRow]?.[centerCol]) return;
  for (let r = -2; r <= 2; r++) {
    for (let c = -2; c <= 2; c++) {
      const rr = centerRow + r;
      const cc = centerCol + c;
      reserved[rr]![cc] = true;
      const dist = Math.max(Math.abs(r), Math.abs(c));
      modules[rr]![cc] = dist === 2 || dist === 0 ? 1 : 0;
    }
  }
}

function applyFormatInfo(modules: number[][], maskId: number): void {
  const size = modules.length;
  const bits = FORMAT_BITS_M[maskId]!;
  for (let i = 0; i < 15; i++) {
    const bit = (bits >> i) & 1;
    // Vertical + canto superior esquerdo
    if (i < 6) {
      modules[i]![8] = bit;
    } else if (i < 8) {
      modules[i + 1]![8] = bit;
    } else {
      modules[size - 15 + i]![8] = bit;
    }
    // Horizontal
    if (i < 8) {
      modules[8]![size - 1 - i] = bit;
    } else if (i < 9) {
      modules[8]![15 - i] = bit;
    } else {
      modules[8]![15 - i - 1] = bit;
    }
  }
  modules[size - 8]![8] = 1; // Dark module
}

function maskBit(maskId: number, r: number, c: number): boolean {
  switch (maskId) {
    case 0:
      return (r + c) % 2 === 0;
    case 1:
      return r % 2 === 0;
    case 2:
      return c % 3 === 0;
    case 3:
      return (r + c) % 3 === 0;
    case 4:
      return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
    case 5:
      return ((r * c) % 2) + ((r * c) % 3) === 0;
    case 6:
      return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
    default:
      return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
  }
}

function evaluatePenalty(modules: number[][]): number {
  const n = modules.length;
  let penalty = 0;

  // Regra 1: 5+ módulos consecutivos da mesma cor
  for (let r = 0; r < n; r++) {
    let runRow = 1;
    let runCol = 1;
    for (let c = 1; c < n; c++) {
      if (modules[r]![c] === modules[r]![c - 1]) {
        runRow++;
      } else {
        if (runRow >= 5) penalty += 3 + (runRow - 5);
        runRow = 1;
      }
      if (modules[c]![r] === modules[c - 1]![r]) {
        runCol++;
      } else {
        if (runCol >= 5) penalty += 3 + (runCol - 5);
        runCol = 1;
      }
    }
    if (runRow >= 5) penalty += 3 + (runRow - 5);
    if (runCol >= 5) penalty += 3 + (runCol - 5);
  }

  // Regra 2: blocos 2x2 da mesma cor
  for (let r = 0; r < n - 1; r++) {
    for (let c = 0; c < n - 1; c++) {
      const v = modules[r]![c];
      if (
        modules[r]![c + 1] === v &&
        modules[r + 1]![c] === v &&
        modules[r + 1]![c + 1] === v
      ) {
        penalty += 3;
      }
    }
  }
  return penalty;
}

export function generateQrMatrix(rawText: string): QrMatrix {
  const utf8Bytes = Array.from(new TextEncoder().encode(rawText || 'ZINC'));
  const maxAllowed = 213; // Capacidade byte-mode versão 10 ECC-M
  const bytes = utf8Bytes.slice(0, maxAllowed);

  const spec =
    QR_VERSIONS_M.find((v) => {
      const countBits = v.version >= 10 ? 16 : 8;
      return v.dataCodewords >= Math.ceil((4 + countBits + bytes.length * 8 + 4) / 8);
    }) ?? QR_VERSIONS_M[QR_VERSIONS_M.length - 1]!;

  // Codificar fluxo de bits (Byte mode 0100 + count 8 ou 16 bits + dados + terminator)
  const countBits = spec.version >= 10 ? 16 : 8;
  const bitBuffer: number[] = [];
  const pushBits = (val: number, len: number) => {
    for (let i = len - 1; i >= 0; i--) {
      bitBuffer.push((val >> i) & 1);
    }
  };

  pushBits(0b0100, 4);
  pushBits(bytes.length, countBits);
  for (const b of bytes) pushBits(b, 8);
  const maxDataBits = spec.dataCodewords * 8;
  const terminator = Math.min(4, maxDataBits - bitBuffer.length);
  for (let i = 0; i < terminator; i++) bitBuffer.push(0);
  while (bitBuffer.length % 8 !== 0) bitBuffer.push(0);

  const dataBytes: number[] = [];
  for (let i = 0; i < bitBuffer.length; i += 8) {
    let val = 0;
    for (let b = 0; b < 8; b++) val = (val << 1) | (bitBuffer[i + b] ?? 0);
    dataBytes.push(val);
  }
  const padBytes = [0xec, 0x11];
  let padIdx = 0;
  while (dataBytes.length < spec.dataCodewords) {
    dataBytes.push(padBytes[padIdx % 2]!);
    padIdx++;
  }

  // Blocos + Reed-Solomon
  const dataBlocks: number[][] = [];
  const ecBlocks: number[][] = [];
  let cursor = 0;
  for (const blockLen of spec.blocks) {
    const slice = dataBytes.slice(cursor, cursor + blockLen);
    cursor += blockLen;
    dataBlocks.push(slice);
    ecBlocks.push(rsEncode(slice, spec.ecPerBlock));
  }

  const finalCodewords: number[] = [];
  const maxBlockLen = Math.max(...spec.blocks);
  for (let i = 0; i < maxBlockLen; i++) {
    for (const blk of dataBlocks) {
      if (i < blk.length) finalCodewords.push(blk[i]!);
    }
  }
  for (let i = 0; i < spec.ecPerBlock; i++) {
    for (const ec of ecBlocks) {
      finalCodewords.push(ec[i]!);
    }
  }

  const totalBits: number[] = [];
  for (const cw of finalCodewords) {
    for (let b = 7; b >= 0; b--) totalBits.push((cw >> b) & 1);
  }

  // Montar matriz base com padrões fixos
  const {modules: baseModules, reserved} = createEmptyGrid(spec.size);
  placeFinder(baseModules, reserved, 0, 0);
  placeFinder(baseModules, reserved, 0, spec.size - 7);
  placeFinder(baseModules, reserved, spec.size - 7, 0);

  // Timing patterns
  for (let i = 8; i < spec.size - 8; i++) {
    const bit = i % 2 === 0 ? 1 : 0;
    reserved[6]![i] = true;
    baseModules[6]![i] = bit;
    reserved[i]![6] = true;
    baseModules[i]![6] = bit;
  }

  // Alignment patterns
  for (const r of spec.alignmentCenters) {
    for (const c of spec.alignmentCenters) {
      placeAlignment(baseModules, reserved, r, c);
    }
  }

  // Version info (Versões >= 7)
  applyVersionInfo(baseModules, reserved, spec.version);

  // Reservar áreas de formato
  for (let i = 0; i < 9; i++) {
    reserved[8]![i] = true;
    reserved[i]![8] = true;
  }
  for (let i = 0; i < 8; i++) {
    reserved[8]![spec.size - 1 - i] = true;
    reserved[spec.size - 1 - i]![8] = true;
  }
  reserved[spec.size - 8]![8] = true;

  // Testar as 8 máscaras e escolher menor penalidade
  let bestModules = baseModules;
  let bestScore = Number.POSITIVE_INFINITY;

  for (let maskId = 0; maskId < 8; maskId++) {
    const candidate = baseModules.map((row) => [...row]);
    let bitIdx = 0;
    let upward = true;
    for (let col = spec.size - 1; col > 0; col -= 2) {
      if (col === 6) col--;
      for (let i = 0; i < spec.size; i++) {
        const row = upward ? spec.size - 1 - i : i;
        for (let offset = 0; offset < 2; offset++) {
          const cc = col - offset;
          if (!reserved[row]![cc]) {
            const bit = bitIdx < totalBits.length ? totalBits[bitIdx]! : 0;
            bitIdx++;
            candidate[row]![cc] = maskBit(maskId, row, cc) ? bit ^ 1 : bit;
          }
        }
      }
      upward = !upward;
    }
    applyFormatInfo(candidate, maskId);
    const score = evaluatePenalty(candidate);
    if (score < bestScore) {
      bestScore = score;
      bestModules = candidate;
    }
  }

  return {
    size: spec.size,
    modules: bestModules,
  };
}
