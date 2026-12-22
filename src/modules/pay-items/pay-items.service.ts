import type { PayItem, PayItemType } from '@prisma/client';
import { prisma } from '../../db/prisma.js';
import type { PrismaTransaction } from '../../db/prisma.js';
import { AppError } from '../../core/errors.js';
import { writeAuditLog } from '../../core/audit.js';
import { lockOpenWeek } from '../attendance/week-lock.js';

/**
 * Concepts per person (BR-10): transport allowance, bonus, back pay, shortage and extra. The amount
 * is stored positive; a shortage subtracts when the payroll adds them up. Captured into the week
 * being looked at, while it is open. Cancelled with a reason, never deleted.
 */

type AuditContext = { userId: string | null };

export interface PayItemInput {
  weekId: string;
  payLineId: string;
  siteId: string;
  type: PayItemType;
  amountCents: number;
  reason: string;
}

const TABLE = 'pay_items';

const include = {
  payLine: {
    select: {
      id: true,
      position: true,
      worker: { select: { id: true, fullName: true, alias: true } },
    },
  },
  site: { select: { id: true, name: true } },
} as const;

export async function listPayItems(weekId: string) {
  return prisma.payItem.findMany({ where: { weekId }, include, orderBy: { createdAt: 'asc' } });
}

export async function createPayItem(input: PayItemInput, context: AuditContext) {
  return prisma.$transaction(async (tx) => {
    await lockOpenWeek(tx, input.weekId);
    const payLine = await tx.payLine.findUnique({
      where: { id: input.payLineId },
      select: { id: true },
    });
    if (!payLine) throw AppError.notFound('No encontramos esa línea de pago.');
    const site = await tx.site.findUnique({
      where: { id: input.siteId },
      select: { active: true },
    });
    if (!site) throw AppError.notFound('No encontramos esa obra.');
    if (!site.active) throw AppError.unprocessable('site_inactive');

    const item = await tx.payItem.create({ data: input, include });
    await writeAuditLog(tx, {
      tableName: TABLE,
      recordId: item.id,
      action: 'create',
      after: snapshot(item),
      reason: input.reason,
      userId: context.userId,
    });
    return item;
  });
}

export async function cancelPayItem(
  id: string,
  reason: string,
  context: AuditContext & { now?: Date },
) {
  return prisma.$transaction(async (tx: PrismaTransaction) => {
    const found = await tx.payItem.findUnique({ where: { id }, select: { weekId: true } });
    if (!found) throw AppError.notFound('No encontramos ese concepto.');
    await lockOpenWeek(tx, found.weekId);
    const before = await tx.payItem.findUniqueOrThrow({ where: { id } });
    if (before.cancelledAt) throw AppError.unprocessable('already_cancelled');

    const item = await tx.payItem.update({
      where: { id },
      data: { cancelledAt: context.now ?? new Date(), cancelReason: reason },
      include,
    });
    await writeAuditLog(tx, {
      tableName: TABLE,
      recordId: id,
      action: 'update',
      before: snapshot(before),
      after: { cancelledAt: item.cancelledAt },
      reason,
      userId: context.userId,
    });
    return item;
  });
}

function snapshot(item: PayItem) {
  return {
    payLineId: item.payLineId,
    siteId: item.siteId,
    type: item.type,
    amountCents: item.amountCents,
    reason: item.reason,
  };
}
