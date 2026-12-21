import { prisma } from '../../db/prisma.js';
import { AppError } from '../../core/errors.js';
import { writeAuditLog } from '../../core/audit.js';
import { mondayOf } from '../imports/domain/week.js';
import { shareWeekLock } from '../attendance/week-lock.js';

/**
 * Moving a pay line to another site (BR-05).
 *
 * The person keeps their wage and their pay line; only the site their days are charged to changes,
 * and only from the effective date onward. Days already recorded before that date stay where they
 * were — a move is not a rewrite of the week.
 */

export interface TransferInput {
  payLineId: string;
  toSiteId: string;
  /// YYYY-MM-DD. The first day charged to the new site.
  effectiveDate: string;
  reason?: string | null;
}

export interface TransferResult {
  id: string;
  fromSiteId: string | null;
  toSiteId: string;
  effectiveDate: string;
  /// How many already-recorded days moved with it.
  reassignedDays: number;
}

export async function createTransfer(
  input: TransferInput,
  context: { userId: string | null },
): Promise<TransferResult> {
  const effectiveDate = new Date(`${input.effectiveDate}T00:00:00.000Z`);
  if (Number.isNaN(effectiveDate.getTime())) {
    throw AppError.badRequest('La fecha del movimiento no es válida.');
  }

  return prisma.$transaction(async (tx) => {
    const payLine = await tx.payLine.findUnique({
      where: { id: input.payLineId },
      include: { worker: true, homeSite: true },
    });
    if (!payLine) throw AppError.notFound('No encontramos esa línea de pago.');

    const toSite = await tx.site.findUnique({ where: { id: input.toSiteId } });
    if (!toSite) throw AppError.notFound('No encontramos la obra destino.');
    if (!toSite.active) {
      throw AppError.unprocessable('bad_request', `La obra "${toSite.name}" está dada de baja.`);
    }
    if (payLine.homeSiteId === toSite.id) {
      throw AppError.unprocessable(
        'bad_request',
        `${payLine.worker.fullName} ya está en "${toSite.name}".`,
      );
    }

    // BR-09: a closed week is not edited. A move inside one would silently change what was paid.
    const weekStart = new Date(`${mondayOf(input.effectiveDate)}T00:00:00.000Z`);
    const week = await tx.week.findUnique({ where: { startsOn: weekStart } });
    if (!week) {
      throw AppError.unprocessable(
        'bad_request',
        'Esa fecha no cae en ninguna semana registrada. Abre la semana antes de mover a alguien.',
      );
    }
    await shareWeekLock(tx, week.id);
    const current = await tx.week.findUnique({ where: { id: week.id }, select: { status: true } });
    if (current?.status === 'closed') {
      throw AppError.unprocessable('week_closed');
    }

    const transfer = await tx.transfer.create({
      data: {
        payLineId: payLine.id,
        fromSiteId: payLine.homeSiteId,
        toSiteId: toSite.id,
        effectiveDate,
        reason: input.reason ?? null,
      },
    });

    // Days already captured from the effective date onward follow the person (sprint 3 fills these;
    // until then there is nothing to move and the count is zero).
    const reassigned = await tx.attendance.updateMany({
      where: { payLineId: payLine.id, date: { gte: effectiveDate }, weekId: week.id },
      data: { siteId: toSite.id },
    });

    await tx.payLine.update({ where: { id: payLine.id }, data: { homeSiteId: toSite.id } });

    await writeAuditLog(tx, {
      tableName: 'transfers',
      recordId: transfer.id,
      action: 'create',
      before: { siteId: payLine.homeSiteId, siteName: payLine.homeSite?.name ?? null },
      after: {
        worker: payLine.worker.fullName,
        position: payLine.position,
        siteId: toSite.id,
        siteName: toSite.name,
        effectiveDate: input.effectiveDate,
        reassignedDays: reassigned.count,
      },
      reason: input.reason ?? null,
      userId: context.userId,
    });

    return {
      id: transfer.id,
      fromSiteId: payLine.homeSiteId,
      toSiteId: toSite.id,
      effectiveDate: input.effectiveDate,
      reassignedDays: reassigned.count,
    };
  });
}
