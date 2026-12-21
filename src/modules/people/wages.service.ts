import { prisma } from '../../db/prisma.js';
import { AppError } from '../../core/errors.js';
import { writeAuditLog } from '../../core/audit.js';
import { shareWeekLock } from '../attendance/week-lock.js';

/**
 * Authorizing a weekly wage (BR-06).
 *
 * A wage is never edited. The first authorization for a week is revision 1; a correction adds the
 * next revision and the earlier one stays readable, with who authorized it and when. The wage in
 * force is the highest revision, so a correction takes effect without erasing what it replaced.
 */

export interface WageInput {
  payLineId: string;
  amountCents: number;
  /// The Monday the wage applies from (BR-01).
  effectiveWeekStart: string;
  authorizedBy: string;
  authorizedAt?: string;
  reason?: string | null;
}

export interface WageResult {
  id: string;
  amountCents: number;
  revision: number;
  effectiveWeekStart: string;
  /// Set when this authorization corrects an earlier one for the same week.
  corrects: { revision: number; amountCents: number; authorizedBy: string } | null;
}

export async function authorizeWeeklyWage(
  input: WageInput,
  context: { userId: string | null },
): Promise<WageResult> {
  if (!Number.isInteger(input.amountCents) || input.amountCents <= 0) {
    throw AppError.unprocessable('bad_request', 'El sueldo debe ser un monto mayor que cero.');
  }
  // BR-06 names three things a wage cannot be stored without. The schema requires two of them; this
  // is the third, and the one a caller is most likely to leave blank.
  if (input.authorizedBy.trim() === '') {
    throw AppError.unprocessable('wage_not_authorized');
  }

  const weekStart = new Date(`${input.effectiveWeekStart}T00:00:00.000Z`);
  if (Number.isNaN(weekStart.getTime())) {
    throw AppError.badRequest('La semana desde la que aplica no es una fecha válida.');
  }

  return prisma.$transaction(async (tx) => {
    const payLine = await tx.payLine.findUnique({
      where: { id: input.payLineId },
      include: { worker: true },
    });
    if (!payLine) throw AppError.notFound('No encontramos esa línea de pago.');

    const week = await tx.week.findUnique({ where: { startsOn: weekStart } });
    if (!week) {
      throw AppError.unprocessable(
        'bad_request',
        'Esa semana no está registrada. Ábrela antes de autorizar un sueldo desde ella.',
      );
    }
    // BR-09: a closed week is settled. A new wage for it would change what was already paid.
    await shareWeekLock(tx, week.id);
    const current = await tx.week.findUnique({ where: { id: week.id }, select: { status: true } });
    if (current?.status === 'closed') throw AppError.unprocessable('week_closed');

    const previous = await tx.weeklyWage.findFirst({
      where: { payLineId: payLine.id, effectiveWeekId: week.id },
      orderBy: { revision: 'desc' },
    });

    if (previous && previous.amountCents === input.amountCents) {
      throw AppError.unprocessable(
        'bad_request',
        `${payLine.worker.fullName} ya tiene ese mismo sueldo autorizado para esa semana.`,
      );
    }

    const wage = await tx.weeklyWage.create({
      data: {
        payLineId: payLine.id,
        amountCents: input.amountCents,
        effectiveWeekId: week.id,
        revision: (previous?.revision ?? 0) + 1,
        authorizedBy: input.authorizedBy.trim(),
        authorizedAt: input.authorizedAt ? new Date(input.authorizedAt) : new Date(),
        reason: input.reason ?? null,
      },
    });

    await writeAuditLog(tx, {
      tableName: 'weekly_wages',
      recordId: wage.id,
      action: previous ? 'update' : 'create',
      before: previous
        ? { amountCents: previous.amountCents, revision: previous.revision, authorizedBy: previous.authorizedBy }
        : null,
      after: {
        worker: payLine.worker.fullName,
        position: payLine.position,
        amountCents: wage.amountCents,
        revision: wage.revision,
        effectiveWeekStart: input.effectiveWeekStart,
        authorizedBy: wage.authorizedBy,
      },
      reason: input.reason ?? null,
      userId: context.userId,
    });

    return {
      id: wage.id,
      amountCents: wage.amountCents,
      revision: wage.revision,
      effectiveWeekStart: input.effectiveWeekStart,
      corrects: previous
        ? { revision: previous.revision, amountCents: previous.amountCents, authorizedBy: previous.authorizedBy }
        : null,
    };
  });
}
