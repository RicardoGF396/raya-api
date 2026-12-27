import type { PrismaClient } from '@prisma/client';
import { prisma, type PrismaTransaction } from '../../db/prisma.js';
import { AppError } from '../../core/errors.js';
import { toWeekView, type WeekView } from '../attendance/attendance.service.js';
import { computeWeekPayroll, type PayrollInput, type WeekPayroll } from './domain/payroll.js';
import { wageInForce } from './domain/wage.js';

/**
 * A week's payroll (sprint 4): gathers what was recorded and hands it to the pure calculation in
 * `domain/payroll.ts`. A closed week is read from the copy saved when it closed (BR-09), so a
 * later change to a wage or a site cannot rewrite what was already paid.
 */

type Db = PrismaClient | PrismaTransaction;

const isoDay = (date: Date) => date.toISOString().slice(0, 10);

/// Bumped when the shape of a saved closure changes, so old copies can still be read.
export const SNAPSHOT_VERSION = 1;

export interface ClosureSnapshot extends WeekPayroll {
  version: number;
}

export interface PayrollView extends WeekPayroll {
  week: WeekView;
  /// `live`: calculated now. `closure`: the copy saved when the week closed.
  source: 'live' | 'closure';
  closedAt: string | null;
  closedBy: string | null;
}

/// Everything recorded for a week, shaped for the calculation.
export async function gatherPayrollInput(db: Db, weekId: string): Promise<PayrollInput> {
  const week = await db.week.findUnique({ where: { id: weekId } });
  if (!week) throw AppError.notFound('No encontramos esa semana.');
  const weekStart = isoDay(week.startsOn);

  const payLines = await db.payLine.findMany({
    where: {
      OR: [
        { attendance: { some: { weekId } } },
        { payItems: { some: { weekId, cancelledAt: null } } },
        { adjustments: { some: { targetWeekId: weekId } } },
      ],
    },
    include: {
      worker: { select: { id: true, fullName: true, alias: true } },
      attendance: { where: { weekId }, select: { siteId: true, value: true, overtimeCents: true } },
      payItems: { where: { weekId, cancelledAt: null }, select: { siteId: true, type: true, amountCents: true } },
      adjustments: {
        where: { targetWeekId: weekId },
        select: { siteId: true, days: true, amountCents: true },
      },
      weeklyWages: {
        where: { effectiveWeek: { startsOn: { lte: week.startsOn } } },
        select: {
          amountCents: true,
          revision: true,
          effectiveWeek: { select: { startsOn: true } },
        },
      },
    },
    orderBy: [{ worker: { fullName: 'asc' } }, { position: 'asc' }],
  });

  // Cancelled records stop counting. Expenses count before they are reviewed, so the cash to
  // withdraw is never short; closing asks for the review (Sprint 5).
  const expenses = await db.expense.findMany({
    where: { weekId, cancelledAt: null },
    select: { siteId: true, amountCents: true, paymentMethod: true },
  });
  const agreements = await db.agreement.findMany({
    where: { weekId, cancelledAt: null },
    select: { supervisorId: true, amountCents: true, status: true },
  });

  const siteIds = new Set<string>();
  for (const payLine of payLines) {
    for (const row of [...payLine.attendance, ...payLine.payItems]) siteIds.add(row.siteId);
    for (const row of payLine.adjustments) if (row.siteId) siteIds.add(row.siteId);
  }
  for (const expense of expenses) siteIds.add(expense.siteId);
  const sites = await db.site.findMany({
    where: { id: { in: [...siteIds] } },
    select: { id: true, name: true, supervisor: { select: { id: true, name: true } } },
  });

  return {
    payLines: payLines.map((payLine) => ({
      payLineId: payLine.id,
      workerId: payLine.worker.id,
      workerName: payLine.worker.fullName,
      alias: payLine.worker.alias,
      position: payLine.position,
      weeklyWageCents: wageInForce(
        payLine.weeklyWages.map((wage) => ({
          amountCents: wage.amountCents,
          revision: wage.revision,
          effectiveWeekStart: isoDay(wage.effectiveWeek.startsOn),
        })),
        weekStart,
      ),
      days: payLine.attendance.map((day) => ({
        siteId: day.siteId,
        value: Number(day.value),
        overtimeCents: day.overtimeCents,
      })),
      payItems: payLine.payItems,
      adjustments: payLine.adjustments.map((adjustment) => ({
        siteId: adjustment.siteId,
        days: adjustment.days === null ? null : Number(adjustment.days),
        amountCents: adjustment.amountCents,
      })),
    })),
    sites: sites.map((site) => ({
      siteId: site.id,
      siteName: site.name,
      supervisorId: site.supervisor?.id ?? null,
      supervisorName: site.supervisor?.name ?? null,
    })),
    expenses,
    agreements,
  };
}

/// The payroll as it stands now, whatever the week's status.
export async function calculatePayroll(db: Db, weekId: string): Promise<WeekPayroll> {
  return computeWeekPayroll(await gatherPayrollInput(db, weekId));
}

export async function getWeekPayroll(weekId: string): Promise<PayrollView> {
  const week = await prisma.week.findUnique({ where: { id: weekId }, include: { closure: true } });
  if (!week) throw AppError.notFound('No encontramos esa semana.');

  if (week.status === 'closed' && week.closure) {
    const snapshot = week.closure.snapshot as unknown as ClosureSnapshot;
    const { version: _version, ...payroll } = snapshot;
    return {
      ...payroll,
      week: toWeekView(week),
      source: 'closure',
      closedAt: week.closure.closedAt.toISOString(),
      closedBy: week.closure.closedBy,
    };
  }

  return {
    ...(await calculatePayroll(prisma, weekId)),
    week: toWeekView(week),
    source: 'live',
    closedAt: null,
    closedBy: null,
  };
}

export interface WeekSummary {
  week: WeekView;
  people: number;
  payrollCents: number;
  envelopesCents: number;
  closedAt: string | null;
}

/// A closed week's totals, read inside Postgres from the copy saved at closing.
interface SavedTotals {
  weekId: string;
  people: number;
  payrollCents: bigint;
  envelopesCents: bigint;
}

/// Every week, newest first, with its payroll total: live for an open week, saved for a closed one.
export async function listWeekSummaries(): Promise<WeekSummary[]> {
  const weeks = await prisma.week.findMany({
    orderBy: { startsOn: 'desc' },
    select: {
      id: true,
      startsOn: true,
      cutoffAt: true,
      status: true,
      closure: { select: { closedAt: true } },
    },
  });
  // Only three numbers of each saved copy are shown, so only those leave the database. The copy
  // holds every person of the week; loading them all grew this list by a week's payroll per week.
  const saved = weeks.some((week) => week.closure)
    ? await prisma.$queryRaw<SavedTotals[]>`
        SELECT week_id AS "weekId",
               jsonb_array_length(snapshot->'people')::int AS people,
               (snapshot->'totals'->>'payrollCents')::bigint AS "payrollCents",
               (snapshot->'totals'->>'envelopesCents')::bigint AS "envelopesCents"
          FROM week_closures`
    : [];
  const savedByWeek = new Map(saved.map((row) => [row.weekId, row]));

  const summaries: WeekSummary[] = [];
  for (const week of weeks) {
    const copy = week.status === 'closed' ? savedByWeek.get(week.id) : undefined;
    const totals = copy
      ? {
          people: copy.people,
          payrollCents: Number(copy.payrollCents),
          envelopesCents: Number(copy.envelopesCents),
        }
      : await calculatePayroll(prisma, week.id).then((payroll) => ({
          people: payroll.people.length,
          payrollCents: payroll.totals.payrollCents,
          envelopesCents: payroll.totals.envelopesCents,
        }));
    summaries.push({
      week: toWeekView(week),
      ...totals,
      closedAt: week.closure?.closedAt.toISOString() ?? null,
    });
  }
  return summaries;
}
