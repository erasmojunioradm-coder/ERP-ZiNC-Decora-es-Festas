import type {Prisma, PrismaClient} from '@prisma/client';
import type {FastifyRequest} from 'fastify';
import {AppError, ErrorCode, normalizeCategoryPrefix} from '@zinc/shared';
import {requireAuth} from '../security/auth-middleware.js';

export function requireAnyPermission(prisma: PrismaClient, permissionKeys: string[]) {
  return async (request: FastifyRequest) => {
    const authPre = requireAuth(prisma);
    await authPre(request);
    const actor = request.authUser!;
    if (actor.isOwner) return;
    if (permissionKeys.some((key) => actor.permissionSet.has(key))) return;
    throw new AppError({
      code: ErrorCode.FORBIDDEN,
      message: `Você não possui permissão para esta ação (${permissionKeys.join(' ou ')}).`,
      statusCode: 403,
    });
  };
}

export function isSafeRasterPhotoDataUrl(raw: string | null | undefined): boolean {
  if (!raw) return false;
  if (raw.length > 2_800_000) return false;
  return /^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/i.test(raw);
}

export async function allocateNextSequenceCode(
  tx: Prisma.TransactionClient,
  sequenceId: string,
  defaultPrefix: string,
  padding = 4,
): Promise<string> {
  const existing = await tx.documentSequence.findUnique({where: {id: sequenceId}});
  if (!existing) {
    await tx.documentSequence.create({
      data: {
        id: sequenceId,
        prefix: defaultPrefix,
        nextNumber: 2,
        padding,
      },
    });
    return `${defaultPrefix}${String(1).padStart(padding, '0')}`;
  }

  const num = existing.nextNumber;
  await tx.documentSequence.update({
    where: {id: sequenceId},
    data: {nextNumber: num + 1},
  });
  return `${existing.prefix}${String(num).padStart(existing.padding, '0')}`;
}

export async function allocateNextRentalAssetCode(
  tx: Prisma.TransactionClient,
  categoryPrefix: string,
): Promise<{assetCode: string; qrCodePayload: string}> {
  const cleanPrefix = normalizeCategoryPrefix(categoryPrefix, 'ACE');
  const seqId = `PAT_${cleanPrefix}`;

  const current = await tx.documentSequence.findUnique({where: {id: seqId}});
  let nextNum = 1;
  if (!current) {
    await tx.documentSequence.create({
      data: {
        id: seqId,
        prefix: `${cleanPrefix}-`,
        nextNumber: 2,
        padding: 4,
      },
    });
  } else {
    nextNum = current.nextNumber;
    await tx.documentSequence.update({
      where: {id: seqId},
      data: {nextNumber: nextNum + 1},
    });
  }

  // Garantir unicidade mesmo se houver código inserido manualmente anteriormente
  let assetCode = `${cleanPrefix}-${String(nextNum).padStart(4, '0')}`;
  while (await tx.rentalUnit.findUnique({where: {assetCode}})) {
    nextNum++;
    assetCode = `${cleanPrefix}-${String(nextNum).padStart(4, '0')}`;
    await tx.documentSequence.update({
      where: {id: seqId},
      data: {nextNumber: nextNum + 1},
    });
  }

  return {
    assetCode,
    qrCodePayload: `ZINC-PAT:${assetCode}`,
  };
}

export async function appendPriceHistoryEntry(
  tx: Prisma.TransactionClient,
  params: {
    itemType: 'PRODUCT' | 'RENTAL_MODEL' | 'SERVICE' | 'KIT';
    itemId: string;
    itemCode: string;
    itemName: string;
    previousPriceCents: number;
    newPriceCents: number;
    previousPromoCents?: number | null;
    newPromoCents?: number | null;
    reason?: string;
    actorUserId?: string;
    actorName?: string;
  },
): Promise<void> {
  if (
    params.previousPriceCents === params.newPriceCents &&
    (params.previousPromoCents ?? null) === (params.newPromoCents ?? null)
  ) {
    return;
  }

  await tx.catalogPriceHistory.create({
    data: {
      itemType: params.itemType,
      itemId: params.itemId,
      itemCode: params.itemCode,
      itemName: params.itemName,
      previousPriceCents: params.previousPriceCents,
      newPriceCents: params.newPriceCents,
      previousPromoCents: params.previousPromoCents ?? null,
      newPromoCents: params.newPromoCents ?? null,
      reason: params.reason ?? null,
      actorUserId: params.actorUserId ?? null,
      actorName: params.actorName ?? null,
    },
  });
}
