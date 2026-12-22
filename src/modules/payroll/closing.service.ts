import type { Prisma } from '@prisma/client';
import { prisma, type PrismaTransaction } from '../../db/prisma.js';
import { AppError } from '../../core/errors.js';
import { writeAuditLog } from '../../core/audit.js';
import { toWeekView, type WeekView } from '../attendance/attendance.service.js';
import { isLate } from '../attendance/domain/cutoff.js';
import { exclusiveWeekLock } from '../attendance/week-lock.js';
import { weekDates } from '../people/domain/site-by-day.js';
import { computeWeekPayroll, type WeekPayroll } from './domain/payroll.js';
import { gatherPayrollInput, SNAPSHOT_VERSION, type ClosureSnapshot } from './payroll.service.js';

/**
 * Closing a week (BR-09): what is still open is listed first, and closing anyway needs a yes and a
 * reason. Closing saves the payroll exactly as it is paid and locks the week; later corrections go
 * into the next week as adjustments.
 */

/// Building the payroll inside the closing transaction reads every row of the week.
const TRANSACTION_TIMEOUT_MS = 60_000;

const isoDay = (date: Date) => date.toISOString().slice(0, 10);
const asDate = (isoDate: string) => new Date(`${isoDate}T00:00:00.000Z`);

export type PendingCode =
  | 'before_cutoff'
  | 'pending_exit'
  | 'conflict'
  | 'missing_wage'
  | 'site_without_attendance'
  | 'expenses_pending'
  | 'agreements_pending'
  | 'negative_envelope';

export interface PendingItem {
  payLineId: string | null;
  workerId: string | null;
  workerName: string | null;
  position: string | null;
  siteId: string | null;
  siteName: string | null;
  date: string | null;
  amountCents: number | null;
}

export interface Pending {
  code: PendingCode;
  count: number;
  items: PendingItem[];
}

export interface CloseCheck {
  week: WeekView;
  pendings: Pending[];
}

const item = (fields: Partial<PendingItem>): PendingItem => ({
  payLineId: null,
  workerId: null,
  workerName: null,
  position: null,
  siteId: null,
  siteName: null,
  date: null,
  amountCents: null,
  ...fields,
});

async function findPendings(
  db: PrismaTransaction | typeof prisma,
  week: { id: string; startsOn: Date; cutoffAt: Date },
  now: Date,
): Promise<{ pendings: Pending[]; payroll: WeekPayroll }> {
  const dates = weekDates(isoDay(week.startsOn));
  const pendings: Pending[] = [];
  const add = (code: PendingCode, items: PendingItem[], count = items.length) => {
    if (count > 0) pendings.push({ code, count, items });
  };

  if (!isLate(week.cutoffAt, now)) pendings.push({ code: 'before_cutoff', count: 1, items: [] });

  // BR-18 and the sprint 3B conflicts: the signatures of the week against what was written.
  const punches = await db.punch.findMany({
    where: { date: { gte: asDate(dates[0]!), lte: asDate(dates[6]!) } },
    select: {
      payLineId: true,
      siteId: true,
      date: true,
      type: true,
      payLine: { select: { position: true, worker: { select: { id: true, fullName: true } } } },
      site: { select: { name: true } },
    },
  });
  const written = await db.attendance.findMany({
    where: { weekId: week.id },
    select: { payLineId: true, siteId: true, date: true },
  });
  const writtenKeys = new Set(
    written.map((day) => `${day.payLineId}|${day.siteId}|${isoDay(day.date)}`),
  );
  const byDay = new Map<
    string,
    { in?: (typeof punches)[number]; out?: (typeof punches)[number] }
  >();
  for (const punch of punches) {
    const key = `${punch.payLineId}|${punch.siteId}|${isoDay(punch.date)}`;
    const pair = byDay.get(key) ?? {};
    pair[punch.type] = punch;
    byDay.set(key, pair);
  }
  const pendingExits: PendingItem[] = [];
  const conflicts: PendingItem[] = [];
  for (const [key, pair] of byDay) {
    const punch = pair.in ?? pair.out!;
    const entry = item({
      payLineId: punch.payLineId,
      workerId: punch.payLine.worker.id,
      workerName: punch.payLine.worker.fullName,
      position: punch.payLine.position,
      siteId: punch.siteId,
      siteName: punch.site.name,
      date: isoDay(punch.date),
    });
    if (pair.in && !pair.out) pendingExits.push(entry);
    else if (pair.in && pair.out && !writtenKeys.has(key)) conflicts.push(entry);
  }
  add('pending_exit', pendingExits);
  add('conflict', conflicts);

  const payroll = computeWeekPayroll(await gatherPayrollInput(db, week.id));
  const people = new Map(payroll.people.map((person) => [person.workerId, person]));
  add(
    'missing_wage',
    payroll.warnings.flatMap((warning) => {
      if (warning.code !== 'missing_wage') return [];
      const person = people.get(warning.workerId);
      const line = person?.lines.find((candidate) => candidate.payLineId === warning.payLineId);
      return [
        item({
          payLineId: warning.payLineId,
          workerId: warning.workerId,
          workerName: person?.workerName ?? null,
          position: line?.position ?? null,
        }),
      ];
    }),
  );

  // An active site with people placed there and not a single day captured this week.
  const sitesWithDays = new Set(written.map((day) => day.siteId));
  const staffedSites = await db.site.findMany({
    where: { active: true, payLines: { some: { active: true, worker: { active: true } } } },
    select: { id: true, name: true },
    orderBy: { name: 'asc' },
  });
  add(
    'site_without_attendance',
    staffedSites
      .filter((site) => !sitesWithDays.has(site.id))
      .map((site) => item({ siteId: site.id, siteName: site.name })),
  );

  const expenses = await db.expense.aggregate({
    where: { weekId: week.id, status: 'pending', cancelledAt: null },
    _count: { _all: true },
    _sum: { amountCents: true },
  });
  if (expenses._count._all > 0) {
    pendings.push({
      code: 'expenses_pending',
      count: expenses._count._all,
      items: [item({ amountCents: expenses._sum.amountCents ?? 0 })],
    });
  }
  const agreements = await db.agreement.aggregate({
    where: { weekId: week.id, status: 'pending', cancelledAt: null },
    _count: { _all: true },
    _sum: { amountCents: true },
  });
  if (agreements._count._all > 0) {
    pendings.push({
      code: 'agreements_pending',
      count: agreements._count._all,
      items: [item({ amountCents: agreements._sum.amountCents ?? 0 })],
    });
  }

  add(
    'negative_envelope',
    payroll.people
      .filter((person) => person.totalCents < 0)
      .map((person) =>
        item({
          workerId: person.workerId,
          workerName: person.workerName,
          amountCents: person.totalCents,
        }),
      ),
  );

  return { pendings, payroll };
}

export async function checkWeekClose(weekId: string, now: Date = new Date()): Promise<CloseCheck> {
  const week = await prisma.week.findUnique({ where: { id: weekId } });
  if (!week) throw AppError.notFound('No encontramos esa semana.');
  return {
    week: toWeekView(week),
    pendings: week.status === 'closed' ? [] : (await findPendings(prisma, week, now)).pendings,
  };
}

export interface CloseInput {
  /// Required, with a reason, when there is anything pending.
  confirm?: boolean;
  reason?: string | null;
}

export interface CloseResult {
  week: WeekView;
  closedAt: string;
  /// What was still pending when it closed: it stays in the history too.
  pendings: Pending[];
}

export async function closeWeek(
  weekId: string,
  input: CloseInput,
  context: { userId: string | null; now?: Date },
): Promise<CloseResult> {
  const now = context.now ?? new Date();
  const reason = input.reason?.trim() || null;

  return prisma.$transaction(
    async (tx) => {
      // Waits for any save already under way into this week; any save after it sees it closed.
      await exclusiveWeekLock(tx, weekId);
      const week = await tx.week.findUnique({ where: { id: weekId } });
      if (!week) throw AppError.notFound('No encontramos esa semana.');
      if (week.status === 'closed')
        throw AppError.unprocessable('week_closed', 'Esta semana ya está cerrada.');

      const { pendings, payroll } = await findPendings(tx, week, now);
      if (pendings.length > 0 && !(input.confirm === true && reason)) {
        throw AppError.unprocessable('close_has_pendings', undefined, { pendings });
      }

      const snapshot: ClosureSnapshot = { version: SNAPSHOT_VERSION, ...payroll };
      const closure = await tx.weekClosure.create({
        data: {
          weekId,
          closedAt: now,
          closedBy: context.userId,
          snapshot: snapshot as unknown as Prisma.InputJsonValue,
        },
      });
      const closed = await tx.week.update({ where: { id: weekId }, data: { status: 'closed' } });

      await writeAuditLog(tx, {
        tableName: 'weeks',
        recordId: weekId,
        action: 'update',
        before: { status: 'open' },
        after: {
          status: 'closed',
          closureId: closure.id,
          payrollCents: payroll.totals.payrollCents,
          envelopesCents: payroll.totals.envelopesCents,
          pendings: pendings.map((pending) => ({ code: pending.code, count: pending.count })),
        },
        reason: reason ?? 'Cierre sin pendientes',
        userId: context.userId,
      });

      return { week: toWeekView(closed), closedAt: closure.closedAt.toISOString(), pendings };
    },
    { timeout: TRANSACTION_TIMEOUT_MS },
  );
}
