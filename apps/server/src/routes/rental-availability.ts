import type {Prisma, PrismaClient} from '@prisma/client';
import zlib from 'node:zlib';
import {
  computeRentalWindowMs,
  DEFAULT_RENTAL_RULES,
  doRentalWindowsOverlap,
  todayIsoDateSP,
  type PngDecoderFn,
  type RentalAvailabilityRules,
} from '@zinc/shared';

export type DbClient = PrismaClient | Prisma.TransactionClient;

const BLOCKED_PHYSICAL_STATUSES = new Set(['MAINTENANCE', 'CLEANING', 'LOST', 'RETIRED']);

export async function getRentalAvailabilityRules(db: DbClient): Promise<RentalAvailabilityRules> {
  const rows = await db.setting.findMany({
    where: {
      key: {
        in: [
          'rental.provisionalQuoteHoldHours',
          'rental.requireDepositConfirmation',
          'rental.defaultPrepTurnoverHours',
        ],
      },
    },
  });
  const map = new Map(rows.map((r) => [r.key, r.value]));
  const holdHours = Number(map.get('rental.provisionalQuoteHoldHours'));
  const prepHours = Number(map.get('rental.defaultPrepTurnoverHours'));
  const reqDeposit = map.get('rental.requireDepositConfirmation');

  return {
    provisionalQuoteHoldHours:
      Number.isFinite(holdHours) && holdHours >= 1 && holdHours <= 720
        ? Math.round(holdHours)
        : DEFAULT_RENTAL_RULES.provisionalQuoteHoldHours,
    requireDepositConfirmation:
      reqDeposit !== undefined ? reqDeposit === 'true' : DEFAULT_RENTAL_RULES.requireDepositConfirmation,
    defaultPrepTurnoverHours:
      Number.isFinite(prepHours) && prepHours >= 0 && prepHours <= 720
        ? Math.round(prepHours)
        : DEFAULT_RENTAL_RULES.defaultPrepTurnoverHours,
  };
}

export interface AvailabilityItemRequest {
  itemType: 'RENTAL_MODEL' | 'KIT' | 'PRODUCT' | 'SERVICE';
  rentalModelId?: string | null;
  kitId?: string | null;
  productId?: string | null;
  serviceId?: string | null;
  quantity: number;
  preferredUnitIds?: string[];
}

export interface AvailabilityConflictDetail {
  sourceType: 'RENTAL_ORDER' | 'PROVISIONAL_QUOTE' | 'MAINTENANCE' | 'UNAVAILABLE_STATUS' | 'LOW_STOCK';
  referenceCode: string;
  description: string;
  unitAssetCode?: string;
}

export interface AvailabilityCheckItemResult {
  itemType: string;
  code: string;
  name: string;
  requestedQty: number;
  availableQty: number;
  isAvailable: boolean;
  assignedUnitIds: string[];
  assignedUnitCodes: string[];
  conflicts: AvailabilityConflictDetail[];
}

export interface AvailabilityCheckResult {
  allAvailable: boolean;
  items: AvailabilityCheckItemResult[];
  /** Mapa final por rentalModelId -> lista ordenada de IDs de unidades livres selecionadas */
  resolvedAllocations: Array<{
    rentalModelId: string;
    rentalUnitId: string;
    unitAssetCode: string;
  }>;
}

/**
 * Avalia disponibilidade real por período (incluindo reservas confirmadas,
 * reservas provisórias de orçamento dentro da validade, manutenção, limpeza e tempo de preparo)
 * e aloca unidades físicas livres sem conflito para modelos e kits.
 */
export async function checkAvailabilityAndResolveUnits(
  db: DbClient,
  params: {
    pickupDate: string;
    pickupTime?: string | null;
    returnDate: string;
    returnTime?: string | null;
    items: AvailabilityItemRequest[];
    excludeRentalOrderId?: string | null;
    excludeQuoteId?: string | null;
    explicitUnitAssignmentsByModel?: Record<string, string[]>;
  },
): Promise<AvailabilityCheckResult> {
  const rules = await getRentalAvailabilityRules(db);
  const todayIso = todayIsoDateSP();
  const now = new Date();

  // Coletar modelos e produtos envolvidos (expandindo kits)
  const modelIdsSet = new Set<string>();
  const productIdsSet = new Set<string>();
  const kitIdsSet = new Set<string>();

  for (const item of params.items) {
    if (item.itemType === 'RENTAL_MODEL' && item.rentalModelId) modelIdsSet.add(item.rentalModelId);
    if (item.itemType === 'PRODUCT' && item.productId) productIdsSet.add(item.productId);
    if (item.itemType === 'KIT' && item.kitId) kitIdsSet.add(item.kitId);
  }

  const kits =
    kitIdsSet.size > 0
      ? await db.kit.findMany({
          where: {id: {in: Array.from(kitIdsSet)}},
          include: {
            items: {
              include: {
                rentalModel: true,
                product: true,
                service: true,
              },
            },
          },
        })
      : [];
  const kitMap = new Map(kits.map((k) => [k.id, k]));

  for (const kit of kits) {
    for (const ki of kit.items) {
      if (ki.componentType === 'RENTAL_MODEL' && ki.rentalModelId) {
        modelIdsSet.add(ki.rentalModelId);
      }
      if (ki.componentType === 'PRODUCT' && ki.productId) {
        productIdsSet.add(ki.productId);
      }
    }
  }

  const modelIds = Array.from(modelIdsSet);
  const productIds = Array.from(productIdsSet);

  const [models, products, activeAllocations, openMaintenance, activeProvisionalQuotes] =
    await Promise.all([
      modelIds.length > 0
        ? db.rentalModel.findMany({
            where: {id: {in: modelIds}},
            include: {
              units: {
                where: {active: true},
                orderBy: {assetCode: 'asc'},
              },
            },
          })
        : Promise.resolve([]),
      productIds.length > 0
        ? db.product.findMany({where: {id: {in: productIds}}})
        : Promise.resolve([]),
      modelIds.length > 0
        ? db.rentalUnitAllocation.findMany({
            where: {
              rentalModelId: {in: modelIds},
              status: {notIn: ['RELEASED', 'INSPECTED_OK', 'INSPECTED_DAMAGED']},
              rentalOrder: {
                status: {notIn: ['INSPECTED', 'CLOSED', 'CANCELLED']},
                ...(params.excludeRentalOrderId ? {id: {not: params.excludeRentalOrderId}} : {}),
              },
            },
            include: {
              rentalOrder: {
                select: {
                  id: true,
                  code: true,
                  customerName: true,
                  status: true,
                  pickupDate: true,
                  pickupTime: true,
                  returnDate: true,
                  returnTime: true,
                },
              },
            },
          })
        : Promise.resolve([]),
      modelIds.length > 0
        ? db.rentalMaintenanceOrder.findMany({
            where: {
              status: {in: ['OPEN', 'IN_PROGRESS']},
              rentalUnit: {rentalModelId: {in: modelIds}},
            },
            include: {rentalUnit: {select: {assetCode: true, rentalModelId: true}}},
          })
        : Promise.resolve([]),
      modelIds.length > 0 || kitIdsSet.size > 0
        ? db.rentalQuote.findMany({
            where: {
              provisionalHoldEnabled: true,
              holdExpiresAt: {gt: now},
              status: {in: ['DRAFT', 'SENT', 'APPROVED']},
              ...(params.excludeQuoteId ? {id: {not: params.excludeQuoteId}} : {}),
            },
            include: {
              items: {
                include: {
                  kit: {include: {items: true}},
                },
              },
            },
          })
        : Promise.resolve([]),
    ]);

  const modelMap = new Map(models.map((m) => [m.id, m]));
  const productMap = new Map(products.map((p) => [p.id, p]));

  // Controle de unidades já reservadas neste mesmo check (evita que 2 linhas ou 1 kit + 1 avulso peguem a mesma peça!)
  const claimedUnitIds = new Set<string>();
  const claimedProductQty = new Map<string, number>();

  // Pré-computar demanda de orçamentos com reserva provisória ativa que sobrepõem a janela solicitada
  const provisionalDemandByModel = new Map<
    string,
    Array<{quoteCode: string; customerName: string; qty: number}>
  >();

  for (const quote of activeProvisionalQuotes) {
    const qWindow = computeRentalWindowMs({
      pickupDate: quote.pickupDate,
      pickupTime: quote.pickupTime,
      returnDate: quote.returnDate,
      returnTime: quote.returnTime,
      prepTurnoverHours: rules.defaultPrepTurnoverHours,
      referenceTodayIso: todayIso,
    });
    const reqWindow = computeRentalWindowMs({
      pickupDate: params.pickupDate,
      pickupTime: params.pickupTime,
      returnDate: params.returnDate,
      returnTime: params.returnTime,
      prepTurnoverHours: rules.defaultPrepTurnoverHours,
      referenceTodayIso: todayIso,
    });
    if (!doRentalWindowsOverlap(reqWindow, qWindow)) continue;

    for (const qi of quote.items) {
      if (qi.itemType === 'RENTAL_MODEL' && qi.rentalModelId) {
        const list = provisionalDemandByModel.get(qi.rentalModelId) ?? [];
        list.push({quoteCode: quote.code, customerName: quote.customerName, qty: qi.quantity});
        provisionalDemandByModel.set(qi.rentalModelId, list);
      } else if (qi.itemType === 'KIT' && qi.kit) {
        for (const ki of qi.kit.items) {
          if (ki.componentType === 'RENTAL_MODEL' && ki.rentalModelId) {
            const list = provisionalDemandByModel.get(ki.rentalModelId) ?? [];
            list.push({
              quoteCode: quote.code,
              customerName: quote.customerName,
              qty: ki.quantity * qi.quantity,
            });
            provisionalDemandByModel.set(ki.rentalModelId, list);
          }
        }
      }
    }
  }

  const maintenanceByUnitId = new Map(openMaintenance.map((m) => [m.rentalUnitId, m]));

  // Função auxiliar que avalia unidades livres para um modelo específico
  const inspectModelAvailability = (
    modelId: string,
    neededQty: number,
    preferredUnitIds?: string[],
  ): {
    code: string;
    name: string;
    freeUnits: Array<{id: string; assetCode: string}>;
    selectedUnits: Array<{id: string; assetCode: string}>;
    conflicts: AvailabilityConflictDetail[];
  } => {
    const model = modelMap.get(modelId);
    if (!model || !model.active) {
      return {
        code: 'MODELO',
        name: 'Modelo indisponível',
        freeUnits: [],
        selectedUnits: [],
        conflicts: [
          {
            sourceType: 'UNAVAILABLE_STATUS',
            referenceCode: modelId,
            description: 'Modelo não encontrado ou inativo no acervo.',
          },
        ],
      };
    }

    const prepHours = model.prepTurnoverHours ?? rules.defaultPrepTurnoverHours;
    const reqWindow = computeRentalWindowMs({
      pickupDate: params.pickupDate,
      pickupTime: params.pickupTime,
      returnDate: params.returnDate,
      returnTime: params.returnTime,
      prepTurnoverHours: prepHours,
      referenceTodayIso: todayIso,
    });

    const conflicts: AvailabilityConflictDetail[] = [];
    const freeUnits: Array<{id: string; assetCode: string}> = [];

    for (const unit of model.units) {
      if (claimedUnitIds.has(unit.id)) continue;

      const openMaint = maintenanceByUnitId.get(unit.id);
      if (openMaint) {
        conflicts.push({
          sourceType: 'MAINTENANCE',
          referenceCode: openMaint.code,
          unitAssetCode: unit.assetCode,
          description: `${unit.assetCode} em ordem de ${openMaint.serviceKind === 'CLEANING' ? 'limpeza' : 'manutenção'} (${openMaint.code})`,
        });
        continue;
      }

      // Se status físico está em manutenção, limpeza, perdido ou baixado sem ordem vinculada ou ainda pendente
      if (BLOCKED_PHYSICAL_STATUSES.has(unit.status)) {
        conflicts.push({
          sourceType: 'UNAVAILABLE_STATUS',
          referenceCode: unit.assetCode,
          unitAssetCode: unit.assetCode,
          description: `${unit.assetCode} indisponível no acervo (status: ${unit.status})`,
        });
        continue;
      }

      // Verificar sobreposição com alocações em locações/reservas existentes
      const unitAllocs = activeAllocations.filter((a) => a.rentalUnitId === unit.id);
      let blockedByOrder = false;
      for (const alloc of unitAllocs) {
        const o = alloc.rentalOrder;
        const isOutNow =
          o.status === 'PICKED_UP' || o.status === 'IN_RENTAL' || o.status === 'RETURNED';
        const isOverdueUninspected = isOutNow && o.returnDate < todayIso;
        const isHeldPendingInspection = o.status === 'RETURNED' || isOverdueUninspected;
        const existingWindow = computeRentalWindowMs({
          pickupDate: o.pickupDate,
          pickupTime: o.pickupTime,
          returnDate: o.returnDate,
          returnTime: o.returnTime,
          prepTurnoverHours: prepHours,
          isOverdueUninspected,
          referenceTodayIso: todayIso,
        });
        if (
          (isHeldPendingInspection && reqWindow.endMs >= existingWindow.startMs) ||
          doRentalWindowsOverlap(reqWindow, existingWindow)
        ) {
          blockedByOrder = true;
          conflicts.push({
            sourceType: 'RENTAL_ORDER',
            referenceCode: o.code,
            unitAssetCode: unit.assetCode,
            description: isHeldPendingInspection
              ? `${unit.assetCode} aguardando conferência física da locação ${o.code} (${o.customerName})`
              : `${unit.assetCode} reservada em ${o.code} (${o.customerName}: ${o.pickupDate} a ${o.returnDate})`,
          });
          break;
        }
      }
      if (!blockedByOrder) {
        freeUnits.push({id: unit.id, assetCode: unit.assetCode});
      }
    }

    // Subtrair reservas provisórias de orçamentos (que bloqueiam capacidade do modelo durante a validade)
    const provList = provisionalDemandByModel.get(modelId) ?? [];
    const provHoldQty = provList.reduce((acc, row) => acc + row.qty, 0);
    if (provHoldQty > 0) {
      for (const prov of provList) {
        conflicts.push({
          sourceType: 'PROVISIONAL_QUOTE',
          referenceCode: prov.quoteCode,
          description: `${prov.qty} un. em reserva provisória do orçamento ${prov.quoteCode} (${prov.customerName})`,
        });
      }
    }

    const effectiveFreeCount = Math.max(0, freeUnits.length - provHoldQty);
    const availablePool = freeUnits.slice(0, effectiveFreeCount);

    // Ordenar respeitando unidades preferenciais (quando o usuário escolheu no balcão ou Gantt)
    const preferred = new Set([
      ...(preferredUnitIds ?? []),
      ...(params.explicitUnitAssignmentsByModel?.[modelId] ?? []),
    ]);
    const sortedPool = [...availablePool].sort((a, b) => {
      const aPref = preferred.has(a.id) ? 0 : 1;
      const bPref = preferred.has(b.id) ? 0 : 1;
      if (aPref !== bPref) return aPref - bPref;
      return a.assetCode.localeCompare(b.assetCode);
    });

    const selectedUnits = sortedPool.slice(0, Math.max(0, neededQty));
    for (const sel of selectedUnits) {
      claimedUnitIds.add(sel.id);
    }

    return {
      code: model.code,
      name: model.name,
      freeUnits: availablePool,
      selectedUnits,
      conflicts,
    };
  };

  const results: AvailabilityCheckItemResult[] = [];
  const resolvedAllocations: AvailabilityCheckResult['resolvedAllocations'] = [];

  for (const item of params.items) {
    const qty = Math.max(1, item.quantity);

    if (item.itemType === 'RENTAL_MODEL' && item.rentalModelId) {
      const check = inspectModelAvailability(item.rentalModelId, qty, item.preferredUnitIds);
      const isOk = check.selectedUnits.length >= qty;
      for (const u of check.selectedUnits) {
        resolvedAllocations.push({
          rentalModelId: item.rentalModelId,
          rentalUnitId: u.id,
          unitAssetCode: u.assetCode,
        });
      }
      results.push({
        itemType: 'RENTAL_MODEL',
        code: check.code,
        name: check.name,
        requestedQty: qty,
        availableQty: check.freeUnits.length,
        isAvailable: isOk,
        assignedUnitIds: check.selectedUnits.map((u) => u.id),
        assignedUnitCodes: check.selectedUnits.map((u) => u.assetCode),
        conflicts: check.conflicts,
      });
    } else if (item.itemType === 'KIT' && item.kitId) {
      const kit = kitMap.get(item.kitId);
      if (!kit || !kit.active) {
        results.push({
          itemType: 'KIT',
          code: 'KIT',
          name: 'Kit não encontrado',
          requestedQty: qty,
          availableQty: 0,
          isAvailable: false,
          assignedUnitIds: [],
          assignedUnitCodes: [],
          conflicts: [
            {
              sourceType: 'UNAVAILABLE_STATUS',
              referenceCode: item.kitId,
              description: 'Kit inativo ou não encontrado.',
            },
          ],
        });
        continue;
      }

      let kitOk = true;
      let minPossibleKits = qty;
      const kitAssignedIds: string[] = [];
      const kitAssignedCodes: string[] = [];
      const kitConflicts: AvailabilityConflictDetail[] = [];

      for (const ki of kit.items) {
        const compNeed = ki.quantity * qty;
        if (ki.componentType === 'RENTAL_MODEL' && ki.rentalModelId) {
          const check = inspectModelAvailability(ki.rentalModelId, compNeed);
          const kitsSupported = Math.floor(check.freeUnits.length / Math.max(1, ki.quantity));
          if (kitsSupported < minPossibleKits) minPossibleKits = kitsSupported;
          if (check.selectedUnits.length < compNeed) {
            kitOk = false;
            kitConflicts.push(...check.conflicts);
            if (check.conflicts.length === 0) {
              kitConflicts.push({
                sourceType: 'UNAVAILABLE_STATUS',
                referenceCode: check.code,
                description: `Componente ${check.name} possui apenas ${check.freeUnits.length} un. para ${compNeed} necessária(s).`,
              });
            }
          }
          for (const u of check.selectedUnits) {
            kitAssignedIds.push(u.id);
            kitAssignedCodes.push(u.assetCode);
            resolvedAllocations.push({
              rentalModelId: ki.rentalModelId,
              rentalUnitId: u.id,
              unitAssetCode: u.assetCode,
            });
          }
        } else if (ki.componentType === 'PRODUCT' && ki.productId) {
          const prod = productMap.get(ki.productId);
          const alreadyClaimed = claimedProductQty.get(ki.productId) ?? 0;
          const availStock = Math.max(0, (prod?.currentStockQty ?? 0) - alreadyClaimed);
          const kitsSupported = Math.floor(availStock / Math.max(1, ki.quantity));
          if (kitsSupported < minPossibleKits) minPossibleKits = kitsSupported;
          if (availStock < compNeed) {
            kitOk = false;
            kitConflicts.push({
              sourceType: 'LOW_STOCK',
              referenceCode: prod?.sku ?? 'PRD',
              description: `Produto ${prod?.name ?? ''} com saldo ${availStock} (precisa ${compNeed}).`,
            });
          }
          claimedProductQty.set(ki.productId, alreadyClaimed + compNeed);
        }
      }

      results.push({
        itemType: 'KIT',
        code: kit.code,
        name: kit.name,
        requestedQty: qty,
        availableQty: Math.max(0, minPossibleKits),
        isAvailable: kitOk,
        assignedUnitIds: kitAssignedIds,
        assignedUnitCodes: kitAssignedCodes,
        conflicts: kitConflicts,
      });
    } else if (item.itemType === 'PRODUCT' && item.productId) {
      const prod = productMap.get(item.productId);
      const alreadyClaimed = claimedProductQty.get(item.productId) ?? 0;
      const avail = Math.max(0, (prod?.currentStockQty ?? 0) - alreadyClaimed);
      const isOk = Boolean(prod && prod.active && avail >= qty);
      claimedProductQty.set(item.productId, alreadyClaimed + qty);
      results.push({
        itemType: 'PRODUCT',
        code: prod?.sku ?? 'PRD',
        name: prod?.name ?? 'Produto',
        requestedQty: qty,
        availableQty: avail,
        isAvailable: isOk,
        assignedUnitIds: [],
        assignedUnitCodes: [],
        conflicts: isOk
          ? []
          : [
              {
                sourceType: 'LOW_STOCK',
                referenceCode: prod?.sku ?? 'PRD',
                description: `Saldo atual ${avail} un., insuficiente para ${qty} un.`,
              },
            ],
      });
    } else {
      // SERVICE sempre disponível mediante escala
      results.push({
        itemType: 'SERVICE',
        code: 'SRV',
        name: 'Serviço da loja',
        requestedQty: qty,
        availableQty: qty,
        isAvailable: true,
        assignedUnitIds: [],
        assignedUnitCodes: [],
        conflicts: [],
      });
    }
  }

  return {
    allAvailable: results.every((r) => r.isAvailable),
    items: results,
    resolvedAllocations,
  };
}

/**
 * Decodificador PNG puro (IHDR + IDAT via node:zlib) para embutir logotipo ou fotos PNG
 * em PDF offline, fazendo composição de canal alfa sobre fundo branco.
 */
export const decodePngForPdf: PngDecoderFn = (pngBytes) => {
  try {
    // Assinatura PNG: 89 50 4E 47 0D 0A 1A 0A
    if (
      pngBytes.length < 33 ||
      pngBytes[0] !== 0x89 ||
      pngBytes[1] !== 0x50 ||
      pngBytes[2] !== 0x4e ||
      pngBytes[3] !== 0x47
    ) {
      return null;
    }

    let offset = 8;
    let width = 0;
    let height = 0;
    let bitDepth = 0;
    let colorType = 0;
    const idatChunks: Buffer[] = [];

    while (offset + 8 <= pngBytes.length) {
      const length =
        ((pngBytes[offset]! << 24) |
          (pngBytes[offset + 1]! << 16) |
          (pngBytes[offset + 2]! << 8) |
          pngBytes[offset + 3]!) >>>
        0;
      const type = String.fromCharCode(
        pngBytes[offset + 4]!,
        pngBytes[offset + 5]!,
        pngBytes[offset + 6]!,
        pngBytes[offset + 7]!,
      );
      const dataStart = offset + 8;
      const dataEnd = dataStart + length;
      if (dataEnd + 4 > pngBytes.length) break;

      if (type === 'IHDR' && length >= 13) {
        width =
          ((pngBytes[dataStart]! << 24) |
            (pngBytes[dataStart + 1]! << 16) |
            (pngBytes[dataStart + 2]! << 8) |
            pngBytes[dataStart + 3]!) >>>
          0;
        height =
          ((pngBytes[dataStart + 4]! << 24) |
            (pngBytes[dataStart + 5]! << 16) |
            (pngBytes[dataStart + 6]! << 8) |
            pngBytes[dataStart + 7]!) >>>
          0;
        bitDepth = pngBytes[dataStart + 8]!;
        colorType = pngBytes[dataStart + 9]!;
        const interlace = pngBytes[dataStart + 12]!;
        if (bitDepth !== 8 || interlace !== 0 || ![2, 6, 0].includes(colorType)) {
          return null;
        }
      } else if (type === 'IDAT') {
        idatChunks.push(Buffer.from(pngBytes.subarray(dataStart, dataEnd)));
      } else if (type === 'IEND') {
        break;
      }

      offset = dataEnd + 4;
    }

    if (width <= 0 || height <= 0 || width > 2000 || height > 2000 || idatChunks.length === 0) {
      return null;
    }

    const bpp = colorType === 6 ? 4 : colorType === 2 ? 3 : 1;
    const stride = width * bpp;
    const expectedInflated = height * (stride + 1);
    const compressed = Buffer.concat(idatChunks);
    if (compressed.length > 8 * 1024 * 1024) return null;
    const raw = zlib.inflateSync(compressed, {maxOutputLength: expectedInflated + 4096});
    if (raw.length < expectedInflated) return null;

    const recon = new Uint8Array(height * stride);
    const paeth = (a: number, b: number, c: number) => {
      const p = a + b - c;
      const pa = Math.abs(p - a);
      const pb = Math.abs(p - b);
      const pc = Math.abs(p - c);
      if (pa <= pb && pa <= pc) return a;
      if (pb <= pc) return b;
      return c;
    };

    for (let y = 0; y < height; y++) {
      const rowIn = y * (stride + 1);
      const filterType = raw[rowIn]!;
      const rowOut = y * stride;
      for (let x = 0; x < stride; x++) {
        const val = raw[rowIn + 1 + x]!;
        const left = x >= bpp ? recon[rowOut + x - bpp]! : 0;
        const up = y > 0 ? recon[rowOut - stride + x]! : 0;
        const upLeft = x >= bpp && y > 0 ? recon[rowOut - stride + x - bpp]! : 0;
        let pixel = val;
        if (filterType === 1) pixel = (val + left) & 0xff;
        else if (filterType === 2) pixel = (val + up) & 0xff;
        else if (filterType === 3) pixel = (val + ((left + up) >> 1)) & 0xff;
        else if (filterType === 4) pixel = (val + paeth(left, up, upLeft)) & 0xff;
        recon[rowOut + x] = pixel;
      }
    }

    const rgbBytes = new Uint8Array(width * height * 3);
    for (let i = 0; i < width * height; i++) {
      if (colorType === 2) {
        rgbBytes[i * 3] = recon[i * 3]!;
        rgbBytes[i * 3 + 1] = recon[i * 3 + 1]!;
        rgbBytes[i * 3 + 2] = recon[i * 3 + 2]!;
      } else if (colorType === 6) {
        const a = recon[i * 4 + 3]! / 255;
        rgbBytes[i * 3] = Math.round(recon[i * 4]! * a + 255 * (1 - a));
        rgbBytes[i * 3 + 1] = Math.round(recon[i * 4 + 1]! * a + 255 * (1 - a));
        rgbBytes[i * 3 + 2] = Math.round(recon[i * 4 + 2]! * a + 255 * (1 - a));
      } else {
        const g = recon[i]!;
        rgbBytes[i * 3] = g;
        rgbBytes[i * 3 + 1] = g;
        rgbBytes[i * 3 + 2] = g;
      }
    }

    return {width, height, rgbBytes};
  } catch {
    return null;
  }
};
