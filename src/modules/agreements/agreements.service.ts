import type { Agreement } from '@prisma/client';
import { prisma } from '../../db/prisma.js';
import type { PrismaTransaction } from '../../db/prisma.js';
import { AppError } from '../../core/errors.js';
import { writeAuditLog } from '../../core/audit.js';
import { lockOpenWeek } from '../attendance/week-lock.js';
import { openLandingWeek } from '../attendance/landing-week.js';

/**
 * Agreements (BR-14): money outside any site agreed with the engineer, recorded per supervisor.
 * Only approved ones are paid; a rejected one stays visible. The decision can change while the week
 * is open, and every change records who and when. Cancelled with a reason, never deleted.
 */

type AuditContext = { userId: string | null };

export interface AgreementInput {
  supervisorId: string;
  description: string;
  amountCents: number;
  beneficiary?: string | null;
}

const TABLE = 'agreements';
const include = { supervisor: { select: { id: true, name: true } } } as const;

export async function listAgreements(weekId: string) {
  return prisma.agreement.findMany({ where: { weekId }, include, orderBy: { createdAt: 'asc' } });
}

export async function createAgreement(
  input: AgreementInput,
  context: AuditContext & { now?: Date },
) {
  const { weekId, isLate } = await openLandingWeek(context.now ?? new Date(), context);

  return prisma.$transaction(async (tx) => {
    await lockOpenWeek(tx, weekId);
    const supervisor = await tx.supervisor.findUnique({
      where: { id: input.supervisorId },
      select: { active: true },
    });
    if (!supervisor) throw AppError.notFound('No encontramos ese residente.');
    if (!supervisor.active)
      throw AppError.unprocessable('bad_request', 'Ese residente está dado de baja.');

    const agreement = await tx.agreement.create({
      data: { ...input, beneficiary: input.beneficiary ?? null, weekId, isLate },
      include,
    });
    await writeAuditLog(tx, {
      tableName: TABLE,
      recordId: agreement.id,
      action: 'create',
      after: snapshot(agreement),
      userId: context.userId,
    });
    return agreement;
  });
}

async function lockAgreement(tx: PrismaTransaction, id: string): Promise<Agreement> {
  const found = await tx.agreement.findUnique({ where: { id }, select: { weekId: true } });
  if (!found) throw AppError.notFound('No encontramos ese acuerdo.');
  await lockOpenWeek(tx, found.weekId);
  const agreement = await tx.agreement.findUniqueOrThrow({ where: { id } });
  if (agreement.cancelledAt) throw AppError.unprocessable('already_cancelled');
  return agreement;
}

export async function decideAgreement(
  id: string,
  decision: 'approved' | 'rejected',
  context: AuditContext & { now?: Date; reason?: string | null },
) {
  return prisma.$transaction(async (tx) => {
    const before = await lockAgreement(tx, id);
    const agreement = await tx.agreement.update({
      where: { id },
      data: { status: decision, decidedBy: context.userId, decidedAt: context.now ?? new Date() },
      include,
    });
    await writeAuditLog(tx, {
      tableName: TABLE,
      recordId: id,
      action: 'update',
      before: { status: before.status, decidedBy: before.decidedBy, decidedAt: before.decidedAt },
      after: {
        status: agreement.status,
        decidedBy: agreement.decidedBy,
        decidedAt: agreement.decidedAt,
      },
      reason: context.reason ?? null,
      userId: context.userId,
    });
    return agreement;
  });
}

export async function cancelAgreement(
  id: string,
  reason: string,
  context: AuditContext & { now?: Date },
) {
  return prisma.$transaction(async (tx) => {
    const before = await lockAgreement(tx, id);
    const agreement = await tx.agreement.update({
      where: { id },
      data: { cancelledAt: context.now ?? new Date(), cancelReason: reason },
      include,
    });
    await writeAuditLog(tx, {
      tableName: TABLE,
      recordId: id,
      action: 'update',
      before: snapshot(before),
      after: { cancelledAt: agreement.cancelledAt },
      reason,
      userId: context.userId,
    });
    return agreement;
  });
}

function snapshot(agreement: Agreement) {
  return {
    supervisorId: agreement.supervisorId,
    description: agreement.description,
    amountCents: agreement.amountCents,
    beneficiary: agreement.beneficiary,
    status: agreement.status,
  };
}
