import type {Prisma, PrismaClient} from '@prisma/client';
import type {FastifyInstance} from 'fastify';
import {createHash, randomBytes, randomUUID, timingSafeEqual} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  AppError,
  buildWhatsAppContractSignUrl,
  calculateRentalPeriodDays,
  calculateRentalPeriodUnitPriceCents,
  CONTRACT_LEGAL_REVIEW_NOTICE,
  CONTRACT_STATUS_META,
  CONTRACT_TYPE_LABELS,
  CONTRACT_VARIABLE_CATALOG,
  CONTRACT_SIGNATURE_METHOD_LABELS,
  ErrorCode,
  formatBRL,
  formatContractItemsBlock,
  generateContractPdfBytes,
  generateInstallmentSchedule,
  interpolateContractTemplate,
  parseIsoDateParts,
  RENTAL_DELIVERY_MODE_LABELS,
  shiftIsoDateDays,
  SYSTEM_CONSTANTS,
  todayIsoDateSP,
  type ContractSignatureMethod,
  type ContractStatus,
  type ContractTemplateVariables,
  type ContractType,
  type FinancePaymentMethod,
  type RentalDeliveryMode,
} from '@zinc/shared';
import {z} from 'zod';
import type {DataPaths} from '../paths.js';
import {writeAuditLog} from '../security/audit.js';
import {generateContractConfirmationCode} from '../security/crypto.js';
import {isAllowedCorsOrigin} from '../security/origin.js';
import {MemoryRateLimiter} from '../security/rate-limit.js';
import {runSerializedWriteTx} from '../security/tx-lock.js';
import {allocateNextSequenceCode, requireAnyPermission} from './catalog-helpers.js';
import {checkAvailabilityAndResolveUnits, decodePngForPdf} from './rental-availability.js';
import {createRentalFinanceEntryTx} from './rental-finance-helper.js';

const isoDateSchema = z
  .string()
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Informe uma data válida no formato AAAA-MM-DD.')
  .refine((val) => {
    try {
      parseIsoDateParts(val);
      return true;
    } catch {
      return false;
    }
  }, 'Data calendário inválida.');

const timeHHmmSchema = z
  .string()
  .trim()
  .regex(/^\d{2}:\d{2}$/, 'Informe horário válido no formato HH:mm.');

const paymentMethodSchema = z.enum([
  'PIX',
  'DINHEIRO',
  'TRANSFERENCIA',
  'CARTAO_DEBITO',
  'CARTAO_CREDITO',
  'BOLETO',
  'CREDIARIO',
  'VALE_TROCA',
  'OUTRA',
]);

const clauseCategorySchema = z.enum([
  'CONSERVATION',
  'DAMAGES_REPLACEMENT',
  'LATE_FEE',
  'CANCELLATION_RESCHEDULE',
  'DEPOSIT_CAUCAO',
  'MISUSE',
  'JURISDICTION',
  'GENERAL',
]);

const createClauseSchema = z.object({
  code: z
    .string()
    .trim()
    .min(2)
    .max(40)
    .regex(/^[A-Z0-9_-]+$/i, 'Use apenas letras, números, hífen ou underline no código.')
    .optional(),
  title: z.string().trim().min(3, 'Informe o título da cláusula.').max(140),
  category: clauseCategorySchema.default('GENERAL'),
  body: z.string().trim().min(10, 'Informe o texto completo da cláusula.').max(6000),
  sortOrder: z.number().int().min(0).max(9999).default(100),
});

const updateClauseSchema = z.object({
  title: z.string().trim().min(3).max(140).optional(),
  category: clauseCategorySchema.optional(),
  body: z.string().trim().min(10).max(6000).optional(),
  sortOrder: z.number().int().min(0).max(9999).optional(),
  active: z.boolean().optional(),
});

const createTemplateSchema = z.object({
  code: z
    .string()
    .trim()
    .min(2)
    .max(40)
    .regex(/^[A-Z0-9_-]+$/i, 'Use apenas letras, números, hífen ou underline no código.')
    .optional(),
  name: z.string().trim().min(3, 'Informe o nome do modelo.').max(140),
  contractType: z.enum(['RENTAL', 'CUSTOM_SALE']).default('RENTAL'),
  description: z.string().trim().max(400).optional().nullable(),
  body: z.string().trim().min(20, 'Informe o texto do modelo de contrato.').max(25000),
  isDefault: z.boolean().default(false),
});

const updateTemplateSchema = z.object({
  name: z.string().trim().min(3).max(140).optional(),
  contractType: z.enum(['RENTAL', 'CUSTOM_SALE']).optional(),
  description: z.string().trim().max(400).optional().nullable(),
  body: z.string().trim().min(20).max(25000).optional(),
  isDefault: z.boolean().optional(),
  active: z.boolean().optional(),
});

const contractItemInputSchema = z.object({
  itemType: z.enum(['RENTAL_MODEL', 'KIT', 'PRODUCT', 'SERVICE', 'CUSTOM']),
  rentalModelId: z.string().trim().optional().nullable(),
  kitId: z.string().trim().optional().nullable(),
  productId: z.string().trim().optional().nullable(),
  serviceId: z.string().trim().optional().nullable(),
  code: z.string().trim().max(60).optional(),
  name: z.string().trim().max(180).optional(),
  quantity: z.number().int().min(1).max(500).default(1),
  unitPriceCents: z.number().int().min(0).max(100_000_000).optional(),
  discountCents: z.number().int().min(0).max(100_000_000).default(0),
  depositCents: z.number().int().min(0).max(100_000_000).optional(),
  replacementValueCents: z.number().int().min(0).max(100_000_000).optional(),
  lateFeeDailyCents: z.number().int().min(0).max(100_000_000).optional(),
});

const createContractSchema = z.object({
  contractType: z.enum(['RENTAL', 'CUSTOM_SALE']).default('RENTAL'),
  templateId: z.string().trim().optional().nullable(),
  quoteId: z.string().trim().optional().nullable(),
  rentalOrderId: z.string().trim().optional().nullable(),
  customOrderId: z.string().trim().optional().nullable(),
  customerId: z.string().trim().optional().nullable(),
  sellerEmployeeId: z.string().trim().optional().nullable(),
  eventDate: isoDateSchema.optional().nullable().or(z.literal('').transform(() => null)),
  pickupDate: isoDateSchema.optional().nullable().or(z.literal('').transform(() => null)),
  pickupTime: timeHHmmSchema.default('09:00'),
  returnDate: isoDateSchema.optional().nullable().or(z.literal('').transform(() => null)),
  returnTime: timeHHmmSchema.default('18:00'),
  deliveryMode: z.enum(['PICKUP_STORE', 'DELIVERY_MOUNT', 'DELIVERY_ONLY']).default('PICKUP_STORE'),
  deliveryAddress: z.string().trim().max(300).optional().nullable(),
  eventTheme: z.string().trim().max(120).optional().nullable(),
  discountCents: z.number().int().min(0).max(100_000_000).optional(),
  serviceFeeCents: z.number().int().min(0).max(100_000_000).optional(),
  depositCents: z.number().int().min(0).max(100_000_000).optional(),
  signalCents: z.number().int().min(0).max(100_000_000).optional(),
  paymentMethod: paymentMethodSchema.default('PIX'),
  installmentCount: z.number().int().min(1).max(24).default(1),
  firstDueDate: isoDateSchema.optional().nullable(),
  lateFeeRuleText: z.string().trim().max(240).optional().nullable(),
  extraClauseIds: z.array(z.string().trim()).max(SYSTEM_CONSTANTS.MAX_ITEMS_ARRAY).optional(),
  bodyOverride: z.string().trim().min(20).max(30000).optional().nullable(),
  items: z.array(contractItemInputSchema).max(SYSTEM_CONSTANTS.MAX_ITEMS_ARRAY).optional(),
});

const updateContractDraftSchema = z.object({
  templateId: z.string().trim().optional().nullable(),
  renderedBody: z.string().trim().min(20).max(35000).optional(),
  reRenderFromTemplate: z.boolean().optional(),
  pickupDate: isoDateSchema.optional().nullable(),
  pickupTime: timeHHmmSchema.optional(),
  returnDate: isoDateSchema.optional().nullable(),
  returnTime: timeHHmmSchema.optional(),
  deliveryMode: z.enum(['PICKUP_STORE', 'DELIVERY_MOUNT', 'DELIVERY_ONLY']).optional(),
  deliveryAddress: z.string().trim().max(300).optional().nullable(),
  depositCents: z.number().int().min(0).max(100_000_000).optional(),
  signalCents: z.number().int().min(0).max(100_000_000).optional(),
  paymentMethod: paymentMethodSchema.optional(),
  installmentCount: z.number().int().min(1).max(24).optional(),
  firstDueDate: isoDateSchema.optional().nullable(),
  lateFeeRuleText: z.string().trim().max(240).optional().nullable(),
  extraClauseIds: z.array(z.string().trim()).max(SYSTEM_CONSTANTS.MAX_ITEMS_ARRAY).optional(),
  reason: z.string().trim().max(300).optional().nullable(),
});

const sendForSignatureSchema = z.object({
  channel: z.enum(['WHATSAPP', 'EMAIL', 'LINK']).default('WHATSAPP'),
  expiresInDays: z.number().int().min(1).max(60).default(7),
  baseWebUrl: z.string().trim().max(300).optional().nullable(),
});

const signInPersonSchema = z.object({
  signerName: z.string().trim().min(2, 'Informe o nome completo do assinante.').max(140),
  signerDocument: z.string().trim().max(30).optional().nullable(),
  signatureImageDataUrl: z
    .string()
    .trim()
    .min(32, 'Desenhe a assinatura na tela antes de confirmar.')
    .max(1_500_000),
  signalAccountId: z.string().trim().optional().nullable(),
  signalPaidNowCents: z.number().int().min(0).max(100_000_000).optional(),
});

const uploadPhysicalSchema = z.object({
  fileName: z.string().trim().min(1).max(180),
  mimeType: z.string().trim().toLowerCase().max(80),
  dataBase64: z
    .string()
    .min(16, 'Arquivo assinado inválido ou vazio.')
    .max(SYSTEM_CONSTANTS.MAX_UPLOAD_BASE64_LENGTH, 'Arquivo digitalizado excede o limite de tamanho.'),
  signerName: z.string().trim().max(140).optional().nullable(),
  signerDocument: z.string().trim().max(30).optional().nullable(),
  notes: z.string().trim().max(500).optional().nullable(),
  signalAccountId: z.string().trim().optional().nullable(),
  signalPaidNowCents: z.number().int().min(0).max(100_000_000).optional(),
});

const publicSignSchema = z.object({
  confirmationCode: z
    .string()
    .trim()
    .min(8, 'Informe o código de confirmação de 8 caracteres.')
    .max(16),
  signerName: z.string().trim().min(2, 'Informe seu nome completo.').max(140),
  signerDocument: z.string().trim().max(30).optional().nullable(),
  acceptTerms: z.literal(true, 'Confirme a leitura integral e o aceite dos termos.'),
  signatureImageDataUrl: z.string().trim().max(1_500_000).optional().nullable(),
});

const addendumSchema = z.object({
  title: z.string().trim().min(3, 'Informe o título do aditivo.').max(140),
  reason: z.string().trim().min(3, 'Informe o motivo do aditivo.').max(500),
  newPickupDate: isoDateSchema.optional().nullable(),
  newPickupTime: timeHHmmSchema.optional(),
  newReturnDate: isoDateSchema.optional().nullable(),
  newReturnTime: timeHHmmSchema.optional(),
  items: z.array(contractItemInputSchema).min(1).max(SYSTEM_CONSTANTS.MAX_ITEMS_ARRAY).optional(),
  discountCents: z.number().int().min(0).max(100_000_000).optional(),
  serviceFeeCents: z.number().int().min(0).max(100_000_000).optional(),
  depositCents: z.number().int().min(0).max(100_000_000).optional(),
  installmentCount: z.number().int().min(1).max(24).optional(),
  firstDueDate: isoDateSchema.optional().nullable(),
  extraClauseText: z.string().trim().max(4000).optional().nullable(),
});

const cancelContractSchema = z.object({
  reason: z.string().trim().min(3, 'Informe o motivo do cancelamento / distrato.').max(500),
  cancellationFeeCents: z.number().int().min(0).max(100_000_000).default(0),
  distratoNotes: z.string().trim().max(2000).optional().nullable(),
  cancelOpenInstallments: z.boolean().default(true),
  releaseRentalOrder: z.boolean().default(true),
});

export interface ContractStoredItem {
  itemType: 'RENTAL_MODEL' | 'KIT' | 'PRODUCT' | 'SERVICE' | 'CUSTOM';
  rentalModelId: string | null;
  kitId: string | null;
  productId: string | null;
  serviceId: string | null;
  code: string;
  name: string;
  quantity: number;
  days: number;
  unitPriceCents: number;
  discountCents: number;
  totalCents: number;
  depositCents: number;
  replacementValueCents: number;
  lateFeeDailyCents: number;
  photoDataUrl: string | null;
}

function sha256Hex(input: string | Buffer): string {
  return createHash('sha256').update(input).digest('hex');
}

function isSafeSignatureImageDataUrl(raw: string | null | undefined): boolean {
  if (!raw) return false;
  if (raw.length > 1_500_000) return false;
  return /^data:image\/(png|jpeg|jpg);base64,[A-Za-z0-9+/=]+$/i.test(raw.trim());
}

function verifyPhysicalFileMagicBytes(mimeType: string, buf: Buffer): boolean {
  if (buf.length < 8) return false;
  if (mimeType === 'application/pdf') {
    return buf.subarray(0, 5).toString('ascii') === '%PDF-';
  }
  if (mimeType === 'image/jpeg' || mimeType === 'image/jpg') {
    return buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  }
  if (mimeType === 'image/png') {
    return (
      buf[0] === 0x89 &&
      buf[1] === 0x50 &&
      buf[2] === 0x4e &&
      buf[3] === 0x47 &&
      buf[4] === 0x0d &&
      buf[5] === 0x0a &&
      buf[6] === 0x1a &&
      buf[7] === 0x0a
    );
  }
  return false;
}

function safeParseItems(json: string): ContractStoredItem[] {
  try {
    const parsed = JSON.parse(json) as unknown;
    return Array.isArray(parsed) ? (parsed as ContractStoredItem[]) : [];
  } catch {
    return [];
  }
}

function safeParseStringArray(json: string): string[] {
  try {
    const parsed = JSON.parse(json) as unknown;
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

function formatDateTimeSP(date: Date | null | undefined): string | null {
  if (!date) return null;
  try {
    return new Intl.DateTimeFormat('pt-BR', {
      timeZone: 'America/Sao_Paulo',
      dateStyle: 'short',
      timeStyle: 'medium',
    }).format(date);
  } catch {
    return date.toISOString();
  }
}

function formatCompanyAddress(company: {
  street?: string | null;
  number?: string | null;
  neighborhood?: string | null;
  city?: string | null;
  state?: string | null;
} | null): string {
  if (!company) return 'Endereco da loja ZiNC Decoracoes & Festas';
  const parts = [
    company.street,
    company.number,
    company.neighborhood,
    company.city && company.state ? `${company.city}/${company.state}` : company.city,
  ].filter(Boolean);
  return parts.join(', ') || 'Endereco da loja ZiNC Decoracoes & Festas';
}

function formatCustomerAddress(customer: {
  addresses?: Array<{
    street: string;
    number: string;
    complement?: string | null;
    neighborhood: string;
    city: string;
    state: string;
    isPrimary: boolean;
  }>;
}): string {
  const addr = customer.addresses?.find((a) => a.isPrimary) ?? customer.addresses?.[0];
  if (!addr) return '';
  return [
    `${addr.street}, ${addr.number}`,
    addr.complement || null,
    addr.neighborhood,
    `${addr.city}/${addr.state}`,
  ]
    .filter(Boolean)
    .join(' - ');
}

function computeContentHash(params: {
  renderedBody: string;
  items: ContractStoredItem[];
  totalCents: number;
  depositCents: number;
  pickupDate: string | null;
  returnDate: string | null;
}): string {
  const canonical = JSON.stringify({
    renderedBody: params.renderedBody,
    items: params.items.map((i) => ({
      code: i.code,
      name: i.name,
      quantity: i.quantity,
      days: i.days,
      totalCents: i.totalCents,
    })),
    totalCents: params.totalCents,
    depositCents: params.depositCents,
    pickupDate: params.pickupDate,
    returnDate: params.returnDate,
  });
  return sha256Hex(canonical);
}

function buildPaymentSummaryText(params: {
  paymentMethod: string;
  totalCents: number;
  signalCents: number;
  installmentCount: number;
}): string {
  const remaining = Math.max(0, params.totalCents - params.signalCents);
  const inst = Math.max(1, params.installmentCount);
  if (params.signalCents > 0 && remaining > 0) {
    return `${params.paymentMethod}: sinal de ${formatBRL(params.signalCents)} + saldo de ${formatBRL(remaining)} em ${inst}x`;
  }
  if (inst > 1) {
    return `${params.paymentMethod} em ${inst}x (total ${formatBRL(params.totalCents)})`;
  }
  return `${params.paymentMethod} a vista (${formatBRL(params.totalCents)})`;
}

function buildContractVariables(params: {
  code: string;
  issuedDate: string;
  company: {
    legalName?: string | null;
    tradeName?: string | null;
    cnpj?: string | null;
    legalRepName?: string | null;
    legalRepCpf?: string | null;
    street?: string | null;
    number?: string | null;
    neighborhood?: string | null;
    city?: string | null;
    state?: string | null;
  } | null;
  customerName: string;
  customerDocument?: string | null;
  customerPhone?: string | null;
  customerAddress?: string | null;
  items: ContractStoredItem[];
  pickupDate?: string | null;
  pickupTime?: string | null;
  returnDate?: string | null;
  returnTime?: string | null;
  totalCents: number;
  depositCents: number;
  paymentSummary: string;
  lateFeeRuleText: string;
}): ContractTemplateVariables {
  const days =
    params.pickupDate && params.returnDate
      ? calculateRentalPeriodDays(params.pickupDate, params.returnDate)
      : 1;
  const pickupLabel = params.pickupDate
    ? `${params.pickupDate} as ${params.pickupTime || '09:00'}`
    : 'A combinar';
  const returnLabel = params.returnDate
    ? `${params.returnDate} as ${params.returnTime || '18:00'}`
    : 'A combinar';
  const periodo =
    params.pickupDate && params.returnDate
      ? `${pickupLabel} ate ${returnLabel} (${days} dia(s))`
      : 'Conforme cronograma da encomenda/venda';

  return {
    'contrato.codigo': params.code,
    'contrato.data_emissao': params.issuedDate,
    'cliente.nome': params.customerName,
    'cliente.cpf_cnpj': params.customerDocument || 'Nao informado',
    'cliente.telefone': params.customerPhone || 'Nao informado',
    'cliente.endereco': params.customerAddress || 'Conforme cadastro da loja',
    itens: formatContractItemsBlock(params.items),
    periodo,
    data_retirada: pickupLabel,
    data_devolucao: returnLabel,
    valor_total: formatBRL(params.totalCents),
    caucao: formatBRL(params.depositCents),
    forma_pagamento: params.paymentSummary,
    multa_atraso: params.lateFeeRuleText,
    'empresa.razao_social':
      params.company?.legalName || params.company?.tradeName || 'ZiNC Decoracoes & Festas',
    'empresa.nome_fantasia': params.company?.tradeName || 'ZiNC Decoracoes & Festas',
    'empresa.cnpj': params.company?.cnpj || 'Nao informado',
    'empresa.endereco': formatCompanyAddress(params.company),
    'empresa.responsavel_nome': params.company?.legalRepName || 'Administracao da Loja',
    'empresa.responsavel_cpf': params.company?.legalRepCpf || 'Nao informado',
  };
}

async function resolveContractItems(
  db: PrismaClient | Prisma.TransactionClient,
  pickupDate: string | null,
  returnDate: string | null,
  rawItems: z.infer<typeof contractItemInputSchema>[],
): Promise<{
  items: ContractStoredItem[];
  subtotalCents: number;
  suggestedDepositCents: number;
}> {
  const pDate = pickupDate || todayIsoDateSP();
  const rDate = returnDate && returnDate >= pDate ? returnDate : pDate;
  const days = calculateRentalPeriodDays(pDate, rDate);

  const items: ContractStoredItem[] = [];
  let subtotalCents = 0;
  let suggestedDepositCents = 0;

  for (const raw of rawItems) {
    const qty = Math.max(1, raw.quantity);
    if (raw.itemType === 'RENTAL_MODEL' && raw.rentalModelId) {
      const model = await db.rentalModel.findUnique({
        where: {id: raw.rentalModelId},
        include: {photos: {orderBy: {sortOrder: 'asc'}, take: 1}},
      });
      if (!model || !model.active) {
        throw new AppError({
          code: ErrorCode.NOT_FOUND,
          message: 'Modelo de locação informado não encontrado ou inativo.',
        });
      }
      const auto = calculateRentalPeriodUnitPriceCents({
        dailyPriceCents: model.dailyPriceCents,
        weekendPriceCents: model.weekendPriceCents,
        weekPriceCents: model.weekPriceCents,
        pickupDate: pDate,
        returnDate: rDate,
      });
      const unitPriceCents = raw.unitPriceCents ?? auto.unitPriceCents;
      const gross = unitPriceCents * qty;
      const discount = Math.min(gross, raw.discountCents);
      const totalCents = gross - discount;
      const dep = (raw.depositCents ?? model.depositCents) * qty;
      subtotalCents += totalCents;
      suggestedDepositCents += dep;
      items.push({
        itemType: 'RENTAL_MODEL',
        rentalModelId: model.id,
        kitId: null,
        productId: null,
        serviceId: null,
        code: model.code,
        name: model.name,
        quantity: qty,
        days,
        unitPriceCents,
        discountCents: discount,
        totalCents,
        depositCents: dep,
        replacementValueCents: raw.replacementValueCents ?? model.replacementValueCents,
        lateFeeDailyCents: raw.lateFeeDailyCents ?? model.lateFeeDailyCents,
        photoDataUrl: model.photos[0]?.dataUrl ?? null,
      });
    } else if (raw.itemType === 'KIT' && raw.kitId) {
      const kit = await db.kit.findUnique({
        where: {id: raw.kitId},
        include: {photos: {orderBy: {sortOrder: 'asc'}, take: 1}},
      });
      if (!kit || !kit.active) {
        throw new AppError({code: ErrorCode.NOT_FOUND, message: 'Kit não encontrado ou inativo.'});
      }
      const unitPriceCents =
        raw.unitPriceCents ?? (kit.promoPriceCents > 0 ? kit.promoPriceCents : kit.regularTotalCents);
      const gross = unitPriceCents * qty;
      const discount = Math.min(gross, raw.discountCents);
      const totalCents = gross - discount;
      const dep = (raw.depositCents ?? kit.depositCents) * qty;
      subtotalCents += totalCents;
      suggestedDepositCents += dep;
      items.push({
        itemType: 'KIT',
        rentalModelId: null,
        kitId: kit.id,
        productId: null,
        serviceId: null,
        code: kit.code,
        name: kit.name,
        quantity: qty,
        days,
        unitPriceCents,
        discountCents: discount,
        totalCents,
        depositCents: dep,
        replacementValueCents: raw.replacementValueCents ?? 0,
        lateFeeDailyCents: raw.lateFeeDailyCents ?? 0,
        photoDataUrl: kit.photos[0]?.dataUrl ?? null,
      });
    } else if (raw.itemType === 'PRODUCT' && raw.productId) {
      const prod = await db.product.findUnique({
        where: {id: raw.productId},
        include: {photos: {orderBy: {sortOrder: 'asc'}, take: 1}},
      });
      if (!prod || !prod.active) {
        throw new AppError({code: ErrorCode.NOT_FOUND, message: 'Produto não encontrado ou inativo.'});
      }
      const unitPriceCents = raw.unitPriceCents ?? (prod.promoPriceCents ?? prod.salePriceCents);
      const gross = unitPriceCents * qty;
      const discount = Math.min(gross, raw.discountCents);
      const totalCents = gross - discount;
      subtotalCents += totalCents;
      items.push({
        itemType: 'PRODUCT',
        rentalModelId: null,
        kitId: null,
        productId: prod.id,
        serviceId: null,
        code: prod.sku,
        name: prod.name,
        quantity: qty,
        days: 1,
        unitPriceCents,
        discountCents: discount,
        totalCents,
        depositCents: 0,
        replacementValueCents: 0,
        lateFeeDailyCents: 0,
        photoDataUrl: prod.photos[0]?.dataUrl ?? null,
      });
    } else if (raw.itemType === 'SERVICE' && raw.serviceId) {
      const svc = await db.decorationService.findUnique({where: {id: raw.serviceId}});
      if (!svc || !svc.active) {
        throw new AppError({code: ErrorCode.NOT_FOUND, message: 'Serviço não encontrado ou inativo.'});
      }
      const unitPriceCents =
        raw.unitPriceCents ?? (svc.basePriceCents > 0 ? svc.basePriceCents : svc.unitPriceCents);
      const gross = unitPriceCents * qty;
      const discount = Math.min(gross, raw.discountCents);
      const totalCents = gross - discount;
      subtotalCents += totalCents;
      items.push({
        itemType: 'SERVICE',
        rentalModelId: null,
        kitId: null,
        productId: null,
        serviceId: svc.id,
        code: svc.code,
        name: svc.name,
        quantity: qty,
        days: 1,
        unitPriceCents,
        discountCents: discount,
        totalCents,
        depositCents: 0,
        replacementValueCents: 0,
        lateFeeDailyCents: 0,
        photoDataUrl: null,
      });
    } else {
      const unitPriceCents = raw.unitPriceCents ?? 0;
      const gross = unitPriceCents * qty;
      const discount = Math.min(gross, raw.discountCents);
      const totalCents = gross - discount;
      const dep = (raw.depositCents ?? 0) * qty;
      subtotalCents += totalCents;
      suggestedDepositCents += dep;
      items.push({
        itemType: 'CUSTOM',
        rentalModelId: null,
        kitId: null,
        productId: null,
        serviceId: null,
        code: raw.code || 'SOB-MEDIDA',
        name: raw.name || 'Item personalizado ZiNC',
        quantity: qty,
        days: 1,
        unitPriceCents,
        discountCents: discount,
        totalCents,
        depositCents: dep,
        replacementValueCents: raw.replacementValueCents ?? 0,
        lateFeeDailyCents: raw.lateFeeDailyCents ?? 0,
        photoDataUrl: null,
      });
    }
  }

  return {items, subtotalCents, suggestedDepositCents};
}

function buildChecklistFromItems(
  items: ContractStoredItem[],
  deliveryMode: string,
): string[] {
  const modeLabel =
    RENTAL_DELIVERY_MODE_LABELS[(deliveryMode as RentalDeliveryMode) ?? 'PICKUP_STORE'] ??
    deliveryMode;
  const lines = [
    `Conferencia (${modeLabel}): validar quantidade, limpeza e ausencia de avarias na entrega/retirada.`,
  ];
  for (const item of items) {
    lines.push(`${item.quantity}x [${item.code}] ${item.name} — conferido em perfeito estado.`);
  }
  lines.push(
    'Termo de responsabilidade: declaro ter conferido todas as pecas acima e assumo a guarda e conservacao ate a devolucao.',
  );
  return lines;
}

async function activateContractTx(
  tx: Prisma.TransactionClient,
  contractId: string,
  actor: {userId: string; name: string},
  options?: {
    signalAccountId?: string | null;
    signalPaidNowCents?: number;
  },
): Promise<{rentalOrderId: string | null; financeEntryId: string | null}> {
  const contract = await tx.contract.findUnique({
    where: {id: contractId},
  });
  if (!contract) {
    throw new AppError({code: ErrorCode.NOT_FOUND, message: 'Contrato não encontrado.'});
  }

  const items = safeParseItems(contract.itemsJson);
  let rentalOrderId = contract.rentalOrderId;
  let financeEntryId = contract.financeEntryId;
  const todayIso = todayIsoDateSP();

  // 1. Se for contrato de LOCAÇÃO sem RentalOrder ainda vinculada, confirma reserva real no acervo (anti-conflito!)
  if (contract.contractType === 'RENTAL' && !rentalOrderId && items.length > 0) {
    const pickupDate = contract.pickupDate || todayIso;
    const returnDate =
      contract.returnDate && contract.returnDate >= pickupDate ? contract.returnDate : pickupDate;
    const pickupTime = contract.pickupTime || '09:00';
    const returnTime = contract.returnTime || '18:00';

    const checkItems = items
      .filter((it) => it.itemType !== 'CUSTOM')
      .map((it) => ({
        itemType: it.itemType as 'RENTAL_MODEL' | 'KIT' | 'PRODUCT' | 'SERVICE',
        rentalModelId: it.rentalModelId,
        kitId: it.kitId,
        productId: it.productId,
        serviceId: it.serviceId,
        quantity: it.quantity,
      }));

    const availability =
      checkItems.length > 0
        ? await checkAvailabilityAndResolveUnits(tx, {
            pickupDate,
            pickupTime,
            returnDate,
            returnTime,
            excludeQuoteId: contract.quoteId,
            items: checkItems,
          })
        : {allAvailable: true, items: [], resolvedAllocations: []};

    if (!availability.allAvailable) {
      throw new AppError({
        code: ErrorCode.CONFLICT,
        statusCode: 409,
        message:
          'Conflito de disponibilidade detectado ao ativar contrato e confirmar reserva do acervo.',
        details: availability,
      });
    }

    const rentalCode = await allocateNextSequenceCode(tx, 'LOCACAO', 'LOC-', 6);
    const paidSignalCents = Math.min(
      contract.totalCents,
      options?.signalPaidNowCents ?? contract.signalCents ?? 0,
    );

    const createdRental = await tx.rentalOrder.create({
      data: {
        code: rentalCode,
        quoteId: contract.quoteId,
        contractId: contract.id,
        customerId: contract.customerId,
        customerName: contract.customerName,
        customerPhone: contract.customerPhone,
        sellerEmployeeId: contract.sellerEmployeeId,
        sellerName: contract.sellerName ?? actor.name,
        status: 'RESERVED',
        eventDate: contract.eventDate,
        pickupDate,
        pickupTime,
        returnDate,
        returnTime,
        deliveryMode: contract.deliveryMode,
        deliveryAddress: contract.deliveryAddress,
        eventTheme: contract.eventTheme,
        subtotalCents: contract.subtotalCents,
        discountCents: contract.discountCents,
        serviceFeeCents: contract.serviceFeeCents,
        totalCents: contract.totalCents,
        depositRequiredCents: contract.depositCents,
        depositHeldCents: 0,
        signalRequiredCents: contract.signalCents,
        signalPaidCents: paidSignalCents,
        signalPaymentMethod: paidSignalCents > 0 ? contract.paymentMethod : null,
        balancePaymentMethod: contract.paymentMethod,
        installmentCount: contract.installmentCount,
        notes: `Confirmado via contrato ${contract.code}.`,
        createdByUserId: actor.userId,
        createdByName: actor.name,
        items: {
          create: items
            .filter((it) => it.itemType !== 'CUSTOM')
            .map((it, idx) => ({
              itemType: it.itemType,
              rentalModelId: it.rentalModelId,
              kitId: it.kitId,
              productId: it.productId,
              serviceId: it.serviceId,
              code: it.code,
              name: it.name,
              quantity: it.quantity,
              days: it.days,
              unitPriceCents: it.unitPriceCents,
              discountCents: it.discountCents,
              totalCents: it.totalCents,
              replacementValueCents: it.replacementValueCents,
              lateFeeDailyCents: it.lateFeeDailyCents,
              sortOrder: idx,
            })),
        },
        allocations: {
          create: availability.resolvedAllocations.map((alloc) => ({
            rentalUnitId: alloc.rentalUnitId,
            rentalModelId: alloc.rentalModelId,
            unitAssetCode: alloc.unitAssetCode,
            status: 'RESERVED',
          })),
        },
        events: {
          create: [
            {
              fromStatus: null,
              toStatus: 'RESERVED',
              actionLabel: `Reserva confirmada pela ativação do contrato ${contract.code}`,
              notes: `Peças bloqueadas e agendadas para ${pickupDate} (${pickupTime}).`,
              actorUserId: actor.userId,
              actorName: actor.name,
            },
          ],
        },
      },
    });

    rentalOrderId = createdRental.id;

    // Baixar estoque de produtos incluídos com verificação atômica
    for (const it of items) {
      if (it.itemType === 'PRODUCT' && it.productId) {
        const prodUpdate = await tx.product.updateMany({
          where: {id: it.productId, currentStockQty: {gte: it.quantity}},
          data: {currentStockQty: {decrement: it.quantity}, lastMovedAt: new Date()},
        });
        if (prodUpdate.count !== 1) {
          throw new AppError({
            code: ErrorCode.CONFLICT,
            statusCode: 409,
            message: `Estoque insuficiente para "${it.name}" ao ativar contrato.`,
          });
        }
        const prod = await tx.product.findUniqueOrThrow({
          where: {id: it.productId},
          select: {currentStockQty: true, costCents: true},
        });
        await tx.stockMovement.create({
          data: {
            itemScope: 'PRODUCT',
            productId: it.productId,
            movementType: 'SALE_OUT',
            quantityDelta: -it.quantity,
            balanceAfter: prod.currentStockQty,
            unitCostCents: prod.costCents,
            reason: `Contrato ${contract.code} / Reserva ${rentalCode}`,
            documentRef: contract.code,
            originType: 'RENTAL_ORDER',
            originId: createdRental.id,
            actorUserId: actor.userId,
            actorName: actor.name,
          },
        });
      }
    }

    if (contract.quoteId) {
      await tx.rentalQuote.updateMany({
        where: {id: contract.quoteId, status: {not: 'CONVERTED'}},
        data: {
          status: 'CONVERTED',
          convertedRentalId: createdRental.id,
          provisionalHoldEnabled: false,
          holdExpiresAt: null,
        },
      });
    }
  } else if (rentalOrderId) {
    // Garante vínculo bilateral se locação já existia antes do contrato
    const existingOrder = await tx.rentalOrder.findUnique({where: {id: rentalOrderId}});
    if (existingOrder) {
      await tx.rentalOrder.update({
        where: {id: existingOrder.id},
        data: {contractId: contract.id},
      });
      await tx.rentalOrderEvent.create({
        data: {
          rentalOrderId: existingOrder.id,
          fromStatus: existingOrder.status,
          toStatus: existingOrder.status,
          actionLabel: `Contrato ${contract.code} assinado e ativado`,
          notes: 'Documentação contratual vinculada à reserva.',
          actorUserId: actor.userId,
          actorName: actor.name,
        },
      });
      if (!financeEntryId && existingOrder.financeEntryId) {
        financeEntryId = existingOrder.financeEntryId;
      }
    }
  }

  // 2. Gerar Contas a Receber e cronograma de parcelas no Financeiro se ainda não existir
  if (contract.totalCents > 0 && !financeEntryId) {
    const paidNow = Math.min(
      contract.totalCents,
      options?.signalPaidNowCents ?? (options?.signalAccountId ? contract.signalCents : 0),
    );
    const fin = await createRentalFinanceEntryTx(tx, {
      kind: 'RECEIVABLE',
      origin: contract.contractType === 'RENTAL' ? 'LOCACAO' : 'MANUAL',
      originRefId: rentalOrderId || contract.id,
      description: `Contrato ${contract.code} · ${contract.customerName}`,
      customerId: contract.customerId,
      totalCents: contract.totalCents,
      paidNowCents: paidNow,
      paidPaymentMethod: (contract.paymentMethod as FinancePaymentMethod) || 'PIX',
      balancePaymentMethod: (contract.paymentMethod as FinancePaymentMethod) || 'PIX',
      accountId: options?.signalAccountId ?? null,
      installmentCount: contract.installmentCount,
      firstDueDate: contract.firstDueDate || contract.pickupDate || todayIso,
      notes: `Gerado na ativação do contrato ${contract.code}.`,
      actorUserId: actor.userId,
      actorName: actor.name,
    });
    financeEntryId = fin.financeEntryId;

    if (rentalOrderId) {
      await tx.rentalOrder.update({
        where: {id: rentalOrderId},
        data: {financeEntryId},
      });
    }
  }

  await tx.contract.update({
    where: {id: contract.id},
    data: {
      status: 'ACTIVE',
      activatedAt: contract.activatedAt ?? new Date(),
      rentalOrderId,
      financeEntryId,
    },
  });

  return {rentalOrderId, financeEntryId};
}

function serializeContractSummary(
  c: {
    id: string;
    code: string;
    contractType: string;
    originType: string;
    status: string;
    versionNumber: number;
    templateId: string | null;
    customerId: string;
    quoteId: string | null;
    rentalOrderId: string | null;
    customOrderId?: string | null;
    financeEntryId: string | null;
    customerName: string;
    customerDocument: string | null;
    customerPhone: string | null;
    customerEmail: string | null;
    pickupDate: string | null;
    pickupTime: string | null;
    returnDate: string | null;
    returnTime: string | null;
    deliveryMode: string;
    totalCents: number;
    depositCents: number;
    signalCents: number;
    paymentMethod: string;
    installmentCount: number;
    paymentSummary: string | null;
    sentAt: Date | null;
    sentChannel: string | null;
    signTokenExpiresAt: Date | null;
    signatureMethod: string | null;
    signedAt: Date | null;
    signerName: string | null;
    physicalAttachmentName: string | null;
    signedDocumentHash: string | null;
    activatedAt: Date | null;
    completedAt: Date | null;
    cancelledAt: Date | null;
    cancellationReason: string | null;
    cancellationFeeCents: number;
    createdAt: Date;
    updatedAt: Date;
    _count?: {addenda: number; versions: number};
  },
  todayIso: string,
  expiringCutoffIso: string,
) {
  const isUnsignedAlert = c.status === 'DRAFT' || c.status === 'AWAITING_SIGNATURE';
  const isExpiringSoon =
    Boolean(c.returnDate) &&
    c.status === 'ACTIVE' &&
    c.returnDate! >= todayIso &&
    c.returnDate! <= expiringCutoffIso;
  const isOverdueReturn =
    Boolean(c.returnDate) && c.status === 'ACTIVE' && c.returnDate! < todayIso;

  return {
    id: c.id,
    code: c.code,
    contractType: c.contractType as ContractType,
    originType: c.originType,
    status: c.status as ContractStatus,
    versionNumber: c.versionNumber,
    templateId: c.templateId,
    customerId: c.customerId,
    quoteId: c.quoteId,
    rentalOrderId: c.rentalOrderId,
    customOrderId: c.customOrderId ?? null,
    financeEntryId: c.financeEntryId,
    customerName: c.customerName,
    customerDocument: c.customerDocument,
    customerPhone: c.customerPhone,
    customerEmail: c.customerEmail,
    pickupDate: c.pickupDate,
    pickupTime: c.pickupTime,
    returnDate: c.returnDate,
    returnTime: c.returnTime,
    deliveryMode: c.deliveryMode,
    totalCents: c.totalCents,
    depositCents: c.depositCents,
    signalCents: c.signalCents,
    paymentMethod: c.paymentMethod,
    installmentCount: c.installmentCount,
    paymentSummary: c.paymentSummary,
    sentAt: c.sentAt?.toISOString() ?? null,
    sentChannel: c.sentChannel,
    signTokenExpiresAt: c.signTokenExpiresAt?.toISOString() ?? null,
    signatureMethod: (c.signatureMethod as ContractSignatureMethod | null) ?? null,
    signedAt: c.signedAt?.toISOString() ?? null,
    signerName: c.signerName,
    physicalAttachmentName: c.physicalAttachmentName,
    signedDocumentHash: c.signedDocumentHash,
    activatedAt: c.activatedAt?.toISOString() ?? null,
    completedAt: c.completedAt?.toISOString() ?? null,
    cancelledAt: c.cancelledAt?.toISOString() ?? null,
    cancellationReason: c.cancellationReason,
    cancellationFeeCents: c.cancellationFeeCents,
    addendaCount: c._count?.addenda ?? 0,
    versionsCount: c._count?.versions ?? 1,
    isUnsignedAlert,
    isExpiringSoon,
    isOverdueReturn,
    createdAt: c.createdAt.toISOString(),
    updatedAt: c.updatedAt.toISOString(),
  };
}

export function registerContractRoutes(
  app: FastifyInstance,
  prisma: PrismaClient,
  paths: DataPaths,
): void {
  const canView = requireAnyPermission(prisma, ['contracts:view', 'contracts:edit']);
  const canEdit = requireAnyPermission(prisma, ['contracts:edit']);

  const publicSignIpLimiter = new MemoryRateLimiter({
    maxAttempts: 25,
    windowMs: 10 * 60_000,
    maxEntries: 5000,
  });
  const publicSignTokenLimiter = new MemoryRateLimiter({
    maxAttempts: 20,
    windowMs: 10 * 60_000,
    maxEntries: 5000,
  });
  publicSignIpLimiter.startCleanupInterval(5 * 60 * 1000);
  publicSignTokenLimiter.startCleanupInterval(5 * 60 * 1000);
  app.addHook('onClose', async () => {
    publicSignIpLimiter.stopCleanupInterval();
    publicSignTokenLimiter.stopCleanupInterval();
  });

  function checkPublicSignRateLimit(ip: string, tokenHash: string, scope: 'get' | 'post' | 'pdf'): void {
    const ipDecision = publicSignIpLimiter.consume(`${scope}:ip:${ip || 'unknown'}`);
    if (!ipDecision.allowed) {
      throw new AppError({
        code: ErrorCode.RATE_LIMITED,
        statusCode: 429,
        message: 'Muitas tentativas em curto intervalo. Aguarde alguns minutos antes de tentar novamente.',
      });
    }
    const tokenDecision = publicSignTokenLimiter.consume(`${scope}:token:${tokenHash.slice(0, 24)}`);
    if (!tokenDecision.allowed) {
      throw new AppError({
        code: ErrorCode.RATE_LIMITED,
        statusCode: 429,
        message: 'Muitas tentativas para este link de contrato. Aguarde alguns minutos ou solicite novo envio.',
      });
    }
  }

  // 1. Biblioteca de Cláusulas
  app.get('/api/v1/contracts/clauses', {preHandler: canView}, async (request, reply) => {
    const query = request.query as {includeInactive?: string; category?: string};
    const includeInactive = query.includeInactive === 'true';

    const clauses = await prisma.contractClause.findMany({
      where: {
        ...(includeInactive ? {} : {active: true}),
        ...(query.category ? {category: query.category} : {}),
      },
      orderBy: [{sortOrder: 'asc'}, {title: 'asc'}],
    });

    return reply.status(200).send({clauses});
  });

  app.post('/api/v1/contracts/clauses', {preHandler: canEdit}, async (request, reply) => {
    const parsed = createClauseSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new AppError({
        code: ErrorCode.VALIDATION_ERROR,
        message: parsed.error.issues[0]?.message ?? 'Dados de cláusula inválidos.',
      });
    }

    const code =
      parsed.data.code?.toUpperCase() ||
      `CLS-${randomBytes(3).toString('hex').toUpperCase()}`;

    const duplicate = await prisma.contractClause.findUnique({where: {code}});
    if (duplicate) {
      throw new AppError({
        code: ErrorCode.CONFLICT,
        statusCode: 409,
        message: `Já existe uma cláusula com o código ${code}.`,
      });
    }

    const created = await prisma.contractClause.create({
      data: {
        code,
        title: parsed.data.title,
        category: parsed.data.category,
        body: parsed.data.body,
        sortOrder: parsed.data.sortOrder,
        active: true,
      },
    });

    const actor = request.authUser!;
    await writeAuditLog(prisma, {
      actorUserId: actor.userId,
      actorName: actor.name,
      actorRole: actor.roleName,
      action: 'CONTRACT_CLAUSE_CREATED',
      entityType: 'ContractClause',
      entityId: created.id,
      summary: `Cláusula "${created.title}" (${created.code}) criada.`,
      ipAddress: request.ip,
      requestId: request.id,
    });

    return reply.status(201).send({clause: created});
  });

  app.patch('/api/v1/contracts/clauses/:id', {preHandler: canEdit}, async (request, reply) => {
    const {id} = request.params as {id: string};
    const parsed = updateClauseSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new AppError({
        code: ErrorCode.VALIDATION_ERROR,
        message: parsed.error.issues[0]?.message ?? 'Dados inválidos.',
      });
    }

    const existing = await prisma.contractClause.findUnique({where: {id}});
    if (!existing) {
      throw new AppError({code: ErrorCode.NOT_FOUND, message: 'Cláusula não encontrada.'});
    }

    const updated = await prisma.contractClause.update({
      where: {id},
      data: {
        ...(parsed.data.title !== undefined ? {title: parsed.data.title} : {}),
        ...(parsed.data.category !== undefined ? {category: parsed.data.category} : {}),
        ...(parsed.data.body !== undefined ? {body: parsed.data.body} : {}),
        ...(parsed.data.sortOrder !== undefined ? {sortOrder: parsed.data.sortOrder} : {}),
        ...(parsed.data.active !== undefined ? {active: parsed.data.active} : {}),
      },
    });

    return reply.status(200).send({clause: updated});
  });

  app.delete('/api/v1/contracts/clauses/:id', {preHandler: canEdit}, async (request, reply) => {
    const {id} = request.params as {id: string};
    const existing = await prisma.contractClause.findUnique({where: {id}});
    if (!existing) {
      throw new AppError({code: ErrorCode.NOT_FOUND, message: 'Cláusula não encontrada.'});
    }
    const updated = await prisma.contractClause.update({
      where: {id},
      data: {active: false},
    });
    return reply.status(200).send({clause: updated});
  });

  // 2. Modelos de Contrato editáveis (com aviso jurídico e variáveis)
  app.get('/api/v1/contracts/templates', {preHandler: canView}, async (request, reply) => {
    const query = request.query as {includeInactive?: string};
    const includeInactive = query.includeInactive === 'true';

    const templates = await prisma.contractTemplate.findMany({
      where: includeInactive ? undefined : {active: true},
      orderBy: [{contractType: 'asc'}, {isDefault: 'desc'}, {name: 'asc'}],
    });

    return reply.status(200).send({
      templates,
      legalReviewNotice: CONTRACT_LEGAL_REVIEW_NOTICE,
      variables: CONTRACT_VARIABLE_CATALOG,
    });
  });

  app.post('/api/v1/contracts/templates', {preHandler: canEdit}, async (request, reply) => {
    const parsed = createTemplateSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new AppError({
        code: ErrorCode.VALIDATION_ERROR,
        message: parsed.error.issues[0]?.message ?? 'Dados de modelo inválidos.',
      });
    }

    const code =
      parsed.data.code?.toUpperCase() ||
      `TPL-${randomBytes(3).toString('hex').toUpperCase()}`;

    const duplicate = await prisma.contractTemplate.findUnique({where: {code}});
    if (duplicate) {
      throw new AppError({
        code: ErrorCode.CONFLICT,
        statusCode: 409,
        message: `Já existe um modelo de contrato com o código ${code}.`,
      });
    }

    const created = await prisma.$transaction(async (tx) => {
      if (parsed.data.isDefault) {
        await tx.contractTemplate.updateMany({
          where: {contractType: parsed.data.contractType, isDefault: true},
          data: {isDefault: false},
        });
      }
      return tx.contractTemplate.create({
        data: {
          code,
          name: parsed.data.name,
          contractType: parsed.data.contractType,
          description: parsed.data.description ?? null,
          body: parsed.data.body,
          isDefault: parsed.data.isDefault,
          active: true,
        },
      });
    });

    const actor = request.authUser!;
    await writeAuditLog(prisma, {
      actorUserId: actor.userId,
      actorName: actor.name,
      actorRole: actor.roleName,
      action: 'CONTRACT_TEMPLATE_CREATED',
      entityType: 'ContractTemplate',
      entityId: created.id,
      summary: `Modelo de contrato "${created.name}" (${created.code}) criado.`,
      ipAddress: request.ip,
      requestId: request.id,
    });

    return reply.status(201).send({template: created});
  });

  app.patch('/api/v1/contracts/templates/:id', {preHandler: canEdit}, async (request, reply) => {
    const {id} = request.params as {id: string};
    const parsed = updateTemplateSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new AppError({
        code: ErrorCode.VALIDATION_ERROR,
        message: parsed.error.issues[0]?.message ?? 'Dados de modelo inválidos.',
      });
    }

    const existing = await prisma.contractTemplate.findUnique({where: {id}});
    if (!existing) {
      throw new AppError({code: ErrorCode.NOT_FOUND, message: 'Modelo de contrato não encontrado.'});
    }

    const nextType = parsed.data.contractType ?? existing.contractType;
    const updated = await prisma.$transaction(async (tx) => {
      if (parsed.data.isDefault) {
        await tx.contractTemplate.updateMany({
          where: {contractType: nextType, isDefault: true, id: {not: id}},
          data: {isDefault: false},
        });
      }
      return tx.contractTemplate.update({
        where: {id},
        data: {
          ...(parsed.data.name !== undefined ? {name: parsed.data.name} : {}),
          ...(parsed.data.contractType !== undefined
            ? {contractType: parsed.data.contractType}
            : {}),
          ...(parsed.data.description !== undefined
            ? {description: parsed.data.description}
            : {}),
          ...(parsed.data.body !== undefined ? {body: parsed.data.body} : {}),
          ...(parsed.data.isDefault !== undefined ? {isDefault: parsed.data.isDefault} : {}),
          ...(parsed.data.active !== undefined ? {active: parsed.data.active} : {}),
        },
      });
    });

    const actor = request.authUser!;
    await writeAuditLog(prisma, {
      actorUserId: actor.userId,
      actorName: actor.name,
      actorRole: actor.roleName,
      action: 'CONTRACT_TEMPLATE_UPDATED',
      entityType: 'ContractTemplate',
      entityId: updated.id,
      summary: `Modelo de contrato "${updated.name}" (${updated.code}) atualizado.`,
      ipAddress: request.ip,
      requestId: request.id,
    });

    return reply.status(200).send({template: updated});
  });

  app.delete('/api/v1/contracts/templates/:id', {preHandler: canEdit}, async (request, reply) => {
    const {id} = request.params as {id: string};
    const existing = await prisma.contractTemplate.findUnique({where: {id}});
    if (!existing) {
      throw new AppError({code: ErrorCode.NOT_FOUND, message: 'Modelo de contrato não encontrado.'});
    }
    const updated = await prisma.contractTemplate.update({
      where: {id},
      data: {active: false, isDefault: false},
    });
    return reply.status(200).send({template: updated});
  });

  // 3. Listagem de Contratos e Alertas
  app.get('/api/v1/contracts', {preHandler: canView}, async (request, reply) => {
    const query = request.query as {
      q?: string;
      status?: string;
      contractType?: string;
      unsignedOnly?: string;
      expiringDays?: string;
    };
    const todayIso = todayIsoDateSP();
    const expDays = Math.max(1, Math.min(90, Number(query.expiringDays ?? 7) || 7));
    const expiringCutoffIso = shiftIsoDateDays(todayIso, expDays);

    const rows = await prisma.contract.findMany({
      where: {
        ...(query.status ? {status: query.status} : {}),
        ...(query.contractType ? {contractType: query.contractType} : {}),
        ...(query.unsignedOnly === 'true' ? {status: {in: ['DRAFT', 'AWAITING_SIGNATURE']}} : {}),
        ...(query.q?.trim()
          ? {
              OR: [
                {code: {contains: query.q.trim()}},
                {customerName: {contains: query.q.trim()}},
                {customerDocument: {contains: query.q.trim()}},
              ],
            }
          : {}),
      },
      include: {
        _count: {select: {addenda: true, versions: true}},
      },
      orderBy: [{createdAt: 'desc'}],
      take: 250,
    });

    const contracts = rows.map((c) => serializeContractSummary(c, todayIso, expiringCutoffIso));

    const [draftCount, awaitingSignatureCount, activeCount, expiringCount] = await Promise.all([
      prisma.contract.count({where: {status: 'DRAFT'}}),
      prisma.contract.count({where: {status: 'AWAITING_SIGNATURE'}}),
      prisma.contract.count({where: {status: 'ACTIVE'}}),
      prisma.contract.count({
        where: {
          status: 'ACTIVE',
          returnDate: {gte: todayIso, lte: expiringCutoffIso},
        },
      }),
    ]);

    return reply.status(200).send({
      contracts,
      alerts: {
        draftCount,
        awaitingSignatureCount,
        unsignedTotalCount: draftCount + awaitingSignatureCount,
        activeCount,
        expiringCount,
      },
      legalReviewNotice: CONTRACT_LEGAL_REVIEW_NOTICE,
    });
  });

  // 4. Detalhe completo do Contrato
  app.get('/api/v1/contracts/:id', {preHandler: canView}, async (request, reply) => {
    const {id} = request.params as {id: string};
    const contract = await prisma.contract.findUnique({
      where: {id},
      include: {
        template: {select: {id: true, code: true, name: true, contractType: true}},
        customer: {include: {phones: true, emails: true, addresses: true}},
        quote: {select: {id: true, code: true, status: true}},
        rentalOrder: {
          include: {
            allocations: {orderBy: {unitAssetCode: 'asc'}},
          },
        },
        financeEntry: {
          include: {installments: {orderBy: {installmentNumber: 'asc'}}},
        },
        versions: {orderBy: {versionNumber: 'desc'}},
        addenda: {orderBy: {addendumNumber: 'desc'}},
      },
    });

    if (!contract) {
      throw new AppError({code: ErrorCode.NOT_FOUND, message: 'Contrato não encontrado.'});
    }

    const todayIso = todayIsoDateSP();
    const expiringCutoffIso = shiftIsoDateDays(todayIso, 7);

    return reply.status(200).send({
      contract: {
        ...serializeContractSummary(contract, todayIso, expiringCutoffIso),
        customerAddress: contract.customerAddress,
        sellerEmployeeId: contract.sellerEmployeeId,
        sellerName: contract.sellerName,
        eventDate: contract.eventDate,
        deliveryAddress: contract.deliveryAddress,
        eventTheme: contract.eventTheme,
        subtotalCents: contract.subtotalCents,
        discountCents: contract.discountCents,
        serviceFeeCents: contract.serviceFeeCents,
        firstDueDate: contract.firstDueDate,
        lateFeeRuleText: contract.lateFeeRuleText,
        renderedBody: contract.renderedBody,
        contentHashSha256: contract.contentHashSha256,
        signerDocument: contract.signerDocument,
        signedIp: contract.signedIp,
        signatureImageDataUrl: contract.signatureImageDataUrl,
        physicalAttachmentId: contract.physicalAttachmentId,
        distratoNotes: contract.distratoNotes,
        items: safeParseItems(contract.itemsJson),
        checklist: safeParseStringArray(contract.checklistJson),
        template: contract.template,
        quote: contract.quote,
        rentalOrder: contract.rentalOrder,
        financeEntry: contract.financeEntry,
        versions: contract.versions.map((v) => ({
          ...v,
          createdAt: v.createdAt.toISOString(),
        })),
        addenda: contract.addenda.map((a) => ({
          ...a,
          deltaItems: safeParseItems(a.deltaItemsJson),
          createdAt: a.createdAt.toISOString(),
        })),
      },
      legalReviewNotice: CONTRACT_LEGAL_REVIEW_NOTICE,
    });
  });

  // 5. Criar Contrato (a partir de Orçamento, Locação ou direto — sem redigitar dados!)
  app.post('/api/v1/contracts', {preHandler: canEdit}, async (request, reply) => {
    const parsed = createContractSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new AppError({
        code: ErrorCode.VALIDATION_ERROR,
        message: parsed.error.issues[0]?.message ?? 'Dados inválidos para criação de contrato.',
      });
    }

    const data = parsed.data;
    const actor = request.authUser!;
    const todayIso = todayIsoDateSP();

    let originType: 'RENTAL_QUOTE' | 'RENTAL_ORDER' | 'CUSTOM_ORDER' | 'DIRECT' = 'DIRECT';
    let contractType: ContractType = data.contractType;
    let customerId = data.customerId ?? '';
    let quoteId = data.quoteId ?? null;
    let rentalOrderId = data.rentalOrderId ?? null;
    let existingFinanceEntryId: string | null = null;

    let pickupDate = data.pickupDate ?? null;
    let pickupTime = data.pickupTime;
    let returnDate = data.returnDate ?? null;
    let returnTime = data.returnTime;
    let eventDate = data.eventDate ?? null;
    let deliveryMode = data.deliveryMode;
    let deliveryAddress = data.deliveryAddress ?? null;
    let eventTheme = data.eventTheme ?? null;
    let discountCents = data.discountCents ?? 0;
    let serviceFeeCents = data.serviceFeeCents ?? 0;
    let depositCentsOverride = data.depositCents;
    let signalCents = data.signalCents ?? 0;
    let paymentMethod = data.paymentMethod;
    let installmentCount = data.installmentCount;
    const firstDueDate = data.firstDueDate ?? null;
    let sellerEmployeeId = data.sellerEmployeeId ?? null;
    let sellerName: string | null = null;
    let items: ContractStoredItem[] = [];
    let subtotalCents = 0;
    let suggestedDepositCents: number;

    if (rentalOrderId) {
      const order = await prisma.rentalOrder.findUnique({
        where: {id: rentalOrderId},
        include: {
          items: {
            orderBy: {sortOrder: 'asc'},
            include: {
              rentalModel: {include: {photos: {orderBy: {sortOrder: 'asc'}, take: 1}}},
              kit: {include: {photos: {orderBy: {sortOrder: 'asc'}, take: 1}}},
              product: {include: {photos: {orderBy: {sortOrder: 'asc'}, take: 1}}},
            },
          },
        },
      });
      if (!order) {
        throw new AppError({code: ErrorCode.NOT_FOUND, message: 'Locação vinculada não encontrada.'});
      }
      originType = 'RENTAL_ORDER';
      contractType = 'RENTAL';
      customerId = customerId || order.customerId;
      quoteId = quoteId ?? order.quoteId;
      existingFinanceEntryId = order.financeEntryId;
      pickupDate = pickupDate ?? order.pickupDate;
      pickupTime = order.pickupTime;
      returnDate = returnDate ?? order.returnDate;
      returnTime = order.returnTime;
      eventDate = eventDate ?? order.eventDate;
      deliveryMode = (order.deliveryMode as 'PICKUP_STORE' | 'DELIVERY_MOUNT' | 'DELIVERY_ONLY') || deliveryMode;
      deliveryAddress = deliveryAddress ?? order.deliveryAddress;
      eventTheme = eventTheme ?? order.eventTheme;
      discountCents = data.discountCents ?? order.discountCents;
      serviceFeeCents = data.serviceFeeCents ?? order.serviceFeeCents;
      depositCentsOverride = data.depositCents ?? order.depositRequiredCents;
      signalCents = data.signalCents ?? (order.signalPaidCents || order.signalRequiredCents);
      paymentMethod =
        (order.balancePaymentMethod as z.infer<typeof paymentMethodSchema>) || paymentMethod;
      installmentCount = data.installmentCount || order.installmentCount || 1;
      sellerEmployeeId = sellerEmployeeId ?? order.sellerEmployeeId;
      sellerName = order.sellerName;

      items = order.items.map((it) => ({
        itemType: it.itemType as ContractStoredItem['itemType'],
        rentalModelId: it.rentalModelId,
        kitId: it.kitId,
        productId: it.productId,
        serviceId: it.serviceId,
        code: it.code,
        name: it.name,
        quantity: it.quantity,
        days: it.days,
        unitPriceCents: it.unitPriceCents,
        discountCents: it.discountCents,
        totalCents: it.totalCents,
        depositCents: 0,
        replacementValueCents: it.replacementValueCents,
        lateFeeDailyCents: it.lateFeeDailyCents,
        photoDataUrl:
          it.rentalModel?.photos[0]?.dataUrl ??
          it.kit?.photos[0]?.dataUrl ??
          it.product?.photos[0]?.dataUrl ??
          null,
      }));
      subtotalCents = order.subtotalCents;
      suggestedDepositCents = order.depositRequiredCents;
    } else if (quoteId) {
      const quote = await prisma.rentalQuote.findUnique({
        where: {id: quoteId},
        include: {
          items: {
            orderBy: {sortOrder: 'asc'},
            include: {
              rentalModel: {include: {photos: {orderBy: {sortOrder: 'asc'}, take: 1}}},
              kit: {include: {photos: {orderBy: {sortOrder: 'asc'}, take: 1}}},
              product: {include: {photos: {orderBy: {sortOrder: 'asc'}, take: 1}}},
            },
          },
        },
      });
      if (!quote) {
        throw new AppError({code: ErrorCode.NOT_FOUND, message: 'Orçamento vinculado não encontrado.'});
      }
      originType = 'RENTAL_QUOTE';
      contractType = quote.kind === 'SALE' ? 'CUSTOM_SALE' : 'RENTAL';
      customerId = customerId || (quote.customerId ?? '');
      if (quote.convertedRentalId) {
        rentalOrderId = quote.convertedRentalId;
        const linkedRental = await prisma.rentalOrder.findUnique({
          where: {id: quote.convertedRentalId},
        });
        existingFinanceEntryId = linkedRental?.financeEntryId ?? null;
      }
      pickupDate = pickupDate ?? quote.pickupDate;
      pickupTime = quote.pickupTime;
      returnDate = returnDate ?? quote.returnDate;
      returnTime = quote.returnTime;
      eventDate = eventDate ?? quote.eventDate;
      deliveryMode =
        (quote.deliveryMode as 'PICKUP_STORE' | 'DELIVERY_MOUNT' | 'DELIVERY_ONLY') || deliveryMode;
      deliveryAddress = deliveryAddress ?? quote.deliveryAddress;
      eventTheme = eventTheme ?? quote.eventTheme;
      discountCents = data.discountCents ?? quote.discountCents;
      serviceFeeCents = data.serviceFeeCents ?? quote.serviceFeeCents;
      depositCentsOverride = data.depositCents ?? quote.depositCents;
      signalCents = data.signalCents ?? quote.suggestedSignalCents;
      sellerEmployeeId = sellerEmployeeId ?? quote.sellerEmployeeId;
      sellerName = quote.sellerName;

      items = quote.items.map((it) => ({
        itemType: it.itemType as ContractStoredItem['itemType'],
        rentalModelId: it.rentalModelId,
        kitId: it.kitId,
        productId: it.productId,
        serviceId: it.serviceId,
        code: it.code,
        name: it.name,
        quantity: it.quantity,
        days: it.days,
        unitPriceCents: it.unitPriceCents,
        discountCents: it.discountCents,
        totalCents: it.totalCents,
        depositCents: it.depositCents,
        replacementValueCents: it.rentalModel?.replacementValueCents ?? 0,
        lateFeeDailyCents: it.rentalModel?.lateFeeDailyCents ?? 0,
        photoDataUrl:
          it.photoDataUrl ||
          it.rentalModel?.photos[0]?.dataUrl ||
          it.kit?.photos[0]?.dataUrl ||
          it.product?.photos[0]?.dataUrl ||
          null,
      }));
      subtotalCents = quote.subtotalCents;
      suggestedDepositCents = quote.depositCents;
    } else if (data.customOrderId) {
      const customOrder = await prisma.customOrder.findUnique({
        where: {id: data.customOrderId},
      });
      if (!customOrder) {
        throw new AppError({
          code: ErrorCode.NOT_FOUND,
          message: 'Encomenda vinculada não encontrada.',
        });
      }
      originType = 'CUSTOM_ORDER';
      contractType = 'CUSTOM_SALE';
      customerId = customerId || customOrder.customerId;
      existingFinanceEntryId = customOrder.financeEntryId;
      pickupDate = pickupDate ?? customOrder.dueDate;
      pickupTime = customOrder.dueTime;
      returnDate = returnDate ?? customOrder.dueDate;
      returnTime = customOrder.dueTime;
      eventDate = eventDate ?? customOrder.dueDate;
      deliveryMode =
        (customOrder.deliveryMode as 'PICKUP_STORE' | 'DELIVERY_MOUNT' | 'DELIVERY_ONLY') ||
        deliveryMode;
      deliveryAddress = deliveryAddress ?? customOrder.deliveryAddress;
      eventTheme = eventTheme ?? (customOrder.theme || customOrder.title);
      discountCents = data.discountCents ?? customOrder.discountCents;
      serviceFeeCents = data.serviceFeeCents ?? customOrder.extraFeeCents;
      depositCentsOverride = data.depositCents ?? 0;
      signalCents = data.signalCents ?? customOrder.signalPaidCents;
      paymentMethod =
        (customOrder.paymentMethod as z.infer<typeof paymentMethodSchema>) || paymentMethod;
      installmentCount = data.installmentCount || customOrder.installmentCount || 1;
      sellerEmployeeId = sellerEmployeeId ?? customOrder.sellerEmployeeId;
      sellerName = customOrder.sellerName;
      subtotalCents = customOrder.subtotalCents;
      suggestedDepositCents = 0;
      items = [
        {
          itemType: 'CUSTOM',
          rentalModelId: null,
          kitId: null,
          productId: null,
          serviceId: null,
          code: customOrder.code,
          name: customOrder.title,
          quantity: 1,
          days: 1,
          unitPriceCents: customOrder.subtotalCents,
          discountCents: customOrder.discountCents,
          totalCents: customOrder.totalCents,
          depositCents: 0,
          replacementValueCents: 0,
          lateFeeDailyCents: 0,
          photoDataUrl: null,
        },
      ];
    } else if (data.items && data.items.length > 0) {
      const resolved = await resolveContractItems(prisma, pickupDate, returnDate, data.items);
      items = resolved.items;
      subtotalCents = resolved.subtotalCents;
      suggestedDepositCents = resolved.suggestedDepositCents;
    } else {
      throw new AppError({
        code: ErrorCode.VALIDATION_ERROR,
        message: 'Vincule um orçamento/locação/encomenda ou inclua ao menos um item no contrato.',
      });
    }

    if (!customerId) {
      throw new AppError({
        code: ErrorCode.VALIDATION_ERROR,
        message: 'Selecione um cliente cadastrado para emitir o contrato.',
      });
    }

    const customer = await prisma.customer.findUnique({
      where: {id: customerId},
      include: {phones: true, emails: true, addresses: true},
    });
    if (!customer || !customer.active) {
      throw new AppError({code: ErrorCode.NOT_FOUND, message: 'Cliente não encontrado ou inativo.'});
    }

    if (contractType === 'RENTAL') {
      pickupDate = pickupDate || todayIso;
      returnDate = returnDate && returnDate >= pickupDate ? returnDate : pickupDate;
    }

    const company = await prisma.company.findUnique({where: {id: 'zinc-loja-unica'}});
    const template = data.templateId
      ? await prisma.contractTemplate.findUnique({where: {id: data.templateId}})
      : await prisma.contractTemplate.findFirst({
          where: {contractType, active: true},
          orderBy: [{isDefault: 'desc'}, {createdAt: 'asc'}],
        });

    if (!template && !data.bodyOverride) {
      throw new AppError({
        code: ErrorCode.NOT_FOUND,
        message: 'Nenhum modelo de contrato ativo encontrado.',
      });
    }

    const extraClauses =
      data.extraClauseIds && data.extraClauseIds.length > 0
        ? await prisma.contractClause.findMany({
            where: {id: {in: data.extraClauseIds}, active: true},
            orderBy: {sortOrder: 'asc'},
          })
        : [];

    const effectiveDiscount = Math.min(subtotalCents, discountCents);
    const totalCents = Math.max(0, subtotalCents - effectiveDiscount + serviceFeeCents);
    const depositCents = depositCentsOverride ?? suggestedDepositCents;
    const effectiveSignal = Math.min(totalCents, signalCents);
    const paymentSummary = buildPaymentSummaryText({
      paymentMethod,
      totalCents,
      signalCents: effectiveSignal,
      installmentCount,
    });
    const lateFeeRuleText =
      data.lateFeeRuleText ||
      (contractType === 'RENTAL'
        ? 'Multa diaria equivalente a taxa de atraso do acervo ou 20% da diaria por dia excedente'
        : 'Multa moratoria de 2% + juros de 1% a.m. sobre parcelas em atraso');

    const primaryPhone =
      customer.phones.find((p) => p.isPrimary)?.phone ?? customer.phones[0]?.phone ?? null;
    const primaryEmail =
      customer.emails.find((e) => e.isPrimary)?.email ?? customer.emails[0]?.email ?? null;
    const customerAddress = deliveryAddress || formatCustomerAddress(customer);

    const created = await prisma.$transaction(async (tx) => {
      const code = await allocateNextSequenceCode(tx, 'CONTRATO', 'CTR-', 6);
      const vars = buildContractVariables({
        code,
        issuedDate: todayIso,
        company,
        customerName: customer.name,
        customerDocument: customer.document,
        customerPhone: primaryPhone,
        customerAddress,
        items,
        pickupDate,
        pickupTime,
        returnDate,
        returnTime,
        totalCents,
        depositCents,
        paymentSummary,
        lateFeeRuleText,
      });

      const baseTemplateBody = data.bodyOverride || template!.body;
      const clausesSuffix =
        extraClauses.length > 0
          ? '\n\nCLAUSULAS ADICIONAIS SELECIONADAS\n' +
            extraClauses.map((cl) => `${cl.title}:\n${cl.body}`).join('\n\n')
          : '';
      const renderedBody = interpolateContractTemplate(baseTemplateBody + clausesSuffix, vars);
      const contentHashSha256 = computeContentHash({
        renderedBody,
        items,
        totalCents,
        depositCents,
        pickupDate,
        returnDate,
      });

      const checklist = buildChecklistFromItems(items, deliveryMode);

      const saved = await tx.contract.create({
        data: {
          code,
          contractType,
          originType,
          status: 'DRAFT',
          versionNumber: 1,
          templateId: template?.id ?? null,
          customerId: customer.id,
          quoteId,
          rentalOrderId,
          financeEntryId: existingFinanceEntryId,
          customOrderId: data.customOrderId ?? null,
          customerName: customer.name,
          customerDocument: customer.document,
          customerPhone: primaryPhone,
          customerEmail: primaryEmail,
          customerAddress: customerAddress || null,
          sellerEmployeeId,
          sellerName: sellerName ?? actor.name,
          eventDate,
          pickupDate,
          pickupTime,
          returnDate,
          returnTime,
          deliveryMode,
          deliveryAddress,
          eventTheme,
          itemsJson: JSON.stringify(items),
          checklistJson: JSON.stringify(checklist),
          subtotalCents,
          discountCents: effectiveDiscount,
          serviceFeeCents,
          totalCents,
          depositCents,
          signalCents: effectiveSignal,
          paymentMethod,
          installmentCount,
          firstDueDate: firstDueDate || pickupDate || todayIso,
          paymentSummary,
          lateFeeRuleText,
          renderedBody,
          contentHashSha256,
          createdByUserId: actor.userId,
          createdByName: actor.name,
          versions: {
            create: [
              {
                versionNumber: 1,
                changeType: 'INITIAL',
                reason: `Emissão inicial (${originType})`,
                renderedBody,
                itemsJson: JSON.stringify(items),
                totalCents,
                depositCents,
                contentHashSha256,
                actorUserId: actor.userId,
                actorName: actor.name,
              },
            ],
          },
        },
      });

      if (rentalOrderId) {
        await tx.rentalOrder.update({
          where: {id: rentalOrderId},
          data: {contractId: saved.id},
        });
      }
      if (data.customOrderId) {
        await tx.customOrder.update({
          where: {id: data.customOrderId},
          data: {contractId: saved.id},
        });
      }

      await writeAuditLog(tx, {
        actorUserId: actor.userId,
        actorName: actor.name,
        actorRole: actor.roleName,
        action: 'CONTRACT_CREATED',
        entityType: 'Contract',
        entityId: saved.id,
        summary: `Contrato ${saved.code} emitido para ${saved.customerName} (${formatBRL(saved.totalCents)}).`,
        ipAddress: request.ip,
        requestId: request.id,
      });

      return saved;
    });

    const expiringCutoffIso = shiftIsoDateDays(todayIso, 7);
    return reply.status(201).send({
      contract: serializeContractSummary(created, todayIso, expiringCutoffIso),
    });
  });

  // 6. Atualizar rascunho ou contrato aguardando assinatura
  app.patch('/api/v1/contracts/:id', {preHandler: canEdit}, async (request, reply) => {
    const {id} = request.params as {id: string};
    const parsed = updateContractDraftSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new AppError({
        code: ErrorCode.VALIDATION_ERROR,
        message: parsed.error.issues[0]?.message ?? 'Dados inválidos para atualizar contrato.',
      });
    }

    const existing = await prisma.contract.findUnique({where: {id}});
    if (!existing) {
      throw new AppError({code: ErrorCode.NOT_FOUND, message: 'Contrato não encontrado.'});
    }
    if (!['DRAFT', 'AWAITING_SIGNATURE'].includes(existing.status)) {
      throw new AppError({
        code: ErrorCode.CONFLICT,
        statusCode: 409,
        message:
          'Contratos ativos ou finalizados devem ser alterados mediante Aditivo Contratual.',
      });
    }

    const data = parsed.data;
    const actor = request.authUser!;
    const company = await prisma.company.findUnique({where: {id: 'zinc-loja-unica'}});
    const items = safeParseItems(existing.itemsJson);

    const nextPickupDate = data.pickupDate !== undefined ? data.pickupDate : existing.pickupDate;
    const nextPickupTime = data.pickupTime ?? existing.pickupTime ?? '09:00';
    const nextReturnDate = data.returnDate !== undefined ? data.returnDate : existing.returnDate;
    const nextReturnTime = data.returnTime ?? existing.returnTime ?? '18:00';
    const nextDepositCents = data.depositCents ?? existing.depositCents;
    const nextSignalCents =
      data.signalCents !== undefined ? Math.min(existing.totalCents, data.signalCents) : existing.signalCents;
    const nextPaymentMethod = data.paymentMethod ?? existing.paymentMethod;
    const nextInstallmentCount = data.installmentCount ?? existing.installmentCount;
    const nextLateFeeRule = data.lateFeeRuleText ?? existing.lateFeeRuleText ?? '';
    const paymentSummary = buildPaymentSummaryText({
      paymentMethod: nextPaymentMethod,
      totalCents: existing.totalCents,
      signalCents: nextSignalCents,
      installmentCount: nextInstallmentCount,
    });

    let nextRenderedBody = data.renderedBody ?? existing.renderedBody;
    if (data.reRenderFromTemplate || data.templateId) {
      const tpl = await prisma.contractTemplate.findUnique({
        where: {id: data.templateId ?? existing.templateId ?? ''},
      });
      if (tpl) {
        const extraClauses =
          data.extraClauseIds && data.extraClauseIds.length > 0
            ? await prisma.contractClause.findMany({
                where: {id: {in: data.extraClauseIds}, active: true},
                orderBy: {sortOrder: 'asc'},
              })
            : [];
        const vars = buildContractVariables({
          code: existing.code,
          issuedDate: todayIsoDateSP(existing.createdAt),
          company,
          customerName: existing.customerName,
          customerDocument: existing.customerDocument,
          customerPhone: existing.customerPhone,
          customerAddress: data.deliveryAddress ?? existing.customerAddress,
          items,
          pickupDate: nextPickupDate,
          pickupTime: nextPickupTime,
          returnDate: nextReturnDate,
          returnTime: nextReturnTime,
          totalCents: existing.totalCents,
          depositCents: nextDepositCents,
          paymentSummary,
          lateFeeRuleText: nextLateFeeRule,
        });
        const suffix =
          extraClauses.length > 0
            ? '\n\nCLAUSULAS ADICIONAIS SELECIONADAS\n' +
              extraClauses.map((cl) => `${cl.title}:\n${cl.body}`).join('\n\n')
            : '';
        nextRenderedBody = interpolateContractTemplate(tpl.body + suffix, vars);
      }
    }

    const nextVersion = existing.versionNumber + 1;
    const contentHashSha256 = computeContentHash({
      renderedBody: nextRenderedBody,
      items,
      totalCents: existing.totalCents,
      depositCents: nextDepositCents,
      pickupDate: nextPickupDate,
      returnDate: nextReturnDate,
    });

    const updated = await prisma.$transaction(async (tx) => {
      const claimed = await tx.contract.updateMany({
        where: {id, status: existing.status, versionNumber: existing.versionNumber},
        data: {
          templateId: data.templateId ?? existing.templateId,
          versionNumber: nextVersion,
          pickupDate: nextPickupDate,
          pickupTime: nextPickupTime,
          returnDate: nextReturnDate,
          returnTime: nextReturnTime,
          deliveryMode: data.deliveryMode ?? existing.deliveryMode,
          deliveryAddress:
            data.deliveryAddress !== undefined ? data.deliveryAddress : existing.deliveryAddress,
          depositCents: nextDepositCents,
          signalCents: nextSignalCents,
          paymentMethod: nextPaymentMethod,
          installmentCount: nextInstallmentCount,
          firstDueDate: data.firstDueDate !== undefined ? data.firstDueDate : existing.firstDueDate,
          paymentSummary,
          lateFeeRuleText: nextLateFeeRule,
          renderedBody: nextRenderedBody,
          contentHashSha256,
          // Se alterou texto enquanto aguardava assinatura, invalida token antigo para segurança
          ...(existing.status === 'AWAITING_SIGNATURE'
            ? {status: 'DRAFT', signTokenHash: null, signCodeHash: null, signTokenExpiresAt: null}
            : {}),
        },
      });
      if (claimed.count !== 1) {
        throw new AppError({
          code: ErrorCode.CONFLICT,
          statusCode: 409,
          message: 'O contrato foi modificado simultaneamente por outra operação. Recarregue e tente novamente.',
        });
      }
      const saved = await tx.contract.findUniqueOrThrow({where: {id}});

      await tx.contractVersion.create({
        data: {
          contractId: saved.id,
          versionNumber: nextVersion,
          changeType: 'DRAFT_EDIT',
          reason: data.reason || 'Atualização de rascunho/minuta',
          renderedBody: nextRenderedBody,
          itemsJson: existing.itemsJson,
          totalCents: existing.totalCents,
          depositCents: nextDepositCents,
          contentHashSha256,
          actorUserId: actor.userId,
          actorName: actor.name,
        },
      });

      await writeAuditLog(tx, {
        actorUserId: actor.userId,
        actorName: actor.name,
        actorRole: actor.roleName,
        action: 'CONTRACT_DRAFT_UPDATED',
        entityType: 'Contract',
        entityId: saved.id,
        summary: `Minuta do contrato ${saved.code} revisada (v${nextVersion}).`,
        ipAddress: request.ip,
        requestId: request.id,
      });

      return saved;
    });

    const todayIso = todayIsoDateSP();
    return reply.status(200).send({
      contract: serializeContractSummary(updated, todayIso, shiftIsoDateDays(todayIso, 7)),
    });
  });

  // 7. Enviar contrato para assinatura via Link + Código de Confirmação (WhatsApp/E-mail)
  app.post(
    '/api/v1/contracts/:id/send-for-signature',
    {preHandler: canEdit},
    async (request, reply) => {
      const {id} = request.params as {id: string};
      const parsed = sendForSignatureSchema.safeParse(request.body ?? {});
      if (!parsed.success) {
        throw new AppError({
          code: ErrorCode.VALIDATION_ERROR,
          message: parsed.error.issues[0]?.message ?? 'Parâmetros inválidos para envio.',
        });
      }

      const existing = await prisma.contract.findUnique({where: {id}});
      if (!existing) {
        throw new AppError({code: ErrorCode.NOT_FOUND, message: 'Contrato não encontrado.'});
      }
      if (!['DRAFT', 'AWAITING_SIGNATURE'].includes(existing.status)) {
        throw new AppError({
          code: ErrorCode.CONFLICT,
          statusCode: 409,
          message: 'Apenas contratos em rascunho ou aguardando assinatura podem gerar link de assinatura.',
        });
      }

      let validatedBaseWebUrl: string | null = null;
      if (parsed.data.baseWebUrl) {
        let parsedUrl: URL;
        try {
          parsedUrl = new URL(parsed.data.baseWebUrl);
        } catch {
          throw new AppError({
            code: ErrorCode.VALIDATION_ERROR,
            message: 'URL base inválida para geração do link de assinatura.',
          });
        }
        if (
          (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') ||
          !isAllowedCorsOrigin(parsedUrl.origin)
        ) {
          throw new AppError({
            code: ErrorCode.VALIDATION_ERROR,
            message: 'Origem não permitida para geração do link público de assinatura.',
          });
        }
        validatedBaseWebUrl = parsedUrl.origin;
      }

      const actor = request.authUser!;
      const company = await prisma.company.findUnique({where: {id: 'zinc-loja-unica'}});
      const rawToken = randomBytes(24).toString('base64url');
      const signTokenHash = sha256Hex(rawToken);
      const confirmationCode = generateContractConfirmationCode(8);
      const signCodeHash = sha256Hex(`${existing.id}:${confirmationCode}`);
      const expiresAt = new Date(Date.now() + parsed.data.expiresInDays * 86_400_000);

      const updated = await prisma.contract.update({
        where: {id},
        data: {
          status: 'AWAITING_SIGNATURE',
          sentAt: new Date(),
          sentChannel: parsed.data.channel,
          signTokenHash,
          signCodeHash,
          signTokenExpiresAt: expiresAt,
          signAttempts: 0,
        },
      });

      const signPath = `/#/assinar-contrato/${rawToken}`;
      const baseOrigin =
        validatedBaseWebUrl ||
        process.env.APP_URL?.replace(/\/+$/, '') ||
        `http://${request.headers.host || '127.0.0.1:3000'}`;
      const signUrl = `${baseOrigin}${signPath}`;
      const whatsappUrl = buildWhatsAppContractSignUrl({
        phone: existing.customerPhone,
        customerName: existing.customerName,
        companyName: company?.tradeName ?? 'ZiNC Decorações & Festas',
        contractCode: existing.code,
        signUrl,
        confirmationCode,
      });

      await writeAuditLog(prisma, {
        actorUserId: actor.userId,
        actorName: actor.name,
        actorRole: actor.roleName,
        action: 'CONTRACT_SENT_FOR_SIGNATURE',
        entityType: 'Contract',
        entityId: updated.id,
        summary: `Link e código de confirmação gerados para assinatura do contrato ${updated.code} via ${parsed.data.channel}.`,
        ipAddress: request.ip,
        requestId: request.id,
      });

      const todayIso = todayIsoDateSP();
      return reply.status(200).send({
        contract: serializeContractSummary(updated, todayIso, shiftIsoDateDays(todayIso, 7)),
        signToken: rawToken,
        signPath,
        signUrl,
        confirmationCode,
        whatsappUrl,
        expiresAt: expiresAt.toISOString(),
      });
    },
  );

  // 8. Assinatura presencial na tela (canvas balcão/tablet)
  app.post(
    '/api/v1/contracts/:id/sign-in-person',
    {preHandler: canEdit},
    async (request, reply) => {
      const {id} = request.params as {id: string};
      const parsed = signInPersonSchema.safeParse(request.body);
      if (!parsed.success) {
        throw new AppError({
          code: ErrorCode.VALIDATION_ERROR,
          message: parsed.error.issues[0]?.message ?? 'Dados de assinatura inválidos.',
        });
      }

      if (!isSafeSignatureImageDataUrl(parsed.data.signatureImageDataUrl)) {
        throw new AppError({
          code: ErrorCode.VALIDATION_ERROR,
          message: 'Formato da imagem de assinatura inválido. Envie apenas PNG ou JPEG válido.',
        });
      }

      const existing = await prisma.contract.findUnique({where: {id}});
      if (!existing) {
        throw new AppError({code: ErrorCode.NOT_FOUND, message: 'Contrato não encontrado.'});
      }
      if (!['DRAFT', 'AWAITING_SIGNATURE'].includes(existing.status)) {
        throw new AppError({
          code: ErrorCode.CONFLICT,
          statusCode: 409,
          message: 'Este contrato já foi assinado, concluído ou cancelado.',
        });
      }

      const actor = request.authUser!;
      const signedAt = new Date();
      const userAgent =
        typeof request.headers['user-agent'] === 'string'
          ? request.headers['user-agent'].slice(0, 240)
          : null;
      const signedDocumentHash = sha256Hex(
        `${existing.contentHashSha256 || existing.renderedBody}|SCREEN_PAD|${parsed.data.signerName}|${signedAt.toISOString()}|${sha256Hex(parsed.data.signatureImageDataUrl)}`,
      );

      const result = await runSerializedWriteTx(prisma, async (tx) => {
        const nextVersion = existing.versionNumber + 1;
        const claimed = await tx.contract.updateMany({
          where: {id, status: {in: ['DRAFT', 'AWAITING_SIGNATURE']}, signedAt: null},
          data: {
            versionNumber: nextVersion,
            signatureMethod: 'SCREEN_PAD',
            signedAt,
            signedIp: request.ip,
            signedUserAgent: userAgent,
            signerName: parsed.data.signerName,
            signerDocument: parsed.data.signerDocument ?? existing.customerDocument,
            signatureImageDataUrl: parsed.data.signatureImageDataUrl,
            signedDocumentHash,
            signCodeHash: null,
            signAttempts: 0,
          },
        });
        if (claimed.count !== 1) {
          throw new AppError({
            code: ErrorCode.CONFLICT,
            statusCode: 409,
            message: 'Este contrato já foi assinado ou alterado simultaneamente.',
          });
        }

        await tx.contractVersion.create({
          data: {
            contractId: existing.id,
            versionNumber: nextVersion,
            changeType: 'SIGNED',
            reason: `Assinado na tela por ${parsed.data.signerName}`,
            renderedBody: existing.renderedBody,
            itemsJson: existing.itemsJson,
            totalCents: existing.totalCents,
            depositCents: existing.depositCents,
            contentHashSha256: signedDocumentHash,
            actorUserId: actor.userId,
            actorName: actor.name,
          },
        });

        const activated = await activateContractTx(tx, existing.id, actor, {
          signalAccountId: parsed.data.signalAccountId,
          signalPaidNowCents: parsed.data.signalPaidNowCents,
        });

        await writeAuditLog(tx, {
          actorUserId: actor.userId,
          actorName: actor.name,
          actorRole: actor.roleName,
          action: 'CONTRACT_SIGNED_SCREEN_PAD',
          entityType: 'Contract',
          entityId: existing.id,
          summary: `Contrato ${existing.code} assinado na tela por ${parsed.data.signerName} (hash ${signedDocumentHash.slice(0, 12)}).`,
          ipAddress: request.ip,
          requestId: request.id,
        });

        const updated = await tx.contract.findUniqueOrThrow({where: {id}});
        return {updated, activated};
      });

      const todayIso = todayIsoDateSP();
      return reply.status(200).send({
        contract: serializeContractSummary(
          result.updated,
          todayIso,
          shiftIsoDateDays(todayIso, 7),
        ),
        activation: result.activated,
      });
    },
  );

  // 9. Upload de contrato físico assinado (PDF ou foto digitalizada)
  app.post(
    '/api/v1/contracts/:id/upload-physical',
    {preHandler: canEdit},
    async (request, reply) => {
      const {id} = request.params as {id: string};
      const parsed = uploadPhysicalSchema.safeParse(request.body);
      if (!parsed.success) {
        throw new AppError({
          code: ErrorCode.VALIDATION_ERROR,
          message: parsed.error.issues[0]?.message ?? 'Dados de arquivo físico inválidos.',
        });
      }

      const data = parsed.data;
      const extMap: Record<string, string> = {
        'application/pdf': '.pdf',
        'image/png': '.png',
        'image/jpeg': '.jpg',
        'image/jpg': '.jpg',
      };
      const ext = extMap[data.mimeType];
      if (!ext) {
        throw new AppError({
          code: ErrorCode.VALIDATION_ERROR,
          message: 'Tipo de arquivo não permitido. Envie apenas PDF, PNG ou JPEG.',
        });
      }

      const cleanBase64 = data.dataBase64.replace(/^data:[^;]+;base64,/, '').replace(/\s+/g, '');
      const buf = Buffer.from(cleanBase64, 'base64');
      if (buf.length < 16 || buf.length > 5 * 1024 * 1024) {
        throw new AppError({
          code: ErrorCode.VALIDATION_ERROR,
          message: 'O documento digitalizado deve ter entre 16 bytes e 5 MB.',
        });
      }
      if (!verifyPhysicalFileMagicBytes(data.mimeType, buf)) {
        throw new AppError({
          code: ErrorCode.VALIDATION_ERROR,
          message: 'A assinatura binária do arquivo não corresponde ao formato declarado.',
        });
      }

      const existing = await prisma.contract.findUnique({where: {id}});
      if (!existing) {
        throw new AppError({code: ErrorCode.NOT_FOUND, message: 'Contrato não encontrado.'});
      }
      if (!['DRAFT', 'AWAITING_SIGNATURE', 'ACTIVE'].includes(existing.status)) {
        throw new AppError({
          code: ErrorCode.CONFLICT,
          statusCode: 409,
          message: 'Contratos concluídos ou cancelados não aceitam novo upload físico.',
        });
      }

      const actor = request.authUser!;
      const signedAt = new Date();
      const safeName = path.basename(data.fileName).replace(/[^\w.\- ()À-ÿ]/g, '_').slice(0, 120) || 'contrato-assinado' + ext;
      const storageName = `${randomUUID()}${ext}`;
      const targetPath = path.resolve(paths.attachmentsDir, storageName);
      if (!targetPath.startsWith(path.resolve(paths.attachmentsDir) + path.sep)) {
        throw new AppError({code: ErrorCode.VALIDATION_ERROR, message: 'Caminho de arquivo inválido.'});
      }
      fs.mkdirSync(paths.attachmentsDir, {recursive: true});
      fs.writeFileSync(targetPath, buf);

      const fileHash = sha256Hex(buf);
      const signedDocumentHash = sha256Hex(
        `${existing.contentHashSha256 || existing.renderedBody}|PHYSICAL|${fileHash}|${signedAt.toISOString()}`,
      );

      let result;
      try {
        result = await runSerializedWriteTx(prisma, async (tx) => {
          const att = await tx.attachment.create({
            data: {
              entityType: 'CONTRACT',
              entityId: existing.id,
              category: 'DOCUMENT',
              fileName: safeName,
              mimeType: data.mimeType,
              sizeBytes: buf.length,
              storageName,
              notes: data.notes ?? `Via física assinada do contrato ${existing.code}`,
              uploadedByUserId: actor.userId,
              uploadedByName: actor.name,
            },
          });

          const nextVersion = existing.versionNumber + 1;
          const claimed = await tx.contract.updateMany({
            where: {id, status: {in: ['DRAFT', 'AWAITING_SIGNATURE', 'ACTIVE']}},
            data: {
              versionNumber: nextVersion,
              signatureMethod: 'PHYSICAL_UPLOAD',
              signedAt,
              signedIp: request.ip,
              signerName: data.signerName || existing.customerName,
              signerDocument: data.signerDocument ?? existing.customerDocument,
              physicalAttachmentId: att.id,
              physicalAttachmentName: safeName,
              signedDocumentHash,
              signCodeHash: null,
              signAttempts: 0,
            },
          });
          if (claimed.count !== 1) {
            throw new AppError({
              code: ErrorCode.CONFLICT,
              statusCode: 409,
              message: 'Status do contrato alterado simultaneamente; upload não aplicado.',
            });
          }

          await tx.contractVersion.create({
            data: {
              contractId: existing.id,
              versionNumber: nextVersion,
              changeType: 'SIGNED',
              reason: `Anexo físico assinado (${safeName})`,
              renderedBody: existing.renderedBody,
              itemsJson: existing.itemsJson,
              totalCents: existing.totalCents,
              depositCents: existing.depositCents,
              contentHashSha256: signedDocumentHash,
              actorUserId: actor.userId,
              actorName: actor.name,
            },
          });

          const activated = await activateContractTx(tx, existing.id, actor, {
            signalAccountId: data.signalAccountId,
            signalPaidNowCents: data.signalPaidNowCents,
          });

          await writeAuditLog(tx, {
            actorUserId: actor.userId,
            actorName: actor.name,
            actorRole: actor.roleName,
            action: 'CONTRACT_PHYSICAL_UPLOADED',
            entityType: 'Contract',
            entityId: existing.id,
            summary: `Contrato físico "${safeName}" anexado ao contrato ${existing.code}.`,
            ipAddress: request.ip,
            requestId: request.id,
          });

          const updated = await tx.contract.findUniqueOrThrow({where: {id}});
          return {updated, attachmentId: att.id, activated};
        });
      } catch (err) {
        if (fs.existsSync(targetPath)) {
          fs.unlinkSync(targetPath);
        }
        throw err;
      }

      const todayIso = todayIsoDateSP();
      return reply.status(200).send({
        contract: serializeContractSummary(
          result.updated,
          todayIso,
          shiftIsoDateDays(todayIso, 7),
        ),
        attachmentId: result.attachmentId,
        activation: result.activated,
      });
    },
  );

  // 10. Aditivo Contratual (recalcula total, caução, parcelas e reservas do acervo)
  app.post('/api/v1/contracts/:id/addenda', {preHandler: canEdit}, async (request, reply) => {
    const {id} = request.params as {id: string};
    const parsed = addendumSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new AppError({
        code: ErrorCode.VALIDATION_ERROR,
        message: parsed.error.issues[0]?.message ?? 'Dados de aditivo inválidos.',
      });
    }

    const data = parsed.data;
    const actor = request.authUser!;
    const existing = await prisma.contract.findUnique({
      where: {id},
      include: {addenda: true},
    });
    if (!existing) {
      throw new AppError({code: ErrorCode.NOT_FOUND, message: 'Contrato não encontrado.'});
    }
    if (!['ACTIVE', 'AWAITING_SIGNATURE'].includes(existing.status)) {
      throw new AppError({
        code: ErrorCode.CONFLICT,
        statusCode: 409,
        message: 'Apenas contratos ativos ou aguardando assinatura podem receber aditivos.',
      });
    }

    const prevItems = safeParseItems(existing.itemsJson);
    const nextPickupDate = data.newPickupDate !== undefined ? data.newPickupDate : existing.pickupDate;
    const nextPickupTime = data.newPickupTime ?? existing.pickupTime ?? '09:00';
    const nextReturnDate = data.newReturnDate !== undefined ? data.newReturnDate : existing.returnDate;
    const nextReturnTime = data.newReturnTime ?? existing.returnTime ?? '18:00';

    if (nextPickupDate && nextReturnDate && nextReturnDate < nextPickupDate) {
      throw new AppError({
        code: ErrorCode.VALIDATION_ERROR,
        message: 'A nova data de devolução não pode ser anterior à nova data de retirada.',
      });
    }

    const resolvedItemsBlock = data.items
      ? await resolveContractItems(prisma, nextPickupDate, nextReturnDate, data.items)
      : {
          items: prevItems,
          subtotalCents: existing.subtotalCents,
          suggestedDepositCents: existing.depositCents,
        };

    const nextItems = resolvedItemsBlock.items;
    const nextSubtotal = resolvedItemsBlock.subtotalCents;
    const nextDiscount = Math.min(nextSubtotal, data.discountCents ?? existing.discountCents);
    const nextServiceFee = data.serviceFeeCents ?? existing.serviceFeeCents;
    const nextTotalCents = Math.max(0, nextSubtotal - nextDiscount + nextServiceFee);
    const nextDepositCents = data.depositCents ?? resolvedItemsBlock.suggestedDepositCents;
    const nextInstallmentCount = data.installmentCount ?? existing.installmentCount;
    const nextFirstDueDate =
      data.firstDueDate !== undefined ? data.firstDueDate : existing.firstDueDate;
    const paymentSummary = buildPaymentSummaryText({
      paymentMethod: existing.paymentMethod,
      totalCents: nextTotalCents,
      signalCents: existing.signalCents,
      installmentCount: nextInstallmentCount,
    });

    const result = await runSerializedWriteTx(prisma, async (tx) => {
      // 1. Se houver RentalOrder vinculada ainda antes de devolução/encerramento, revalidar e atualizar reservas
      if (existing.rentalOrderId) {
        const order = await tx.rentalOrder.findUnique({
          where: {id: existing.rentalOrderId},
          include: {allocations: true},
        });
        if (order && !['CLOSED', 'CANCELLED', 'INSPECTED', 'RETURNED'].includes(order.status)) {
          const checkItems = nextItems
            .filter((it) => it.itemType !== 'CUSTOM')
            .map((it) => ({
              itemType: it.itemType as 'RENTAL_MODEL' | 'KIT' | 'PRODUCT' | 'SERVICE',
              rentalModelId: it.rentalModelId,
              kitId: it.kitId,
              productId: it.productId,
              serviceId: it.serviceId,
              quantity: it.quantity,
            }));

          if (existing.contractType === 'RENTAL' && nextPickupDate && nextReturnDate && checkItems.length > 0) {
            const avail = await checkAvailabilityAndResolveUnits(tx, {
              pickupDate: nextPickupDate,
              pickupTime: nextPickupTime,
              returnDate: nextReturnDate,
              returnTime: nextReturnTime,
              excludeRentalOrderId: order.id,
              items: checkItems,
            });
            if (!avail.allAvailable) {
              throw new AppError({
                code: ErrorCode.CONFLICT,
                statusCode: 409,
                message:
                  'Conflito de disponibilidade no acervo ao aplicar este aditivo de datas/itens.',
                details: avail,
              });
            }

            if (order.status === 'RESERVED' || order.status === 'SEPARATED') {
              await tx.rentalUnitAllocation.deleteMany({
                where: {rentalOrderId: order.id, status: 'RESERVED'},
              });
              await tx.rentalUnitAllocation.createMany({
                data: avail.resolvedAllocations.map((a) => ({
                  rentalOrderId: order.id,
                  rentalUnitId: a.rentalUnitId,
                  rentalModelId: a.rentalModelId,
                  unitAssetCode: a.unitAssetCode,
                  status: 'RESERVED',
                })),
              });
            }
          }

          if (data.items) {
            await tx.rentalOrderItem.deleteMany({where: {rentalOrderId: order.id}});
            await tx.rentalOrderItem.createMany({
              data: nextItems
                .filter((it) => it.itemType !== 'CUSTOM')
                .map((it, idx) => ({
                  rentalOrderId: order.id,
                  itemType: it.itemType,
                  rentalModelId: it.rentalModelId,
                  kitId: it.kitId,
                  productId: it.productId,
                  serviceId: it.serviceId,
                  code: it.code,
                  name: it.name,
                  quantity: it.quantity,
                  days: it.days,
                  unitPriceCents: it.unitPriceCents,
                  discountCents: it.discountCents,
                  totalCents: it.totalCents,
                  replacementValueCents: it.replacementValueCents,
                  lateFeeDailyCents: it.lateFeeDailyCents,
                  sortOrder: idx,
                })),
            });
          }

          await tx.rentalOrder.update({
            where: {id: order.id},
            data: {
              pickupDate: nextPickupDate ?? order.pickupDate,
              pickupTime: nextPickupTime,
              returnDate: nextReturnDate ?? order.returnDate,
              returnTime: nextReturnTime,
              subtotalCents: nextSubtotal,
              discountCents: nextDiscount,
              serviceFeeCents: nextServiceFee,
              totalCents: nextTotalCents,
              depositRequiredCents: nextDepositCents,
              installmentCount: nextInstallmentCount,
            },
          });

          await tx.rentalOrderEvent.create({
            data: {
              rentalOrderId: order.id,
              fromStatus: order.status,
              toStatus: order.status,
              actionLabel: `Aditivo aplicado ao contrato ${existing.code}`,
              notes: `${data.title} — ${data.reason}`,
              actorUserId: actor.userId,
              actorName: actor.name,
            },
          });
        }
      }

      // 2. Recalcular parcelas em aberto no Financeiro
      let financeAdjusted = false;
      if (existing.financeEntryId) {
        const entry = await tx.financeEntry.findUnique({
          where: {id: existing.financeEntryId},
          include: {installments: {orderBy: {installmentNumber: 'asc'}}},
        });
        if (entry && !entry.cancelledAt) {
          const paidInsts = entry.installments.filter((i) => i.paidCents > 0);
          const openInsts = entry.installments.filter((i) => i.paidCents === 0 && i.status === 'OPEN');
          const paidTotal = paidInsts.reduce((sum, i) => sum + i.paidCents, 0);
          const remainingCents = Math.max(0, nextTotalCents - paidTotal);

          if (openInsts.length > 0) {
            await tx.financeInstallment.deleteMany({
              where: {id: {in: openInsts.map((o) => o.id)}},
            });
          }

          if (remainingCents > 0) {
            const countNew = Math.max(1, nextInstallmentCount - paidInsts.length);
            const schedule = generateInstallmentSchedule({
              totalCents: remainingCents,
              count: countNew,
              firstDueDate: nextFirstDueDate || nextPickupDate || todayIsoDateSP(),
              recurrence: 'MONTHLY',
            });
            const totalInsts = paidInsts.length + schedule.length;

            for (const p of paidInsts) {
              await tx.financeInstallment.update({
                where: {id: p.id},
                data: {totalInstallments: totalInsts},
              });
            }

            await tx.financeInstallment.createMany({
              data: schedule.map((s, idx) => ({
                entryId: entry.id,
                installmentNumber: paidInsts.length + idx + 1,
                totalInstallments: totalInsts,
                dueDate: s.dueDate,
                amountCents: s.amountCents,
                paidCents: 0,
                status: 'OPEN',
              })),
            });

            await tx.financeEntry.update({
              where: {id: entry.id},
              data: {
                totalCents: nextTotalCents,
                installmentCount: totalInsts,
              },
            });
          } else {
            await tx.financeEntry.update({
              where: {id: entry.id},
              data: {
                totalCents: nextTotalCents,
                installmentCount: paidInsts.length || 1,
              },
            });
          }
          financeAdjusted = true;
        }
      }

      const addendumCode = await allocateNextSequenceCode(tx, 'ADITIVO', 'ADT-', 6);
      const addendumNumber = existing.addenda.length + 1;
      const nextVersion = existing.versionNumber + 1;

      const addendumBlock = [
        '',
        `--------------------------------------------------`,
        `ADITIVO CONTRATUAL Nº ${addendumNumber} (${addendumCode}) — ${data.title}`,
        `Data do registro: ${todayIsoDateSP()} | Responsavel: ${actor.name}`,
        `Motivo: ${data.reason}`,
        `Novo periodo: ${nextPickupDate || '-'} (${nextPickupTime}) ate ${nextReturnDate || '-'} (${nextReturnTime})`,
        `Novo valor total: ${formatBRL(nextTotalCents)} | Nova caucao: ${formatBRL(nextDepositCents)}`,
        data.items ? `Itens atualizados:\n${formatContractItemsBlock(nextItems)}` : null,
        data.extraClauseText ? `Condicao adicional:\n${data.extraClauseText}` : null,
      ]
        .filter((x) => x !== null)
        .join('\n');

      const nextRenderedBody = `${existing.renderedBody}\n${addendumBlock}`;
      const contentHashSha256 = computeContentHash({
        renderedBody: nextRenderedBody,
        items: nextItems,
        totalCents: nextTotalCents,
        depositCents: nextDepositCents,
        pickupDate: nextPickupDate,
        returnDate: nextReturnDate,
      });

      const addendum = await tx.contractAddendum.create({
        data: {
          contractId: existing.id,
          code: addendumCode,
          addendumNumber,
          title: data.title,
          reason: data.reason,
          previousTotalCents: existing.totalCents,
          newTotalCents: nextTotalCents,
          previousDepositCents: existing.depositCents,
          newDepositCents: nextDepositCents,
          previousPickupDate: existing.pickupDate,
          newPickupDate: nextPickupDate,
          previousReturnDate: existing.returnDate,
          newReturnDate: nextReturnDate,
          deltaItemsJson: JSON.stringify(nextItems),
          financeAdjusted,
          actorUserId: actor.userId,
          actorName: actor.name,
        },
      });

      const claimedContract = await tx.contract.updateMany({
        where: {
          id: existing.id,
          versionNumber: existing.versionNumber,
          status: {in: ['ACTIVE', 'AWAITING_SIGNATURE']},
        },
        data: {
          versionNumber: nextVersion,
          pickupDate: nextPickupDate,
          pickupTime: nextPickupTime,
          returnDate: nextReturnDate,
          returnTime: nextReturnTime,
          itemsJson: JSON.stringify(nextItems),
          checklistJson: JSON.stringify(
            buildChecklistFromItems(nextItems, existing.deliveryMode),
          ),
          subtotalCents: nextSubtotal,
          discountCents: nextDiscount,
          serviceFeeCents: nextServiceFee,
          totalCents: nextTotalCents,
          depositCents: nextDepositCents,
          installmentCount: nextInstallmentCount,
          firstDueDate: nextFirstDueDate,
          paymentSummary,
          renderedBody: nextRenderedBody,
          contentHashSha256,
        },
      });
      if (claimedContract.count !== 1) {
        throw new AppError({
          code: ErrorCode.CONFLICT,
          statusCode: 409,
          message: 'O contrato foi alterado simultaneamente por outra operação.',
        });
      }
      const updatedContract = await tx.contract.findUniqueOrThrow({
        where: {id: existing.id},
        include: {
          _count: {select: {addenda: true, versions: true}},
        },
      });

      await tx.contractVersion.create({
        data: {
          contractId: existing.id,
          versionNumber: nextVersion,
          changeType: 'ADDENDUM',
          reason: `${addendumCode}: ${data.title}`,
          renderedBody: nextRenderedBody,
          itemsJson: JSON.stringify(nextItems),
          totalCents: nextTotalCents,
          depositCents: nextDepositCents,
          contentHashSha256,
          actorUserId: actor.userId,
          actorName: actor.name,
        },
      });

      await writeAuditLog(tx, {
        actorUserId: actor.userId,
        actorName: actor.name,
        actorRole: actor.roleName,
        action: 'CONTRACT_ADDENDUM_CREATED',
        entityType: 'Contract',
        entityId: existing.id,
        summary: `Aditivo ${addendumCode} criado no contrato ${existing.code}: ${formatBRL(existing.totalCents)} -> ${formatBRL(nextTotalCents)}.`,
        ipAddress: request.ip,
        requestId: request.id,
      });

      return {addendum, updatedContract};
    });

    const todayIso = todayIsoDateSP();
    return reply.status(201).send({
      addendum: {
        ...result.addendum,
        createdAt: result.addendum.createdAt.toISOString(),
      },
      contract: serializeContractSummary(
        result.updatedContract,
        todayIso,
        shiftIsoDateDays(todayIso, 7),
      ),
    });
  });

  // 11. Concluir contrato (após devolução / entrega finalizada)
  app.post('/api/v1/contracts/:id/complete', {preHandler: canEdit}, async (request, reply) => {
    const {id} = request.params as {id: string};
    const existing = await prisma.contract.findUnique({where: {id}});
    if (!existing) {
      throw new AppError({code: ErrorCode.NOT_FOUND, message: 'Contrato não encontrado.'});
    }
    if (existing.status !== 'ACTIVE') {
      throw new AppError({
        code: ErrorCode.CONFLICT,
        statusCode: 409,
        message: 'Apenas contratos ativos podem ser marcados como concluídos.',
      });
    }

    const actor = request.authUser!;
    const updated = await prisma.$transaction(async (tx) => {
      const claimed = await tx.contract.updateMany({
        where: {id, status: 'ACTIVE'},
        data: {
          status: 'COMPLETED',
          completedAt: new Date(),
        },
      });
      if (claimed.count !== 1) {
        throw new AppError({
          code: ErrorCode.CONFLICT,
          statusCode: 409,
          message: 'Este contrato já foi concluído ou alterado simultaneamente.',
        });
      }
      const saved = await tx.contract.findUniqueOrThrow({where: {id}});
      await writeAuditLog(tx, {
        actorUserId: actor.userId,
        actorName: actor.name,
        actorRole: actor.roleName,
        action: 'CONTRACT_COMPLETED',
        entityType: 'Contract',
        entityId: saved.id,
        summary: `Contrato ${saved.code} concluído.`,
        ipAddress: request.ip,
        requestId: request.id,
      });
      return saved;
    });

    const todayIso = todayIsoDateSP();
    return reply.status(200).send({
      contract: serializeContractSummary(updated, todayIso, shiftIsoDateDays(todayIso, 7)),
    });
  });

  // 12. Cancelamento / Distrato do Contrato (com liberação de reservas e parcelas em aberto)
  app.post('/api/v1/contracts/:id/cancel', {preHandler: canEdit}, async (request, reply) => {
    const {id} = request.params as {id: string};
    const parsed = cancelContractSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new AppError({
        code: ErrorCode.VALIDATION_ERROR,
        message: parsed.error.issues[0]?.message ?? 'Dados de cancelamento/distrato inválidos.',
      });
    }

    const data = parsed.data;
    const actor = request.authUser!;

    const existing = await prisma.contract.findUnique({where: {id}});
    if (!existing) {
      throw new AppError({code: ErrorCode.NOT_FOUND, message: 'Contrato não encontrado.'});
    }
    if (existing.status === 'CANCELLED' || existing.status === 'COMPLETED') {
      throw new AppError({
        code: ErrorCode.CONFLICT,
        statusCode: 409,
        message: 'Contrato já concluído ou cancelado não pode ser cancelado novamente.',
      });
    }

    const updated = await prisma.$transaction(async (tx) => {
      // Liberar locação se ainda não saiu para o evento
      if (data.releaseRentalOrder && existing.rentalOrderId) {
        const order = await tx.rentalOrder.findUnique({
          where: {id: existing.rentalOrderId},
          include: {items: true},
        });
        if (order && !['CANCELLED', 'CLOSED'].includes(order.status)) {
          if (['PICKED_UP', 'IN_RENTAL'].includes(order.status)) {
            throw new AppError({
              code: ErrorCode.CONFLICT,
              statusCode: 409,
              message:
                'As peças desta locação já foram retiradas pelo cliente. Faça a conferência de devolução antes de encerrar/cancelar o contrato.',
            });
          }
          if (['RESERVED', 'SEPARATED'].includes(order.status)) {
            const claimedOrder = await tx.rentalOrder.updateMany({
              where: {id: order.id, status: {in: ['RESERVED', 'SEPARATED']}},
              data: {
                status: 'CANCELLED',
                cancelledAt: new Date(),
                cancellationReason: `Distrato do contrato ${existing.code}: ${data.reason}`,
              },
            });
            if (claimedOrder.count !== 1) {
              throw new AppError({
                code: ErrorCode.CONFLICT,
                statusCode: 409,
                message: 'A locação vinculada mudou de status simultaneamente.',
              });
            }
            await tx.rentalUnitAllocation.updateMany({
              where: {rentalOrderId: order.id},
              data: {status: 'RELEASED'},
            });
            for (const it of order.items) {
              if (it.itemType === 'PRODUCT' && it.productId) {
                const prod = await tx.product.findUnique({
                  where: {id: it.productId},
                  select: {id: true, costCents: true},
                });
                if (prod) {
                  const updatedProd = await tx.product.update({
                    where: {id: prod.id},
                    data: {currentStockQty: {increment: it.quantity}, lastMovedAt: new Date()},
                    select: {currentStockQty: true},
                  });
                  await tx.stockMovement.create({
                    data: {
                      itemScope: 'PRODUCT',
                      productId: prod.id,
                      movementType: 'RETURN_IN',
                      quantityDelta: it.quantity,
                      balanceAfter: updatedProd.currentStockQty,
                      unitCostCents: prod.costCents,
                      reason: `Distrato do contrato ${existing.code}`,
                      documentRef: existing.code,
                      originType: 'RENTAL_ORDER',
                      originId: order.id,
                      actorUserId: actor.userId,
                      actorName: actor.name,
                    },
                  });
                }
              }
            }
            await tx.rentalOrderEvent.create({
              data: {
                rentalOrderId: order.id,
                fromStatus: order.status,
                toStatus: 'CANCELLED',
                actionLabel: `Cancelado por distrato do contrato ${existing.code}`,
                notes: data.reason,
                actorUserId: actor.userId,
                actorName: actor.name,
              },
            });
          }
        }
      }

      // Cancelar parcelas abertas (não quitadas) no financeiro
      if (data.cancelOpenInstallments && existing.financeEntryId) {
        const entry = await tx.financeEntry.findUnique({
          where: {id: existing.financeEntryId},
          include: {installments: true},
        });
        if (entry && !entry.cancelledAt) {
          const openIds = entry.installments
            .filter((i) => i.paidCents === 0 && i.status === 'OPEN')
            .map((i) => i.id);
          if (openIds.length > 0) {
            await tx.financeInstallment.updateMany({
              where: {id: {in: openIds}},
              data: {status: 'CANCELLED'},
            });
          }
          const anyPaid = entry.installments.some((i) => i.paidCents > 0);
          if (!anyPaid) {
            await tx.financeEntry.update({
              where: {id: entry.id},
              data: {cancelledAt: new Date()},
            });
          }
        }
      }

      // Lançar multa/taxa de distrato se informada
      if (data.cancellationFeeCents > 0) {
        await createRentalFinanceEntryTx(tx, {
          kind: 'RECEIVABLE',
          origin: 'MANUAL',
          originRefId: existing.id,
          description: `Multa rescisória / distrato ${existing.code} · ${existing.customerName}`,
          customerId: existing.customerId,
          totalCents: data.cancellationFeeCents,
          installmentCount: 1,
          firstDueDate: todayIsoDateSP(),
          notes: data.reason,
          actorUserId: actor.userId,
          actorName: actor.name,
        });
      }

      const nextVersion = existing.versionNumber + 1;
      const distratoSummary = [
        '',
        `--------------------------------------------------`,
        `TERMO DE DISTRATO E CANCELAMENTO — ${todayIsoDateSP()}`,
        `Motivo: ${data.reason}`,
        data.cancellationFeeCents > 0
          ? `Multa rescisoria apurada: ${formatBRL(data.cancellationFeeCents)}`
          : 'Sem cobranca de multa rescisoria adicional.',
        data.distratoNotes ? `Observacoes: ${data.distratoNotes}` : null,
      ]
        .filter(Boolean)
        .join('\n');

      const nextRenderedBody = `${existing.renderedBody}\n${distratoSummary}`;
      const contentHashSha256 = sha256Hex(`${nextRenderedBody}|CANCELLED`);

      const claimedCancel = await tx.contract.updateMany({
        where: {id, status: {notIn: ['CANCELLED', 'COMPLETED']}},
        data: {
          status: 'CANCELLED',
          versionNumber: nextVersion,
          cancelledAt: new Date(),
          cancellationReason: data.reason,
          cancellationFeeCents: data.cancellationFeeCents,
          distratoNotes: data.distratoNotes ?? null,
          renderedBody: nextRenderedBody,
          contentHashSha256,
          signCodeHash: null,
          signAttempts: 0,
        },
      });
      if (claimedCancel.count !== 1) {
        throw new AppError({
          code: ErrorCode.CONFLICT,
          statusCode: 409,
          message: 'Contrato já concluído, cancelado ou modificado simultaneamente.',
        });
      }
      const saved = await tx.contract.findUniqueOrThrow({where: {id}});

      await tx.contractVersion.create({
        data: {
          contractId: existing.id,
          versionNumber: nextVersion,
          changeType: 'CANCELLED',
          reason: `Distrato: ${data.reason}`,
          renderedBody: nextRenderedBody,
          itemsJson: existing.itemsJson,
          totalCents: existing.totalCents,
          depositCents: existing.depositCents,
          contentHashSha256,
          actorUserId: actor.userId,
          actorName: actor.name,
        },
      });

      await writeAuditLog(tx, {
        actorUserId: actor.userId,
        actorName: actor.name,
        actorRole: actor.roleName,
        action: 'CONTRACT_CANCELLED',
        entityType: 'Contract',
        entityId: saved.id,
        summary: `Contrato ${saved.code} cancelado (distrato): ${data.reason}.`,
        ipAddress: request.ip,
        requestId: request.id,
      });

      return saved;
    });

    const todayIso = todayIsoDateSP();
    return reply.status(200).send({
      contract: serializeContractSummary(updated, todayIso, shiftIsoDateDays(todayIso, 7)),
    });
  });

  // Helper interno para gerar PDF do contrato
  async function buildPdfForContractId(contractId: string): Promise<{code: string; pdfBytes: Uint8Array}> {
    const [contract, company] = await Promise.all([
      prisma.contract.findUnique({
        where: {id: contractId},
        include: {
          financeEntry: {include: {installments: {orderBy: {installmentNumber: 'asc'}}}},
        },
      }),
      prisma.company.findUnique({where: {id: 'zinc-loja-unica'}}),
    ]);

    if (!contract) {
      throw new AppError({code: ErrorCode.NOT_FOUND, message: 'Contrato não encontrado.'});
    }

    const items = safeParseItems(contract.itemsJson);
    const modelIds = items.map((i) => i.rentalModelId).filter((x): x is string => Boolean(x));
    const kitIds = items.map((i) => i.kitId).filter((x): x is string => Boolean(x));
    const productIds = items.map((i) => i.productId).filter((x): x is string => Boolean(x));

    const [models, kits, products] = await Promise.all([
      modelIds.length > 0
        ? prisma.rentalModel.findMany({
            where: {id: {in: modelIds}},
            include: {photos: {orderBy: {sortOrder: 'asc'}, take: 1}},
          })
        : Promise.resolve([]),
      kitIds.length > 0
        ? prisma.kit.findMany({
            where: {id: {in: kitIds}},
            include: {photos: {orderBy: {sortOrder: 'asc'}, take: 1}},
          })
        : Promise.resolve([]),
      productIds.length > 0
        ? prisma.product.findMany({
            where: {id: {in: productIds}},
            include: {photos: {orderBy: {sortOrder: 'asc'}, take: 1}},
          })
        : Promise.resolve([]),
    ]);

    const modelPhotoMap = new Map(models.map((m) => [m.id, m.photos[0]?.dataUrl ?? null]));
    const kitPhotoMap = new Map(kits.map((k) => [k.id, k.photos[0]?.dataUrl ?? null]));
    const productPhotoMap = new Map(products.map((p) => [p.id, p.photos[0]?.dataUrl ?? null]));

    const typeLabels: Record<string, string> = {
      RENTAL_MODEL: 'Locacao',
      KIT: 'Kit',
      PRODUCT: 'Venda',
      SERVICE: 'Servico',
      CUSTOM: 'Personalizado',
    };

    const instStatusLabels: Record<string, string> = {
      OPEN: 'Em aberto',
      PARTIAL: 'Parcial',
      PAID: 'Pago',
      OVERDUE: 'Em atraso',
      CANCELLED: 'Cancelada',
    };

    const pdfItems = items.map((it) => ({
      code: it.code,
      name: it.name,
      typeLabel: typeLabels[it.itemType] ?? it.itemType,
      quantity: it.quantity,
      days: it.days,
      unitPriceCents: it.unitPriceCents,
      totalCents: it.totalCents,
      replacementValueCents: it.replacementValueCents,
      photoDataUrl:
        it.photoDataUrl ||
        (it.rentalModelId ? modelPhotoMap.get(it.rentalModelId) : null) ||
        (it.kitId ? kitPhotoMap.get(it.kitId) : null) ||
        (it.productId ? productPhotoMap.get(it.productId) : null) ||
        null,
    }));

    const installments = (contract.financeEntry?.installments ?? []).map((inst) => ({
      installmentNumber: inst.installmentNumber,
      totalInstallments: inst.totalInstallments,
      dueDate: inst.dueDate,
      amountCents: inst.amountCents,
      statusLabel: instStatusLabels[inst.status] ?? inst.status,
    }));

    const checklistLines = safeParseStringArray(contract.checklistJson);

    const pdfBytes = generateContractPdfBytes({
      companyName: company?.tradeName ?? 'ZiNC Decoracoes & Festas',
      companyLegalName: company?.legalName,
      companyCnpj: company?.cnpj,
      companyPhone: company?.whatsapp || company?.phone,
      companyAddress: formatCompanyAddress(company),
      companyResponsibleName: company?.legalRepName,
      companyResponsibleCpf: company?.legalRepCpf,
      companyLogoDataUrl: company?.logoDataUrl,
      contractCode: contract.code,
      versionNumber: contract.versionNumber,
      contractTypeLabel:
        CONTRACT_TYPE_LABELS[(contract.contractType as ContractType) ?? 'RENTAL'] ??
        contract.contractType,
      statusLabel:
        CONTRACT_STATUS_META[(contract.status as ContractStatus) ?? 'DRAFT']?.label ??
        contract.status,
      issuedAtDate: todayIsoDateSP(contract.createdAt),
      customerName: contract.customerName,
      customerDocument: contract.customerDocument,
      customerPhone: contract.customerPhone,
      customerEmail: contract.customerEmail,
      customerAddress: contract.customerAddress,
      pickupDate: contract.pickupDate,
      pickupTime: contract.pickupTime,
      returnDate: contract.returnDate,
      returnTime: contract.returnTime,
      deliveryModeLabel:
        RENTAL_DELIVERY_MODE_LABELS[(contract.deliveryMode as RentalDeliveryMode) ?? 'PICKUP_STORE'] ??
        contract.deliveryMode,
      totalCents: contract.totalCents,
      depositCents: contract.depositCents,
      signalCents: contract.signalCents,
      paymentSummary: contract.paymentSummary || contract.paymentMethod,
      renderedBody: contract.renderedBody,
      items: pdfItems,
      installments,
      checklistLines,
      signatureInfo: contract.signedAt
        ? {
            signed: true,
            methodLabel: contract.signatureMethod
              ? CONTRACT_SIGNATURE_METHOD_LABELS[
                  contract.signatureMethod as ContractSignatureMethod
                ] ?? contract.signatureMethod
              : 'Assinatura verificada',
            signedAtSP: formatDateTimeSP(contract.signedAt),
            signerName: contract.signerName,
            signerDocument: contract.signerDocument,
            signedIp: contract.signedIp,
            documentHash: contract.signedDocumentHash,
            signatureImageDataUrl: contract.signatureImageDataUrl,
            physicalAttachmentName: contract.physicalAttachmentName,
          }
        : {signed: false},
      decodePng: decodePngForPdf,
    });

    return {code: contract.code, pdfBytes};
  }

  // 13. PDF Offline Autenticado
  app.get('/api/v1/contracts/:id/pdf', {preHandler: canView}, async (request, reply) => {
    const {id} = request.params as {id: string};
    const {code, pdfBytes} = await buildPdfForContractId(id);
    const safeFileName = `contrato-${code.replace(/[^a-zA-Z0-9_-]/g, '')}.pdf`;
    return reply
      .header('Content-Type', 'application/pdf')
      .header('Content-Disposition', `attachment; filename="${safeFileName}"`)
      .send(Buffer.from(pdfBytes));
  });

  // 14. Rotas Públicas de Assinatura Remota via Link + Código de Confirmação
  app.get('/api/v1/public/contracts/:token', async (request, reply) => {
    const {token} = request.params as {token: string};
    const tokenHash = sha256Hex(token);
    checkPublicSignRateLimit(request.ip, tokenHash, 'get');

    const [contract, company] = await Promise.all([
      prisma.contract.findUnique({
        where: {signTokenHash: tokenHash},
        include: {
          financeEntry: {include: {installments: {orderBy: {installmentNumber: 'asc'}}}},
        },
      }),
      prisma.company.findUnique({where: {id: 'zinc-loja-unica'}}),
    ]);

    if (!contract) {
      throw new AppError({
        code: ErrorCode.NOT_FOUND,
        statusCode: 404,
        message: 'Link de assinatura de contrato inválido ou não localizado.',
      });
    }
    if (contract.status === 'CANCELLED') {
      throw new AppError({
        code: ErrorCode.CONFLICT,
        statusCode: 410,
        message: 'Este contrato foi cancelado e não está mais disponível para assinatura.',
      });
    }
    if (
      contract.status === 'AWAITING_SIGNATURE' &&
      contract.signTokenExpiresAt &&
      contract.signTokenExpiresAt.getTime() < Date.now()
    ) {
      throw new AppError({
        code: ErrorCode.CONFLICT,
        statusCode: 410,
        message: 'O prazo deste link de assinatura expirou. Solicite um novo link à loja.',
      });
    }

    return reply.status(200).send({
      company: {
        tradeName: company?.tradeName ?? 'ZiNC Decorações & Festas',
        legalName: company?.legalName ?? null,
        cnpj: company?.cnpj ?? null,
        phone: company?.whatsapp || company?.phone || null,
        address: formatCompanyAddress(company),
        logoDataUrl: company?.logoDataUrl ?? null,
      },
      contract: {
        code: contract.code,
        contractType: contract.contractType,
        contractTypeLabel:
          CONTRACT_TYPE_LABELS[(contract.contractType as ContractType) ?? 'RENTAL'] ??
          contract.contractType,
        status: contract.status,
        versionNumber: contract.versionNumber,
        customerName: contract.customerName,
        customerDocument: contract.customerDocument,
        pickupDate: contract.pickupDate,
        pickupTime: contract.pickupTime,
        returnDate: contract.returnDate,
        returnTime: contract.returnTime,
        deliveryMode: contract.deliveryMode,
        totalCents: contract.totalCents,
        depositCents: contract.depositCents,
        signalCents: contract.signalCents,
        paymentSummary: contract.paymentSummary,
        renderedBody: contract.renderedBody,
        items: safeParseItems(contract.itemsJson).map((it) => ({
          code: it.code,
          name: it.name,
          quantity: it.quantity,
          days: it.days,
          totalCents: it.totalCents,
        })),
        installments: (contract.financeEntry?.installments ?? []).map((i) => ({
          installmentNumber: i.installmentNumber,
          totalInstallments: i.totalInstallments,
          dueDate: i.dueDate,
          amountCents: i.amountCents,
          status: i.status,
        })),
        alreadySigned: Boolean(contract.signedAt),
        signedAt: contract.signedAt?.toISOString() ?? null,
        signerName: contract.signerName,
        signedDocumentHash: contract.signedDocumentHash,
        expiresAt: contract.signTokenExpiresAt?.toISOString() ?? null,
      },
      legalReviewNotice: CONTRACT_LEGAL_REVIEW_NOTICE,
    });
  });

  app.post('/api/v1/public/contracts/:token/sign', async (request, reply) => {
    const {token} = request.params as {token: string};
    const tokenHash = sha256Hex(token);
    checkPublicSignRateLimit(request.ip, tokenHash, 'post');

    const parsed = publicSignSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new AppError({
        code: ErrorCode.VALIDATION_ERROR,
        message: parsed.error.issues[0]?.message ?? 'Dados inválidos para assinar o contrato.',
      });
    }

    if (
      parsed.data.signatureImageDataUrl &&
      !isSafeSignatureImageDataUrl(parsed.data.signatureImageDataUrl)
    ) {
      throw new AppError({
        code: ErrorCode.VALIDATION_ERROR,
        message: 'Imagem de assinatura inválida. Use apenas desenho na tela (PNG/JPEG).',
      });
    }

    const contract = await prisma.contract.findUnique({
      where: {signTokenHash: tokenHash},
    });
    if (!contract) {
      throw new AppError({
        code: ErrorCode.NOT_FOUND,
        statusCode: 404,
        message: 'Link de assinatura inválido.',
      });
    }
    if (contract.status !== 'AWAITING_SIGNATURE' || contract.signedAt) {
      throw new AppError({
        code: ErrorCode.CONFLICT,
        statusCode: 409,
        message: 'Este contrato já foi assinado ou não está aguardando assinatura.',
      });
    }
    if (contract.signTokenExpiresAt && contract.signTokenExpiresAt.getTime() < Date.now()) {
      throw new AppError({
        code: ErrorCode.CONFLICT,
        statusCode: 410,
        message: 'Este link de assinatura expirou. Solicite um novo envio à loja.',
      });
    }
    if (!contract.signCodeHash || contract.signAttempts >= 5) {
      throw new AppError({
        code: ErrorCode.CONFLICT,
        statusCode: 409,
        message:
          'Código de confirmação invalidado ou indisponível após múltiplas tentativas incorretas. Solicite um novo link e código à loja.',
      });
    }

    const normalizedCode = parsed.data.confirmationCode.trim().toUpperCase();
    const candidateHash = sha256Hex(`${contract.id}:${normalizedCode}`);
    const aBuf = Buffer.from(candidateHash, 'hex');
    const bBuf = Buffer.from(contract.signCodeHash, 'hex');
    if (aBuf.length !== bBuf.length || !timingSafeEqual(aBuf, bBuf)) {
      const bumped = await prisma.contract.update({
        where: {id: contract.id},
        data: {signAttempts: {increment: 1}},
        select: {signAttempts: true},
      });
      if (bumped.signAttempts >= 5) {
        await prisma.contract.updateMany({
          where: {id: contract.id, signAttempts: {gte: 5}},
          data: {signCodeHash: null},
        });
        throw new AppError({
          code: ErrorCode.CONFLICT,
          statusCode: 409,
          message:
            'Código de confirmação invalidado após 5 tentativas incorretas. Solicite um novo link e código à loja.',
        });
      }
      throw new AppError({
        code: ErrorCode.FORBIDDEN,
        statusCode: 403,
        message: `Código de confirmação incorreto (${bumped.signAttempts}/5). Verifique o código enviado pela loja.`,
      });
    }

    const signedAt = new Date();
    const userAgent =
      typeof request.headers['user-agent'] === 'string'
        ? request.headers['user-agent'].slice(0, 240)
        : null;
    const signedDocumentHash = sha256Hex(
      `${contract.contentHashSha256 || contract.renderedBody}|LINK_TOKEN|${parsed.data.signerName}|${signedAt.toISOString()}|${request.ip}`,
    );

    const updated = await runSerializedWriteTx(prisma, async (tx) => {
      const nextVersion = contract.versionNumber + 1;
      const claimed = await tx.contract.updateMany({
        where: {
          id: contract.id,
          status: 'AWAITING_SIGNATURE',
          signedAt: null,
        },
        data: {
          versionNumber: nextVersion,
          signatureMethod: 'LINK_TOKEN',
          signedAt,
          signedIp: request.ip,
          signedUserAgent: userAgent,
          signerName: parsed.data.signerName,
          signerDocument: parsed.data.signerDocument ?? contract.customerDocument,
          signatureImageDataUrl: parsed.data.signatureImageDataUrl ?? null,
          signedDocumentHash,
          signCodeHash: null,
          signAttempts: 0,
        },
      });

      if (claimed.count !== 1) {
        throw new AppError({
          code: ErrorCode.CONFLICT,
          statusCode: 409,
          message: 'Este contrato já foi assinado ou alterado simultaneamente.',
        });
      }

      await tx.contractVersion.create({
        data: {
          contractId: contract.id,
          versionNumber: nextVersion,
          changeType: 'SIGNED',
          reason: `Assinado via link com código por ${parsed.data.signerName}`,
          renderedBody: contract.renderedBody,
          itemsJson: contract.itemsJson,
          totalCents: contract.totalCents,
          depositCents: contract.depositCents,
          contentHashSha256: signedDocumentHash,
          actorUserId: contract.createdByUserId,
          actorName: parsed.data.signerName,
        },
      });

      await activateContractTx(tx, contract.id, {
        userId: contract.createdByUserId ?? 'assinatura-cliente',
        name: parsed.data.signerName,
      });

      await writeAuditLog(tx, {
        actorUserId: contract.createdByUserId ?? undefined,
        actorName: parsed.data.signerName,
        actorRole: 'Cliente (Link de Assinatura)',
        action: 'CONTRACT_SIGNED_VIA_LINK',
        entityType: 'Contract',
        entityId: contract.id,
        summary: `Contrato ${contract.code} assinado pelo cliente "${parsed.data.signerName}" via link + código (IP ${request.ip}).`,
        ipAddress: request.ip,
        requestId: request.id,
      });

      return tx.contract.findUniqueOrThrow({where: {id: contract.id}});
    });

    return reply.status(200).send({
      ok: true,
      contract: {
        code: updated.code,
        status: updated.status,
        signedAt: updated.signedAt?.toISOString() ?? null,
        signerName: updated.signerName,
        signedIp: updated.signedIp,
        signedDocumentHash: updated.signedDocumentHash,
      },
    });
  });

  app.get('/api/v1/public/contracts/:token/pdf', async (request, reply) => {
    const {token} = request.params as {token: string};
    const tokenHash = sha256Hex(token);
    checkPublicSignRateLimit(request.ip, tokenHash, 'pdf');

    const contract = await prisma.contract.findUnique({
      where: {signTokenHash: tokenHash},
      select: {id: true, code: true},
    });
    if (!contract) {
      throw new AppError({code: ErrorCode.NOT_FOUND, statusCode: 404, message: 'Contrato não encontrado.'});
    }

    const {code, pdfBytes} = await buildPdfForContractId(contract.id);
    const safeFileName = `contrato-${code.replace(/[^a-zA-Z0-9_-]/g, '')}.pdf`;
    return reply
      .header('Content-Type', 'application/pdf')
      .header('Content-Disposition', `attachment; filename="${safeFileName}"`)
      .send(Buffer.from(pdfBytes));
  });
}
