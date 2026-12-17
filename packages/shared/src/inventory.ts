import {parseIsoDateParts, todayIsoDateSP} from './finance.js';
import {formatBRL, parseBRLToCents} from './money.js';

export type FixedAssetCategory =
  | 'COMPUTADOR_TI'
  | 'IMPRESSORA_PDV'
  | 'MOVEL_EXPOSITOR'
  | 'MAQUINA_FERRAMENTA'
  | 'VEICULO'
  | 'ELETRO_REFRIGERACAO'
  | 'OUTRO';

export type FixedAssetConservation = 'NOVO' | 'BOM' | 'REGULAR' | 'RUIM' | 'INSERVIVEL';

export type FixedAssetStatus = 'IN_USE' | 'MAINTENANCE' | 'RETIRED' | 'SOLD' | 'LOST';

export type DepreciationMethod = 'LINEAR' | 'ACCELERATED' | 'NONE';

export type ConsumableUnit =
  | 'UNIDADE'
  | 'PACOTE'
  | 'CAIXA'
  | 'ROLO'
  | 'METRO'
  | 'KG'
  | 'LITRO'
  | 'FRASCO';

export type StockScope = 'PRODUCT' | 'RENTAL_ACERVO' | 'CONSUMABLE';

export type StockMovementType =
  | 'ENTRY'
  | 'EXIT'
  | 'ADJUSTMENT'
  | 'TRANSFER'
  | 'LOSS'
  | 'DAMAGE'
  | 'RETURN'
  | 'MAINTENANCE_OUT'
  | 'MAINTENANCE_RETURN'
  | 'OPENING_BALANCE';

export type PurchaseClassification =
  | 'RESALE_PRODUCT'
  | 'RENTAL_ASSET_ACQUISITION'
  | 'FIXED_ASSET'
  | 'CONSUMABLE'
  | 'OPERATIONAL_EXPENSE';

export type PurchaseOrderStatus =
  | 'DRAFT'
  | 'ORDERED'
  | 'PARTIALLY_RECEIVED'
  | 'RECEIVED'
  | 'CANCELLED';

export type InventorySessionStatus = 'IN_PROGRESS' | 'PENDING_APPROVAL' | 'APPROVED' | 'CANCELLED';

export type AssetInventoryDivergenceType =
  | 'MATCHED'
  | 'NOT_FOUND'
  | 'UNREGISTERED_FOUND'
  | 'LOCATION_DIVERGENCE'
  | 'STATE_DIVERGENCE';

export const FIXED_ASSET_CATEGORY_LABELS: Record<FixedAssetCategory, string> = {
  COMPUTADOR_TI: 'Computadores, Notebooks e TI',
  IMPRESSORA_PDV: 'Impressoras Térmicas e Leitores PDV',
  MOVEL_EXPOSITOR: 'Balcões, Estantes, Araras e Móveis',
  MAQUINA_FERRAMENTA: 'Máquinas e Ferramentas',
  VEICULO: 'Veículos da Loja',
  ELETRO_REFRIGERACAO: 'Eletrodomésticos e Climatização',
  OUTRO: 'Outros Bens Patrimoniais',
};

export const FIXED_ASSET_CONSERVATION_LABELS: Record<FixedAssetConservation, string> = {
  NOVO: 'Novo / Excelente',
  BOM: 'Bom estado',
  REGULAR: 'Estado regular',
  RUIM: 'Estado ruim / desgaste acentuado',
  INSERVIVEL: 'Inservível / sucata',
};

export const FIXED_ASSET_STATUS_META: Record<
  FixedAssetStatus,
  {label: string; tone: 'success' | 'warning' | 'neutral' | 'info' | 'danger'}
> = {
  IN_USE: {label: 'Em uso', tone: 'success'},
  MAINTENANCE: {label: 'Em manutenção', tone: 'warning'},
  RETIRED: {label: 'Baixado / Descartado', tone: 'neutral'},
  SOLD: {label: 'Vendido', tone: 'info'},
  LOST: {label: 'Perdido / Extraviado', tone: 'danger'},
};

export const DEPRECIATION_METHOD_LABELS: Record<DepreciationMethod, string> = {
  LINEAR: 'Linear (quotas constantes mensais)',
  ACCELERATED: 'Acelerada configurável (1,5x sobre linear)',
  NONE: 'Sem depreciação (não depreciável)',
};

export const CONSUMABLE_UNIT_LABELS: Record<ConsumableUnit, {label: string; short: string}> = {
  UNIDADE: {label: 'Unidade', short: 'un'},
  PACOTE: {label: 'Pacote', short: 'pct'},
  CAIXA: {label: 'Caixa', short: 'cx'},
  ROLO: {label: 'Rolo', short: 'rl'},
  METRO: {label: 'Metro', short: 'm'},
  KG: {label: 'Quilograma', short: 'kg'},
  LITRO: {label: 'Litro', short: 'L'},
  FRASCO: {label: 'Frasco', short: 'fr'},
};

export const STOCK_MOVEMENT_TYPE_LABELS: Record<StockMovementType, string> = {
  ENTRY: 'Entrada manual / compra',
  EXIT: 'Saída / consumo / venda',
  ADJUSTMENT: 'Ajuste de inventário',
  TRANSFER: 'Transferência interna de local',
  LOSS: 'Perda / extravio',
  DAMAGE: 'Avaria / quebra',
  RETURN: 'Devolução ao estoque',
  MAINTENANCE_OUT: 'Envio para manutenção',
  MAINTENANCE_RETURN: 'Retorno de manutenção',
  OPENING_BALANCE: 'Saldo inicial (implantação)',
};

export const PURCHASE_CLASSIFICATION_META: Record<
  PurchaseClassification,
  {label: string; shortLabel: string; effectDescription: string}
> = {
  RESALE_PRODUCT: {
    label: 'Mercadoria para revenda',
    shortLabel: 'Revenda',
    effectDescription: 'Entrada automática no estoque de produtos para venda na loja.',
  },
  RENTAL_ASSET_ACQUISITION: {
    label: 'Aquisição de acervo de locação',
    shortLabel: 'Acervo locação',
    effectDescription: 'Gera automaticamente novas peças físicas com código patrimonial e QR Code.',
  },
  FIXED_ASSET: {
    label: 'Patrimônio de uso próprio',
    shortLabel: 'Patrimônio',
    effectDescription: 'Gera bens duráveis individuais na ficha de patrimônio da loja.',
  },
  CONSUMABLE: {
    label: 'Material consumível / embalagem',
    shortLabel: 'Consumível',
    effectDescription: 'Entrada automática no estoque de insumos de produção e embalagens com lote/validade.',
  },
  OPERATIONAL_EXPENSE: {
    label: 'Despesa operacional avulsa',
    shortLabel: 'Despesa oper.',
    effectDescription: 'Gera apenas conta a pagar operacional no Financeiro, sem alterar estoques.',
  },
};

export const PURCHASE_ORDER_STATUS_META: Record<
  PurchaseOrderStatus,
  {label: string; tone: 'neutral' | 'info' | 'warning' | 'success' | 'danger'}
> = {
  DRAFT: {label: 'Rascunho', tone: 'neutral'},
  ORDERED: {label: 'Pedido enviado', tone: 'info'},
  PARTIALLY_RECEIVED: {label: 'Recebido parcial', tone: 'warning'},
  RECEIVED: {label: 'Recebido total', tone: 'success'},
  CANCELLED: {label: 'Cancelado', tone: 'danger'},
};

export const STOCK_SCOPE_LABELS: Record<StockScope, string> = {
  PRODUCT: 'Mercadorias para venda',
  RENTAL_ACERVO: 'Acervo físico de locação',
  CONSUMABLE: 'Materiais consumíveis e embalagens',
};

export const ASSET_ACCOUNTING_NOTICE =
  'Demonstrativo gerencial configurável. Os parâmetros de vida útil, valor residual e método de depreciação devem ser validados pelo contador responsável; este sistema não substitui escrituração contábil oficial nem avaliação patrimonial profissional.';

export interface DepreciationCalculationResult {
  acquisitionCostCents: number;
  residualValueCents: number;
  depreciableBaseCents: number;
  usefulLifeMonths: number;
  monthsElapsed: number;
  method: DepreciationMethod;
  annualRateBps: number;
  monthlyRateBps: number;
  monthlyQuotaCents: number;
  accumulatedDepreciationCents: number;
  bookValueCents: number;
  depreciatedPercentBps: number;
  ageMonths: number;
  memorySteps: string[];
  accountingNotice: string;
}

function diffWholeMonths(startIso: string, endIso: string): number {
  const start = parseIsoDateParts(startIso);
  const end = parseIsoDateParts(endIso);
  const rawMonths = (end.year - start.year) * 12 + (end.month - start.month);
  if (rawMonths < 0) return 0;
  // Só conta o mês cheio se o dia de referência atingiu o dia de aquisição (ou último dia)
  return end.day >= start.day ? rawMonths + 1 : rawMonths;
}

/**
 * Calcula depreciação acumulada, valor contábil líquido e memória de cálculo demonstrativa.
 * Todos os valores financeiros usam centavos inteiros.
 */
export function calculateAssetDepreciation(
  params: {
    acquisitionCostCents: number;
    residualValueCents?: number | null;
    usefulLifeMonths?: number | null;
    depreciationMethod?: DepreciationMethod | string | null;
    depreciationRateBpsAnnual?: number | null;
    acquiredAt?: string | null;
    status?: FixedAssetStatus | string | null;
  },
  referenceDateIso: string = todayIsoDateSP(),
): DepreciationCalculationResult {
  const acquisitionCostCents = Math.max(0, Math.round(params.acquisitionCostCents || 0));
  const rawResidual = Math.max(0, Math.round(params.residualValueCents ?? 0));
  const residualValueCents = Math.min(acquisitionCostCents, rawResidual);
  const depreciableBaseCents = Math.max(0, acquisitionCostCents - residualValueCents);
  const usefulLifeMonths = Math.max(1, Math.round(params.usefulLifeMonths ?? 60));

  const methodRaw = (params.depreciationMethod ?? 'LINEAR').toUpperCase();
  const method: DepreciationMethod =
    methodRaw === 'NONE' || methodRaw === 'ACCELERATED' ? methodRaw : 'LINEAR';

  let ageMonths = 0;
  if (params.acquiredAt && /^\d{4}-\d{2}-\d{2}$/.test(params.acquiredAt)) {
    ageMonths = diffWholeMonths(params.acquiredAt, referenceDateIso);
  }

  if (method === 'NONE' || depreciableBaseCents === 0) {
    const steps = [
      `Custo de aquisição: ${formatBRL(acquisitionCostCents)}`,
      `Valor residual informado: ${formatBRL(residualValueCents)}`,
      method === 'NONE'
        ? 'Método configurado: Sem depreciação (bem não depreciável ou taxa zerada).'
        : 'Base depreciável igual a R$ 0,00 (valor residual cobre integralmente o custo).',
      `Valor contábil demonstrativo em ${referenceDateIso}: ${formatBRL(acquisitionCostCents)}`,
    ];
    return {
      acquisitionCostCents,
      residualValueCents,
      depreciableBaseCents,
      usefulLifeMonths,
      monthsElapsed: ageMonths,
      method,
      annualRateBps: 0,
      monthlyRateBps: 0,
      monthlyQuotaCents: 0,
      accumulatedDepreciationCents: 0,
      bookValueCents: acquisitionCostCents,
      depreciatedPercentBps: 0,
      ageMonths,
      memorySteps: steps,
      accountingNotice: ASSET_ACCOUNTING_NOTICE,
    };
  }

  const baseAnnualRateBps =
    params.depreciationRateBpsAnnual && params.depreciationRateBpsAnnual > 0
      ? Math.round(params.depreciationRateBpsAnnual)
      : Math.round((12 / usefulLifeMonths) * 10_000);

  const effectiveAnnualRateBps =
    method === 'ACCELERATED' ? Math.round(baseAnnualRateBps * 1.5) : baseAnnualRateBps;
  const monthlyRateBps = Math.round(effectiveAnnualRateBps / 12);

  // Quota mensal sobre a base depreciável = base * taxa_anual / 12 / 10000
  const monthlyQuotaExact = (depreciableBaseCents * effectiveAnnualRateBps) / (12 * 10_000);
  const monthlyQuotaCents = Math.max(0, Math.round(monthlyQuotaExact));

  const monthsElapsed = Math.max(0, ageMonths);
  const rawAccumulated = Math.round(monthlyQuotaExact * monthsElapsed);
  const accumulatedDepreciationCents = Math.min(depreciableBaseCents, Math.max(0, rawAccumulated));
  const bookValueCents = Math.max(residualValueCents, acquisitionCostCents - accumulatedDepreciationCents);
  const depreciatedPercentBps =
    depreciableBaseCents > 0
      ? Math.min(10_000, Math.round((accumulatedDepreciationCents / depreciableBaseCents) * 10_000))
      : 0;

  const annualPct = (effectiveAnnualRateBps / 100).toFixed(2).replace('.', ',');
  const monthlyPct = (monthlyRateBps / 100).toFixed(2).replace('.', ',');

  const memorySteps = [
    `1. Base depreciável = Custo (${formatBRL(acquisitionCostCents)}) − Valor residual (${formatBRL(residualValueCents)}) = ${formatBRL(depreciableBaseCents)}.`,
    `2. Vida útil estimada: ${usefulLifeMonths} meses (${(usefulLifeMonths / 12).toFixed(1).replace('.', ',')} anos) · Método: ${DEPRECIATION_METHOD_LABELS[method]}.`,
    `3. Taxa anual configurada: ${annualPct}% ao ano (${monthlyPct}% ao mês) → Quota mensal estimada: ${formatBRL(monthlyQuotaCents)}/mês.`,
    `4. Idade do bem até ${referenceDateIso}: ${monthsElapsed} ${monthsElapsed === 1 ? 'mês completo' : 'meses completos'} (aquisição em ${params.acquiredAt || 'não informada'}).`,
    `5. Depreciação acumulada (limitada à base depreciável): ${formatBRL(accumulatedDepreciationCents)} (${(depreciatedPercentBps / 100).toFixed(1).replace('.', ',')}% da base).`,
    `6. Valor contábil líquido calculado: ${formatBRL(acquisitionCostCents)} − ${formatBRL(accumulatedDepreciationCents)} = ${formatBRL(bookValueCents)}.`,
  ];

  return {
    acquisitionCostCents,
    residualValueCents,
    depreciableBaseCents,
    usefulLifeMonths,
    monthsElapsed,
    method,
    annualRateBps: effectiveAnnualRateBps,
    monthlyRateBps,
    monthlyQuotaCents,
    accumulatedDepreciationCents,
    bookValueCents,
    depreciatedPercentBps,
    ageMonths,
    memorySteps,
    accountingNotice: ASSET_ACCOUNTING_NOTICE,
  };
}

export interface FixedAssetAlertItem {
  kind: 'WARRANTY' | 'INSURANCE' | 'REVIEW' | 'MAINTENANCE';
  severity: 'danger' | 'warning' | 'info';
  title: string;
  dueDate?: string | null;
  daysRemaining?: number | null;
}

function diffCalendarDays(fromIso: string, toIso: string): number {
  const from = parseIsoDateParts(fromIso);
  const to = parseIsoDateParts(toIso);
  const fromMs = Date.UTC(from.year, from.month - 1, from.day);
  const toMs = Date.UTC(to.year, to.month - 1, to.day);
  return Math.round((toMs - fromMs) / 86_400_000);
}

export function evaluateFixedAssetAlerts(
  asset: {
    status: string;
    warrantyUntil?: string | null;
    insuranceExpiresAt?: string | null;
    nextReviewDate?: string | null;
  },
  referenceDateIso: string = todayIsoDateSP(),
): FixedAssetAlertItem[] {
  if (asset.status === 'RETIRED' || asset.status === 'SOLD' || asset.status === 'LOST') {
    return [];
  }
  const alerts: FixedAssetAlertItem[] = [];

  if (asset.status === 'MAINTENANCE') {
    alerts.push({
      kind: 'MAINTENANCE',
      severity: 'warning',
      title: 'Bem em manutenção aguardando retorno',
    });
  }

  if (asset.warrantyUntil && /^\d{4}-\d{2}-\d{2}$/.test(asset.warrantyUntil)) {
    const days = diffCalendarDays(referenceDateIso, asset.warrantyUntil);
    if (days >= 0 && days <= 30) {
      alerts.push({
        kind: 'WARRANTY',
        severity: days <= 7 ? 'danger' : 'warning',
        title: days === 0 ? 'Garantia vence hoje' : `Garantia vence em ${days} dia(s)`,
        dueDate: asset.warrantyUntil,
        daysRemaining: days,
      });
    }
  }

  if (asset.insuranceExpiresAt && /^\d{4}-\d{2}-\d{2}$/.test(asset.insuranceExpiresAt)) {
    const days = diffCalendarDays(referenceDateIso, asset.insuranceExpiresAt);
    if (days < 0) {
      alerts.push({
        kind: 'INSURANCE',
        severity: 'danger',
        title: `Apólice de seguro vencida há ${Math.abs(days)} dia(s)`,
        dueDate: asset.insuranceExpiresAt,
        daysRemaining: days,
      });
    } else if (days <= 30) {
      alerts.push({
        kind: 'INSURANCE',
        severity: days <= 10 ? 'danger' : 'warning',
        title: days === 0 ? 'Apólice de seguro vence hoje' : `Seguro vence em ${days} dia(s)`,
        dueDate: asset.insuranceExpiresAt,
        daysRemaining: days,
      });
    }
  }

  if (asset.nextReviewDate && /^\d{4}-\d{2}-\d{2}$/.test(asset.nextReviewDate)) {
    const days = diffCalendarDays(referenceDateIso, asset.nextReviewDate);
    if (days < 0) {
      alerts.push({
        kind: 'REVIEW',
        severity: 'warning',
        title: `Revisão de inventário atrasada há ${Math.abs(days)} dia(s)`,
        dueDate: asset.nextReviewDate,
        daysRemaining: days,
      });
    } else if (days <= 15) {
      alerts.push({
        kind: 'REVIEW',
        severity: 'info',
        title: days === 0 ? 'Revisão programada para hoje' : `Revisão programada em ${days} dia(s)`,
        dueDate: asset.nextReviewDate,
        daysRemaining: days,
      });
    }
  }

  return alerts;
}

export type LotExpiryStatus = 'EXPIRED' | 'EXPIRING_SOON' | 'OK' | 'NO_EXPIRY';

export function evaluateLotExpiration(
  expiresAtIso: string | null | undefined,
  referenceDateIso: string = todayIsoDateSP(),
  alertDays = 30,
): {status: LotExpiryStatus; daysRemaining: number | null} {
  if (!expiresAtIso || !/^\d{4}-\d{2}-\d{2}$/.test(expiresAtIso)) {
    return {status: 'NO_EXPIRY', daysRemaining: null};
  }
  const days = diffCalendarDays(referenceDateIso, expiresAtIso);
  if (days < 0) return {status: 'EXPIRED', daysRemaining: days};
  if (days <= alertDays) return {status: 'EXPIRING_SOON', daysRemaining: days};
  return {status: 'OK', daysRemaining: days};
}

export function calculateReorderSuggestion(params: {
  currentQty: number;
  minQty: number;
  reorderPointQty?: number | null;
  targetMaxQty?: number | null;
}): {
  needsReorder: boolean;
  triggerQty: number;
  deficitQty: number;
  suggestedOrderQty: number;
} {
  const current = Math.max(0, params.currentQty);
  const minQty = Math.max(0, params.minQty);
  const reorderPoint = Math.max(minQty, params.reorderPointQty ?? 0);
  const triggerQty = reorderPoint > 0 ? reorderPoint : minQty;
  const needsReorder = triggerQty > 0 ? current <= triggerQty : false;

  const target = Math.max(triggerQty * 2, params.targetMaxQty ?? 0, minQty);
  const deficitQty = Math.max(0, triggerQty - current);
  const suggestedOrderQty = needsReorder ? Math.max(1, target - current) : 0;

  return {
    needsReorder,
    triggerQty,
    deficitQty,
    suggestedOrderQty,
  };
}

export interface AbcItemInput {
  id: string;
  valueCents: number;
}

export interface AbcItemResult {
  id: string;
  valueCents: number;
  sharePct: number;
  cumulativePct: number;
  abcClass: 'A' | 'B' | 'C';
}

export function computeAbcClassification(items: AbcItemInput[]): AbcItemResult[] {
  const sorted = [...items].sort((a, b) => b.valueCents - a.valueCents);
  const total = sorted.reduce((acc, item) => acc + Math.max(0, item.valueCents), 0);
  let cumulative = 0;

  return sorted.map((item) => {
    const val = Math.max(0, item.valueCents);
    const sharePct = total > 0 ? (val / total) * 100 : 0;
    cumulative += sharePct;
    const abcClass: 'A' | 'B' | 'C' = cumulative <= 80.01 ? 'A' : cumulative <= 95.01 ? 'B' : 'C';
    return {
      id: item.id,
      valueCents: val,
      sharePct: Number(sharePct.toFixed(2)),
      cumulativePct: Number(Math.min(100, cumulative).toFixed(2)),
      abcClass,
    };
  });
}

export interface ParsedNfeItem {
  lineNumber: number;
  supplierSku: string;
  barcode: string;
  description: string;
  ncm: string;
  unit: string;
  quantity: number;
  unitCostCents: number;
  totalCents: number;
}

export interface ParsedNfeDocument {
  invoiceNumber: string;
  series: string;
  accessKey: string;
  issueDate: string;
  supplierName: string;
  supplierCnpj: string;
  supplierCity: string;
  supplierState: string;
  totalCents: number;
  items: ParsedNfeItem[];
}

function decodeXmlTagText(raw: string): string {
  return raw
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_m, dec: string) => String.fromCharCode(Number(dec)))
    .replace(/&amp;/g, '&')
    .trim();
}

function extractFirstTag(block: string, tagName: string): string {
  const re = new RegExp(`<(?:[\\w-]+:)?${tagName}\\b[^>]*>([\\s\\S]*?)<\\/(?:[\\w-]+:)?${tagName}>`, 'i');
  const match = block.match(re);
  return match?.[1] ? decodeXmlTagText(match[1]) : '';
}

function parseDecimalToCents(raw: string): number {
  if (!raw) return 0;
  const normalized = raw.trim().replace(',', '.');
  const num = Number(normalized);
  if (!Number.isFinite(num)) return parseBRLToCents(raw);
  return Math.max(0, Math.round(num * 100));
}

function parseDecimalQty(raw: string): number {
  if (!raw) return 0;
  const num = Number(raw.trim().replace(',', '.'));
  if (!Number.isFinite(num) || num <= 0) return 0;
  return Number(num.toFixed(4));
}

/**
 * Parser 100% offline de XML de NF-e brasileira (<nfeProc> / <NFe> / <infNFe>).
 * Extrai emitente, cabeçalho fiscal e itens <det> para importação de compras na ZiNC.
 */
const MAX_NFE_XML_CHARS = 2 * 1024 * 1024;
const MAX_NFE_DET_ITEMS = 500;

export function parseNfeXml(xmlText: string): ParsedNfeDocument {
  if (xmlText.length > MAX_NFE_XML_CHARS) {
    throw new Error('O arquivo XML da NF-e excede o limite máximo permitido (2 MB).');
  }
  const trimmed = xmlText.trim();
  if (!trimmed || !/<(?:[\w-]+:)?infNFe\b/i.test(trimmed)) {
    throw new Error('XML inválido: tag <infNFe> da NF-e não encontrada.');
  }

  const ideBlock = extractFirstTag(trimmed, 'ide');
  const emitBlock = extractFirstTag(trimmed, 'emit');
  const totalBlock = extractFirstTag(trimmed, 'ICMSTot');

  const idAttrMatch = trimmed.match(/<(?:[\w-]+:)?infNFe\b[^>]*\bId="([^"]+)"/i);
  const rawAccessKey = extractFirstTag(trimmed, 'chNFe') || (idAttrMatch?.[1] ?? '').replace(/^NFe/i, '');
  const accessKey = rawAccessKey.replace(/\D/g, '').slice(0, 44);

  const invoiceNumber = extractFirstTag(ideBlock, 'nNF');
  const series = extractFirstTag(ideBlock, 'serie') || '1';
  const rawDate = extractFirstTag(ideBlock, 'dhEmi') || extractFirstTag(ideBlock, 'dEmi');
  const dateMatch = rawDate.match(/^(\d{4}-\d{2}-\d{2})/);
  const issueDate = dateMatch?.[1] ?? todayIsoDateSP();

  const supplierName =
    extractFirstTag(emitBlock, 'xNome') || extractFirstTag(emitBlock, 'xFant') || 'Fornecedor NF-e';
  const supplierCnpj = extractFirstTag(emitBlock, 'CNPJ').replace(/\D/g, '');
  const enderEmit = extractFirstTag(emitBlock, 'enderEmit');
  const supplierCity = extractFirstTag(enderEmit, 'xMun');
  const supplierState = extractFirstTag(enderEmit, 'UF');

  const totalCents = parseDecimalToCents(extractFirstTag(totalBlock, 'vNF'));

  const detMatches: RegExpExecArray[] = [];
  const detRe = /<(?:[\w-]+:)?det\b([^>]*)>([\s\S]*?)<\/(?:[\w-]+:)?det>/gi;
  let detMatch: RegExpExecArray | null;
  while ((detMatch = detRe.exec(trimmed)) !== null) {
    detMatches.push(detMatch);
    if (detMatches.length > MAX_NFE_DET_ITEMS) {
      throw new Error(`A NF-e excede o limite de ${MAX_NFE_DET_ITEMS} itens <det> suportados.`);
    }
  }
  if (detMatches.length === 0) {
    throw new Error('Nenhum item <det> encontrado no XML da NF-e.');
  }

  const items: ParsedNfeItem[] = detMatches.map((m, idx) => {
    const attrs = m[1] ?? '';
    const body = m[2] ?? '';
    const nItemMatch = attrs.match(/\bnItem="(\d+)"/i);
    const prodBlock = extractFirstTag(body, 'prod') || body;

    const rawBarcode = extractFirstTag(prodBlock, 'cEAN') || extractFirstTag(prodBlock, 'cEANTrib');
    const barcode = rawBarcode && rawBarcode.toUpperCase() !== 'SEM GTIN' ? rawBarcode : '';

    return {
      lineNumber: nItemMatch?.[1] ? Number(nItemMatch[1]) : idx + 1,
      supplierSku: extractFirstTag(prodBlock, 'cProd'),
      barcode,
      description: extractFirstTag(prodBlock, 'xProd') || `Item ${idx + 1}`,
      ncm: extractFirstTag(prodBlock, 'NCM').replace(/\D/g, ''),
      unit: extractFirstTag(prodBlock, 'uCom') || 'UN',
      quantity: parseDecimalQty(extractFirstTag(prodBlock, 'qCom')) || 1,
      unitCostCents: parseDecimalToCents(extractFirstTag(prodBlock, 'vUnCom')),
      totalCents: parseDecimalToCents(extractFirstTag(prodBlock, 'vProd')),
    };
  });

  return {
    invoiceNumber,
    series,
    accessKey,
    issueDate,
    supplierName,
    supplierCnpj,
    supplierCity,
    supplierState,
    totalCents:
      totalCents > 0 ? totalCents : items.reduce((acc, item) => acc + item.totalCents, 0),
    items,
  };
}
