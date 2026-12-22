import { Prisma } from '@prisma/client';
import { prisma } from '../../db/prisma.js';
import { AppError } from '../../core/errors.js';
import { writeAuditLog, writeAuditLogs, type AuditEntry } from '../../core/audit.js';
import { mondayOf } from '../imports/domain/week.js';
import { siteOnDate, weekDates, type TransferRecord } from '../people/domain/site-by-day.js';
import { payForLine } from '../payroll/domain/payroll.js';
import { cutoffFor, isLate } from './domain/cutoff.js';
import { buildDefaultAttendance } from './domain/default-attendance.js';
import { findDayLimitViolations, type DayEntry } from './domain/day-limit.js';
import { isDayValue } from './domain/day-values.js';
import { isOutsideCaptureHours } from '../check-in/domain/punch-day.js';
import { shareWeekLock } from './week-lock.js';

/**
 * The weekly attendance matrix (sprint 3): opening a week, reading one site's grid, and saving the
 * exceptions Normis marks.
 */

/// Opening a week writes one row per person and day on every paper site: a few thousand at most.
const TRANSACTION_TIMEOUT_MS = 60_000;

const isoDay = (date: Date) => date.toISOString().slice(0, 10);
const asDate = (isoDate: string) => new Date(`${isoDate}T00:00:00.000Z`);

// ------------------------------------------------------------------ weeks

export interface WeekView {
  id: string;
  startsOn: string;
  endsOn: string;
  cutoffAt: string;
  status: 'open' | 'closed';
  /// BR-07: what is saved from now on comes in marked as late.
  pastCutoff: boolean;
}

export function toWeekView(week: { id: string; startsOn: Date; cutoffAt: Date; status: 'open' | 'closed' }): WeekView {
  const dates = weekDates(isoDay(week.startsOn));
  return {
    id: week.id,
    startsOn: dates[0]!,
    endsOn: dates[6]!,
    cutoffAt: week.cutoffAt.toISOString(),
    status: week.status,
    pastCutoff: isLate(week.cutoffAt),
  };
}

/// The week a date falls in, if it has been opened. Reading never opens one.
export async function findWeek(isoDate: string): Promise<WeekView | null> {
  const week = await prisma.week.findUnique({ where: { startsOn: asDate(mondayOf(isoDate)) } });
  return week ? toWeekView(week) : null;
}

export interface OpenWeekResult {
  week: WeekView;
  /// False when the week already existed: opening twice changes nothing.
  created: boolean;
  /// Days written by default on paper sites (BR-20).
  defaultDays: number;
}

/**
 * Opens the week a date falls in. The default days are written only when the week is created:
 * opening it again must not put back a day Normis has since marked as an absence, nor invent a
 * Monday and Tuesday for somebody hired on Wednesday.
 */
export async function openWeek(
  isoDate: string,
  context: { userId: string | null; reason?: string },
): Promise<OpenWeekResult> {
  const weekStart = mondayOf(isoDate);

  return prisma.$transaction(
    async (tx) => {
      // ON CONFLICT DO NOTHING: two people opening the same week at once both succeed, and only
      // the one whose insert landed writes the defaults.
      const inserted = await tx.week.createMany({
        data: [{ startsOn: asDate(weekStart), cutoffAt: cutoffFor(weekStart) }],
        skipDuplicates: true,
      });
      const week = await tx.week.findUniqueOrThrow({ where: { startsOn: asDate(weekStart) } });
      if (inserted.count === 0) return { week: toWeekView(week), created: false, defaultDays: 0 };

      const paperSites = await tx.site.findMany({
        where: { active: true, signatureCapture: false },
        select: { id: true },
      });
      const payLines = await tx.payLine.findMany({
        where: { active: true, worker: { active: true } },
        select: {
          id: true,
          homeSiteId: true,
          transfers: { select: { fromSiteId: true, toSiteId: true, effectiveDate: true } },
        },
      });

      const defaults = buildDefaultAttendance(
        weekStart,
        payLines.map((payLine) => ({
          payLineId: payLine.id,
          currentSiteId: payLine.homeSiteId,
          transfers: payLine.transfers.map((transfer) => ({
            fromSiteId: transfer.fromSiteId,
            toSiteId: transfer.toSiteId,
            effectiveDate: isoDay(transfer.effectiveDate),
          })),
        })),
        new Set(paperSites.map((site) => site.id)),
      );

      const written = await tx.attendance.createMany({
        data: defaults.map((day) => ({
          weekId: week.id,
          payLineId: day.payLineId,
          date: asDate(day.date),
          siteId: day.siteId,
          value: day.value,
          source: 'paper' as const,
        })),
        skipDuplicates: true,
      });

      await writeAuditLog(tx, {
        tableName: 'weeks',
        recordId: week.id,
        action: 'create',
        after: { startsOn: weekStart, cutoffAt: week.cutoffAt.toISOString(), defaultDays: written.count },
        reason: context.reason ?? 'Semana abierta desde la matriz de asistencia',
        userId: context.userId,
      });

      return { week: toWeekView(week), created: true, defaultDays: written.count };
    },
    { timeout: TRANSACTION_TIMEOUT_MS },
  );
}

// ------------------------------------------------------------------ the matrix

export interface MatrixCell {
  date: string;
  /// The value recorded at this site, or null when nothing is.
  value: number | null;
  overtimeCents: number;
  source: 'signature' | 'manual' | 'paper' | null;
  late: boolean;
  /// BR-05: whether the transfer history places the person at this site that day.
  assignedHere: boolean;
  /// Days recorded for the same pay line at other sites on this date, shown greyed out.
  elsewhere: Array<{ siteId: string; siteName: string; value: number }>;
  /// Sprint 3B: the signatures here that day, if any. Pending (BR-18) is an entry without an exit.
  punchIn: PunchRef | null;
  punchOut: PunchRef | null;
  /// Signed here on a day the transfer history places them elsewhere: added from the search.
  addedOnSite: boolean;
  /// Signed in and out, but the day was not written: it would pass 1 between sites (BR-03).
  conflict: boolean;
}

export interface PunchRef {
  id: string;
  at: string;
  /// Captured before 6:00 or from 21:00 on (sprint 3B alert).
  outsideHours: boolean;
}

export interface MatrixRow {
  payLineId: string;
  workerId: string;
  workerName: string;
  alias: string | null;
  position: string;
  active: boolean;
  weeklyWageCents: number | null;
  cells: MatrixCell[];
  /// Totals at this site only: a site's grid is that site's cost.
  days: number;
  overtimeCents: number;
  /// BR-02. Null when the pay line has no wage in force for this week.
  payCents: number | null;
}

export interface AttendanceMatrix {
  week: WeekView;
  site: { id: string; name: string; signatureCapture: boolean };
  dates: string[];
  rows: MatrixRow[];
}

/**
 * What a pay line earns at one site this week: its share of the whole week's pay, split between
 * sites exactly as the payroll does (BR-02), plus the overtime recorded here. Rounding each site on
 * its own could be a cent off the Semanas screen; this never is.
 */
function payHere(
  payLineId: string,
  weeklyWageCents: number,
  week: Array<{ siteId: string; value: Prisma.Decimal | number; overtimeCents: number }>,
  siteId: string,
): number {
  const pay = payForLine({
    payLineId,
    workerId: '',
    workerName: '',
    alias: null,
    position: '',
    weeklyWageCents,
    days: week.map((day) => ({ siteId: day.siteId, value: Number(day.value), overtimeCents: day.overtimeCents })),
    payItems: [],
    adjustments: [],
  });
  const share = pay.sites.find((site) => site.siteId === siteId);
  return share ? share.wageCents + share.overtimeCents : 0;
}

/// What a matrix needs of a pay line: the person, where they were moved, the week's days at any
/// site, the signatures at the sites being read, and the wage in force.
function payLineInclude(weekId: string, startsOn: Date, siteIds: string[]) {
  const end = asDate(weekDates(isoDay(startsOn))[6]!);
  return {
    worker: true,
    transfers: { select: { fromSiteId: true, toSiteId: true, effectiveDate: true } },
    attendance: { where: { weekId } },
    punches: {
      where: { siteId: { in: siteIds }, date: { gte: startsOn, lte: end } },
      select: { id: true, siteId: true, date: true, type: true, serverTime: true },
    },
    weeklyWages: {
      where: { effectiveWeek: { startsOn: { lte: startsOn } } },
      orderBy: [{ effectiveWeek: { startsOn: 'desc' as const } }, { revision: 'desc' as const }],
      take: 1,
    },
  } satisfies Prisma.PayLineInclude;
}

/**
 * Everyone who could belong on the grid of any of these sites: placed there now, moved there or
 * away from there at some point, or with a day or a signature there this week. The transfer history
 * then decides which days are theirs where. One read for one site or for all of them.
 */
export async function loadMatrixPayLines(
  week: { id: string; startsOn: Date },
  siteIds: string[],
) {
  const end = asDate(weekDates(isoDay(week.startsOn))[6]!);
  return prisma.payLine.findMany({
    where: {
      OR: [
        { homeSiteId: { in: siteIds } },
        { transfers: { some: { OR: [{ toSiteId: { in: siteIds } }, { fromSiteId: { in: siteIds } }] } } },
        { attendance: { some: { weekId: week.id, siteId: { in: siteIds } } } },
        { punches: { some: { siteId: { in: siteIds }, date: { gte: week.startsOn, lte: end } } } },
      ],
    },
    include: payLineInclude(week.id, week.startsOn, siteIds),
  });
}

export type MatrixPayLine = Awaited<ReturnType<typeof loadMatrixPayLines>>[number];

/**
 * One site's rows, from pay lines read for it (or for several sites at once). Pure: the grid and
 * the list of sites both come from here, so they cannot disagree.
 */
export function buildMatrixRows(
  payLines: readonly MatrixPayLine[],
  siteId: string,
  dates: readonly string[],
  siteNames: ReadonlyMap<string, string>,
): MatrixRow[] {
  const rows: MatrixRow[] = [];
  for (const payLine of payLines) {
    const transfers: TransferRecord[] = payLine.transfers.map((transfer) => ({
      fromSiteId: transfer.fromSiteId,
      toSiteId: transfer.toSiteId,
      effectiveDate: isoDay(transfer.effectiveDate),
    }));
    const punchesHere = payLine.punches.filter((punch) => punch.siteId === siteId);

    const cells: MatrixCell[] = dates.map((date) => {
      const sameDay = payLine.attendance.filter((day) => isoDay(day.date) === date);
      const here = sameDay.find((day) => day.siteId === siteId);
      const punchRef = (type: 'in' | 'out'): PunchRef | null => {
        const punch = punchesHere.find((candidate) => candidate.type === type && isoDay(candidate.date) === date);
        return punch
          ? { id: punch.id, at: punch.serverTime.toISOString(), outsideHours: isOutsideCaptureHours(punch.serverTime) }
          : null;
      };
      const punchIn = punchRef('in');
      const punchOut = punchRef('out');
      const assignedHere = siteOnDate(date, transfers, payLine.homeSiteId) === siteId;
      return {
        date,
        value: here ? Number(here.value) : null,
        overtimeCents: here?.overtimeCents ?? 0,
        source: here?.source ?? null,
        late: here?.isLate ?? false,
        assignedHere,
        elsewhere: sameDay
          .filter((day) => day.siteId !== siteId && Number(day.value) > 0)
          .map((day) => ({
            siteId: day.siteId,
            siteName: siteNames.get(day.siteId) ?? 'Otra obra',
            value: Number(day.value),
          })),
        punchIn,
        punchOut,
        addedOnSite: (punchIn !== null || punchOut !== null) && !assignedHere,
        conflict: punchIn !== null && punchOut !== null && !here,
      };
    });

    const recordedHere = cells.some((cell) => cell.value !== null || cell.punchIn !== null);
    const placedHere = cells.some((cell) => cell.assignedHere);
    // A pay line given its baja keeps the days it already has here — deactivating never erases —
    // but does not reappear as an empty row afterwards.
    if (!recordedHere && (!placedHere || !payLine.active || !payLine.worker.active)) continue;

    const days = cells.reduce((sum, cell) => sum + (cell.value ?? 0), 0);
    const overtimeCents = cells.reduce((sum, cell) => sum + cell.overtimeCents, 0);
    const weeklyWageCents = payLine.weeklyWages[0]?.amountCents ?? null;

    rows.push({
      payLineId: payLine.id,
      workerId: payLine.workerId,
      workerName: payLine.worker.fullName,
      alias: payLine.worker.alias,
      position: payLine.position,
      active: payLine.active && payLine.worker.active,
      weeklyWageCents,
      cells,
      days,
      overtimeCents,
      payCents: weeklyWageCents === null ? null : payHere(payLine.id, weeklyWageCents, payLine.attendance, siteId),
    });
  }

  rows.sort((a, b) => a.workerName.localeCompare(b.workerName, 'es') || a.position.localeCompare(b.position, 'es'));
  return rows;
}

export async function getAttendanceMatrix(weekId: string, siteId: string): Promise<AttendanceMatrix> {
  const week = await prisma.week.findUnique({ where: { id: weekId } });
  if (!week) throw AppError.notFound('No encontramos esa semana.');
  const site = await prisma.site.findUnique({ where: { id: siteId } });
  if (!site) throw AppError.notFound('No encontramos esa obra.');

  const dates = weekDates(isoDay(week.startsOn));
  const payLines = await loadMatrixPayLines(week, [siteId]);

  const otherSiteIds = new Set(
    payLines.flatMap((payLine) => payLine.attendance.map((day) => day.siteId)).filter((id) => id !== siteId),
  );
  const otherSites = await prisma.site.findMany({
    where: { id: { in: [...otherSiteIds] } },
    select: { id: true, name: true },
  });
  const siteNames = new Map(otherSites.map((other) => [other.id, other.name]));

  return {
    week: toWeekView(week),
    site: { id: site.id, name: site.name, signatureCapture: site.signatureCapture },
    dates,
    rows: buildMatrixRows(payLines, siteId, dates, siteNames),
  };
}

// ------------------------------------------------------------------ saving

export interface AttendanceChange {
  payLineId: string;
  /// YYYY-MM-DD, inside the week.
  date: string;
  siteId: string;
  value: number;
  /// Entered by hand as an amount (spec: "se captura el monto a mano"). Left out, it is kept.
  overtimeCents?: number;
}

export interface SaveAttendanceResult {
  saved: number;
  /// Changes that matched what was already recorded and were skipped.
  unchanged: number;
  /// BR-07: the batch came in after the cutoff.
  late: boolean;
}

export async function saveAttendance(
  weekId: string,
  changes: AttendanceChange[],
  context: { userId: string | null; now?: Date },
): Promise<SaveAttendanceResult> {
  for (const change of changes) {
    if (!isDayValue(change.value)) {
      throw AppError.badRequest('Cada día se marca como 1, 0.5 o 0.');
    }
  }

  return prisma.$transaction(
    async (tx) => {
      await shareWeekLock(tx, weekId);
      const week = await tx.week.findUnique({ where: { id: weekId } });
      if (!week) throw AppError.notFound('No encontramos esa semana.');
      // BR-09: a closed week is not edited; corrections go into the next one as adjustments.
      if (week.status === 'closed') throw AppError.unprocessable('week_closed');

      const dates = new Set(weekDates(isoDay(week.startsOn)));
      const outside = changes.find((change) => !dates.has(change.date));
      if (outside) {
        throw AppError.badRequest(`El ${outside.date} no cae en la semana que estás capturando.`);
      }

      const siteIds = [...new Set(changes.map((change) => change.siteId))];
      const sites = await tx.site.findMany({ where: { id: { in: siteIds } } });
      const sitesById = new Map(sites.map((site) => [site.id, site]));
      if (!siteIds.every((id) => sitesById.has(id))) throw AppError.notFound('No encontramos alguna de las obras.');

      // BR-03 under concurrency: lock the pay lines before reading their days. Two saves touching
      // the same person — say Normis on two sites in two tabs — then run one after the other, and
      // the second sees what the first wrote. Ordered by id so two batches never wait on each
      // other in opposite orders.
      const payLineIds = [...new Set(changes.map((change) => change.payLineId))].sort();
      const locked = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT "id" FROM "pay_lines" WHERE "id" = ANY(${payLineIds}::uuid[]) ORDER BY "id" FOR UPDATE`;
      if (locked.length !== payLineIds.length) {
        throw AppError.notFound('No encontramos alguna de las líneas de pago.');
      }

      const existing = await tx.attendance.findMany({
        where: { payLineId: { in: payLineIds }, date: { in: [...new Set(changes.map((c) => asDate(c.date)))] } },
      });
      const asEntry = (day: { payLineId: string; date: Date; siteId: string; value: Prisma.Decimal }): DayEntry => ({
        payLineId: day.payLineId,
        date: isoDay(day.date),
        siteId: day.siteId,
        value: Number(day.value),
      });

      const violations = findDayLimitViolations(existing.map(asEntry), changes);
      if (violations.length > 0) {
        const names = await tx.payLine.findMany({
          where: { id: { in: violations.map((violation) => violation.payLineId) } },
          select: { id: true, position: true, worker: { select: { fullName: true } } },
        });
        const byId = new Map(names.map((line) => [line.id, line]));
        const details = violations.map((violation) => ({
          ...violation,
          workerName: byId.get(violation.payLineId)?.worker.fullName ?? null,
          position: byId.get(violation.payLineId)?.position ?? null,
        }));
        const first = details[0]!;
        throw AppError.unprocessable(
          'day_value_exceeded',
          `${first.workerName ?? 'Una persona'} sumaría ${first.total} días el ${first.date} entre sus obras; ` +
            'el máximo es 1 (BR-03).',
          details,
        );
      }

      const late = isLate(week.cutoffAt, context.now);
      const recorded = new Map(existing.map((day) => [`${day.payLineId}|${isoDay(day.date)}|${day.siteId}`, day]));
      // The last change to a cell wins, as in the BR-03 check.
      const finalChanges = new Map<string, AttendanceChange>();
      for (const change of changes) finalChanges.set(`${change.payLineId}|${change.date}|${change.siteId}`, change);

      const audits: AuditEntry[] = [];
      let unchanged = 0;
      for (const [key, change] of finalChanges) {
        const before = recorded.get(key);
        const overtimeCents = change.overtimeCents ?? before?.overtimeCents ?? 0;
        if (before && Number(before.value) === change.value && before.overtimeCents === overtimeCents) {
          unchanged += 1;
          continue;
        }

        // Normis typing in a paper site's days is still the paper record (spec: source = paper).
        const source = sitesById.get(change.siteId)!.signatureCapture ? ('manual' as const) : ('paper' as const);
        const row = await tx.attendance.upsert({
          where: {
            payLineId_date_siteId: { payLineId: change.payLineId, date: asDate(change.date), siteId: change.siteId },
          },
          // Once late, a day stays late: correcting it on time does not undo that it first came in after the cutoff.
          update: { value: change.value, overtimeCents, source, isLate: (before?.isLate ?? false) || late },
          create: {
            weekId,
            payLineId: change.payLineId,
            date: asDate(change.date),
            siteId: change.siteId,
            value: change.value,
            overtimeCents,
            source,
            isLate: late,
          },
        });

        audits.push({
          tableName: 'attendance',
          recordId: row.id,
          action: before ? 'update' : 'create',
          before: before ? { value: Number(before.value), overtimeCents: before.overtimeCents } : null,
          after: { date: change.date, siteId: change.siteId, value: change.value, overtimeCents, late },
          reason: 'Captura en la matriz de asistencia',
          userId: context.userId,
        });
      }

      await writeAuditLogs(tx, audits);
      return { saved: audits.length, unchanged, late };
    },
    { timeout: TRANSACTION_TIMEOUT_MS },
  );
}
