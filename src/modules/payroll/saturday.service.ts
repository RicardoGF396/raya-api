import { Prisma } from '@prisma/client';
import { prisma } from '../../db/prisma.js';
import { AppError } from '../../core/errors.js';
import { writeAuditLog } from '../../core/audit.js';
import { openWeek, toWeekView, type WeekView } from '../attendance/attendance.service.js';
import { shareWeekLock } from '../attendance/week-lock.js';
import { weekDates } from '../people/domain/site-by-day.js';
import { saturdayAbsenceAdjustment } from './domain/saturday.js';
import { wageInForce } from './domain/wage.js';

/**
 * Monday's Saturday list (BR-08). At closing Saturday is taken as worked; on Monday Normis says who
 * did not come, and each of them gets a discount in the next week. The list is a set: confirming it
 * again with somebody left out removes that person's discount, as long as the next week is open.
 */

const isoDay = (date: Date) => date.toISOString().slice(0, 10);
const asDate = (isoDate: string) => new Date(`${isoDate}T00:00:00.000Z`);

const REASON = 'Falta del sábado confirmada el lunes (BR-08)';

export interface SaturdayRow {
  payLineId: string;
  workerId: string;
  workerName: string;
  alias: string | null;
  position: string;
  /// The site the Saturday was counted at; the discount is charged there.
  siteId: string;
  siteName: string;
  days: number;
  /// Signed on the phone: the signature says the person came, so there is nothing to confirm.
  signed: boolean;
  weeklyWageCents: number | null;
  /// What confirming the absence takes from the next envelope, as a positive number.
  discountCents: number | null;
  confirmed: boolean;
}

export interface SaturdayList {
  week: WeekView;
  saturday: string;
  /// Null until the next week is opened; confirming an absence opens it.
  nextWeek: WeekView | null;
  /// False once the next week has closed too: its envelopes were paid.
  editable: boolean;
  rows: SaturdayRow[];
}

async function loadSaturday(weekId: string) {
  const week = await prisma.week.findUnique({ where: { id: weekId } });
  if (!week) throw AppError.notFound('No encontramos esa semana.');
  if (week.status !== 'closed') throw AppError.unprocessable('week_not_closed');

  const dates = weekDates(isoDay(week.startsOn));
  const saturday = dates[5]!;
  const nextStart = new Date(week.startsOn);
  nextStart.setUTCDate(nextStart.getUTCDate() + 7);
  const nextWeek = await prisma.week.findUnique({ where: { startsOn: nextStart } });

  const days = await prisma.attendance.findMany({
    where: { weekId, date: asDate(saturday), value: { gt: 0 } },
    include: {
      site: { select: { name: true } },
      payLine: {
        include: {
          worker: { select: { id: true, fullName: true, alias: true } },
          weeklyWages: {
            where: { effectiveWeek: { startsOn: { lte: week.startsOn } } },
            select: {
              amountCents: true,
              revision: true,
              effectiveWeek: { select: { startsOn: true } },
            },
          },
        },
      },
    },
  });
  const confirmed = await prisma.adjustment.findMany({
    where: { kind: 'saturday_absence', absenceDate: asDate(saturday), sourceWeekId: weekId },
    select: { id: true, payLineId: true, targetWeekId: true },
  });
  const confirmedLines = new Set(confirmed.map((adjustment) => adjustment.payLineId));

  // One row per pay line. Half a Saturday at each of two sites is one Saturday, charged to the
  // site where most of it was.
  const rows = new Map<string, SaturdayRow>();
  for (const day of days) {
    const value = Number(day.value);
    const existing = rows.get(day.payLineId);
    if (existing) {
      if (value > existing.days)
        Object.assign(existing, { siteId: day.siteId, siteName: day.site.name });
      existing.days += value;
      existing.signed ||= day.source === 'signature';
      continue;
    }
    const weeklyWageCents = wageInForce(
      day.payLine.weeklyWages.map((wage) => ({
        amountCents: wage.amountCents,
        revision: wage.revision,
        effectiveWeekStart: isoDay(wage.effectiveWeek.startsOn),
      })),
      isoDay(week.startsOn),
    );
    rows.set(day.payLineId, {
      payLineId: day.payLineId,
      workerId: day.payLine.worker.id,
      workerName: day.payLine.worker.fullName,
      alias: day.payLine.worker.alias,
      position: day.payLine.position,
      siteId: day.siteId,
      siteName: day.site.name,
      days: value,
      signed: day.source === 'signature',
      weeklyWageCents,
      discountCents: null,
      confirmed: confirmedLines.has(day.payLineId),
    });
  }
  for (const row of rows.values()) {
    row.discountCents =
      row.weeklyWageCents === null
        ? null
        : -saturdayAbsenceAdjustment(row.weeklyWageCents, row.days).amountCents;
  }

  return {
    week,
    saturday,
    nextWeek,
    confirmed,
    rows: [...rows.values()].sort(
      (a, b) =>
        a.workerName.localeCompare(b.workerName, 'es') ||
        a.position.localeCompare(b.position, 'es'),
    ),
  };
}

export async function getSaturdayList(weekId: string): Promise<SaturdayList> {
  const { week, saturday, nextWeek, rows } = await loadSaturday(weekId);
  return {
    week: toWeekView(week),
    saturday,
    nextWeek: nextWeek ? toWeekView(nextWeek) : null,
    editable: nextWeek?.status !== 'closed',
    rows,
  };
}

/// Makes the confirmed absences exactly `absentPayLineIds`: adds the missing, removes the rest.
export async function confirmSaturday(
  weekId: string,
  absentPayLineIds: string[],
  context: { userId: string | null },
): Promise<SaturdayList> {
  const { week, saturday, nextWeek, confirmed, rows } = await loadSaturday(weekId);
  const absent = new Set(absentPayLineIds);
  const byLine = new Map(rows.map((row) => [row.payLineId, row]));

  for (const payLineId of absent) {
    const row = byLine.get(payLineId);
    if (!row)
      throw AppError.unprocessable(
        'bad_request',
        'Esa persona no tenía el sábado contado en esta semana.',
      );
    if (row.signed)
      throw AppError.unprocessable(
        'bad_request',
        `${row.workerName} firmó el sábado: la firma dice que vino.`,
      );
    if (row.weeklyWageCents === null) {
      throw AppError.unprocessable(
        'bad_request',
        `${row.workerName} no tiene sueldo autorizado para esa semana.`,
      );
    }
  }

  const toAdd = [...absent].filter(
    (payLineId) => !confirmed.some((adjustment) => adjustment.payLineId === payLineId),
  );
  const toRemove = confirmed.filter((adjustment) => !absent.has(adjustment.payLineId));
  if (toAdd.length === 0 && toRemove.length === 0) return getSaturdayList(weekId);

  if (nextWeek?.status === 'closed')
    throw AppError.unprocessable(
      'week_closed',
      'La semana siguiente ya se cerró; su sobre ya se pagó.',
    );
  // The discount lives in the next week: open it if nobody has yet, as Normis would.
  const target =
    nextWeek ??
    (
      await openWeek(isoDay(new Date(week.startsOn.getTime() + 7 * 86_400_000)), {
        userId: context.userId,
        reason: 'Semana abierta al confirmar las faltas del sábado anterior',
      })
    ).week;

  try {
    await prisma.$transaction(async (tx) => {
      await shareWeekLock(tx, target.id);
      const current = await tx.week.findUnique({
        where: { id: target.id },
        select: { status: true },
      });
      if (current?.status === 'closed')
        throw AppError.unprocessable(
          'week_closed',
          'La semana siguiente ya se cerró; su sobre ya se pagó.',
        );

      for (const adjustment of toRemove) {
        const removed = await tx.adjustment.delete({ where: { id: adjustment.id } });
        await writeAuditLog(tx, {
          tableName: 'adjustments',
          recordId: removed.id,
          action: 'delete',
          before: {
            payLineId: removed.payLineId,
            absenceDate: saturday,
            amountCents: removed.amountCents,
          },
          reason: 'Se quitó de la lista de faltas del sábado',
          userId: context.userId,
        });
      }

      for (const payLineId of toAdd) {
        const row = byLine.get(payLineId)!;
        const discount = saturdayAbsenceAdjustment(row.weeklyWageCents!, row.days);
        const created = await tx.adjustment.create({
          data: {
            payLineId,
            siteId: row.siteId,
            sourceWeekId: weekId,
            targetWeekId: target.id,
            kind: 'saturday_absence',
            absenceDate: asDate(saturday),
            days: discount.days,
            amountCents: discount.amountCents,
            reason: REASON,
          },
        });
        await writeAuditLog(tx, {
          tableName: 'adjustments',
          recordId: created.id,
          action: 'create',
          after: {
            payLineId,
            siteId: row.siteId,
            absenceDate: saturday,
            days: discount.days,
            amountCents: discount.amountCents,
            targetWeekId: target.id,
          },
          reason: REASON,
          userId: context.userId,
        });
      }
    });
  } catch (error) {
    // The unique (pay line, Saturday) index: somebody confirmed the same list at the same time.
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      throw AppError.conflict(
        'conflict',
        'Alguien más confirmó esta lista al mismo tiempo. Vuelve a cargarla.',
      );
    }
    throw error;
  }

  return getSaturdayList(weekId);
}
