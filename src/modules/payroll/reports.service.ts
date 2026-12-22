import { prisma } from '../../db/prisma.js';
import { weekDates } from '../people/domain/site-by-day.js';
import { BUSINESS_TIME_ZONE, businessClock } from '../attendance/domain/cutoff.js';
import { envelopeReport, supervisorSummaries } from './domain/reports.js';
import { getWeekPayroll, type PayrollView } from './payroll.service.js';

/**
 * The data behind each printed report of a week (sprint 6). Money always comes from the payroll —
 * the saved closure for a closed week — so a report cannot disagree with the Semanas screen.
 * What the payroll does not keep (each day's value, the punch times, the expenses one by one) is
 * read from the tables, which a closed week no longer lets anyone change (BR-09).
 */

export const REPORT_TYPES = ['summary', 'site-payroll', 'envelopes', 'attendance'] as const;
export type ReportType = (typeof REPORT_TYPES)[number];

const isoDay = (date: Date) => date.toISOString().slice(0, 10);
const CASH = ['cash_reimbursement', 'fuel_voucher'] as const;

function header(view: PayrollView, now: Date) {
  return {
    week: view.week,
    source: view.source,
    closedAt: view.closedAt,
    generatedAt: now.toISOString(),
  };
}

/// Monday to Saturday: the columns of the paper sheets. Sunday is not worked.
const workDates = (weekStart: string) => weekDates(weekStart).slice(0, 6);

export async function getWeekReport(weekId: string, type: ReportType, now = new Date()) {
  const view = await getWeekPayroll(weekId);
  switch (type) {
    case 'summary':
      return { type, ...header(view, now), ...(await summary(weekId, view)) };
    case 'site-payroll':
      return {
        type,
        ...header(view, now),
        dates: workDates(view.week.startsOn),
        sites: await sitePayroll(weekId, view),
      };
    case 'envelopes':
      return { type, ...header(view, now), ...(await envelopes(weekId, view)) };
    case 'attendance':
      return {
        type,
        ...header(view, now),
        dates: workDates(view.week.startsOn),
        sites: await attendance(weekId, view),
      };
  }
}

async function summary(weekId: string, view: PayrollView) {
  const agreements = await prisma.agreement.findMany({
    where: { weekId, cancelledAt: null },
    include: { supervisor: { select: { name: true } } },
    orderBy: { createdAt: 'asc' },
  });
  return supervisorSummaries(
    view.sites,
    agreements.map((agreement) => ({
      agreementId: agreement.id,
      supervisorId: agreement.supervisorId,
      supervisorName: agreement.supervisor.name,
      description: agreement.description,
      beneficiary: agreement.beneficiary,
      amountCents: agreement.amountCents,
      status: agreement.status,
    })),
  );
}

async function envelopes(weekId: string, view: PayrollView) {
  const days = await prisma.attendance.findMany({
    where: { weekId, value: { gt: 0 } },
    select: { date: true, siteId: true, payLine: { select: { workerId: true } } },
    orderBy: { date: 'asc' },
  });
  // Ascending, so the last write per worker is the last day they worked.
  const lastSite = new Map(days.map((day) => [day.payLine.workerId, day.siteId]));
  const cashExpenses = await prisma.expense.findMany({
    where: { weekId, cancelledAt: null, paymentMethod: { in: [...CASH] } },
    select: { paidBy: true, siteId: true, amountCents: true },
  });
  const report = envelopeReport(view.people, lastSite, cashExpenses);
  const siteNames = await namesOf(view);
  return {
    ...report,
    envelopes: report.envelopes.map((envelope) => ({
      ...envelope,
      siteName: envelope.siteId ? (siteNames.get(envelope.siteId) ?? null) : null,
    })),
    payrollCashToWithdrawCents: view.totals.cashToWithdrawCents,
  };
}

async function namesOf(view: PayrollView) {
  const fromPayroll = view.sites.flatMap((site) =>
    site.siteId && site.siteName ? [[site.siteId, site.siteName] as const] : [],
  );
  const all = await prisma.site.findMany({ select: { id: true, name: true } });
  return new Map([...all.map((site) => [site.id, site.name] as const), ...fromPayroll]);
}

async function sitePayroll(weekId: string, view: PayrollView) {
  const dates = workDates(view.week.startsOn);
  const days = await prisma.attendance.findMany({
    where: { weekId },
    select: { payLineId: true, siteId: true, date: true, value: true },
  });
  const valueOf = new Map(
    days.map((day) => [`${day.payLineId}|${day.siteId}|${isoDay(day.date)}`, Number(day.value)]),
  );
  const expenses = await prisma.expense.findMany({
    where: { weekId, cancelledAt: null },
    select: {
      siteId: true,
      referenceNumber: true,
      category: true,
      description: true,
      amountCents: true,
      paymentMethod: true,
    },
    orderBy: { referenceNumber: 'asc' },
  });

  return view.sites.map((site) => ({
    siteId: site.siteId,
    siteName: site.siteName,
    supervisorName: site.supervisorName,
    rows: view.people.flatMap((person) =>
      person.lines.flatMap((line) =>
        line.sites
          .filter((share) => share.siteId === site.siteId)
          .map((share) => ({
            workerName: person.workerName,
            alias: person.alias,
            position: line.position,
            days: dates.map(
              (date) => valueOf.get(`${line.payLineId}|${site.siteId}|${date}`) ?? null,
            ),
            totalDays: share.days,
            weeklyWageCents: line.weeklyWageCents,
            wageCents: share.wageCents,
            overtimeCents: share.overtimeCents,
            payItemsCents: share.payItemsCents,
            adjustmentsCents: share.adjustmentsCents,
            totalCents: share.totalCents,
          })),
      ),
    ),
    expenses: expenses
      .filter((expense) => expense.siteId === site.siteId)
      .map(({ siteId: _siteId, ...expense }) => expense),
    payrollCents: site.payrollCents,
    expensesCents: site.expensesCents,
    costCents: site.costCents,
  }));
}

async function attendance(weekId: string, view: PayrollView) {
  const dates = workDates(view.week.startsOn);
  const first = new Date(`${dates[0]}T00:00:00.000Z`);
  const last = new Date(`${weekDates(view.week.startsOn)[6]}T00:00:00.000Z`);
  const [days, punches, transfers] = await Promise.all([
    prisma.attendance.findMany({
      where: { weekId },
      select: {
        payLineId: true,
        siteId: true,
        date: true,
        value: true,
        source: true,
        payLine: {
          select: { position: true, worker: { select: { fullName: true, alias: true } } },
        },
      },
    }),
    prisma.punch.findMany({
      where: { date: { gte: first, lte: last } },
      select: { payLineId: true, siteId: true, date: true, type: true, serverTime: true },
      orderBy: { serverTime: 'asc' },
    }),
    prisma.transfer.findMany({
      where: { effectiveDate: { gte: first, lte: last } },
      select: {
        effectiveDate: true,
        reason: true,
        fromSite: { select: { name: true } },
        toSite: { select: { id: true, name: true } },
        fromSiteId: true,
        payLine: { select: { position: true, worker: { select: { fullName: true } } } },
      },
      orderBy: { effectiveDate: 'asc' },
    }),
  ]);

  // The time on the wall clock where the punch happened (sprint 3B keeps the server's clock).
  const timeFormat = new Intl.DateTimeFormat('es-MX', {
    timeZone: BUSINESS_TIME_ZONE,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
  const clock = (instant: Date) => timeFormat.format(instant);
  const punchAt = new Map<string, { in: string | null; out: string | null }>();
  for (const punch of punches) {
    const key = `${punch.payLineId}|${punch.siteId}|${businessClock(punch.serverTime).date}`;
    const found = punchAt.get(key) ?? { in: null, out: null };
    if (punch.type === 'in' && found.in === null) found.in = clock(punch.serverTime);
    if (punch.type === 'out') found.out = clock(punch.serverTime);
    punchAt.set(key, found);
  }

  const dayAt = new Map(
    days.map((day) => [`${day.payLineId}|${day.siteId}|${isoDay(day.date)}`, day]),
  );

  const siteIds = new Set<string>([
    ...days.map((day) => day.siteId),
    ...punches.map((punch) => punch.siteId),
  ]);
  const names = await namesOf(view);
  const supervisorOf = new Map(view.sites.map((site) => [site.siteId, site.supervisorName]));
  const sites = await prisma.site.findMany({
    where: { id: { in: [...siteIds] } },
    select: { id: true, name: true, supervisor: { select: { name: true } } },
    orderBy: { name: 'asc' },
  });

  return sites.map((site) => {
    const lines = new Map<string, { workerName: string; alias: string | null; position: string }>();
    for (const day of days.filter((candidate) => candidate.siteId === site.id)) {
      lines.set(day.payLineId, {
        workerName: day.payLine.worker.fullName,
        alias: day.payLine.worker.alias,
        position: day.payLine.position,
      });
    }
    const rows = [...lines.entries()]
      .map(([payLineId, line]) => ({
        ...line,
        days: dates.map((date) => {
          const day = dayAt.get(`${payLineId}|${site.id}|${date}`);
          const punch = punchAt.get(`${payLineId}|${site.id}|${date}`);
          return {
            value: day ? Number(day.value) : null,
            punchIn: punch?.in ?? null,
            punchOut: punch?.out ?? null,
            signed: day?.source === 'signature',
          };
        }),
        totalDays: days
          .filter((candidate) => candidate.payLineId === payLineId && candidate.siteId === site.id)
          .reduce((total, candidate) => total + Number(candidate.value), 0),
      }))
      .sort((a, b) => a.workerName.localeCompare(b.workerName, 'es'));

    return {
      siteId: site.id,
      siteName: names.get(site.id) ?? site.name,
      supervisorName: site.supervisor?.name ?? supervisorOf.get(site.id) ?? null,
      rows,
      transfers: transfers
        .filter((transfer) => transfer.toSite.id === site.id || transfer.fromSiteId === site.id)
        .map((transfer) => ({
          date: isoDay(transfer.effectiveDate),
          workerName: transfer.payLine.worker.fullName,
          position: transfer.payLine.position,
          fromSiteName: transfer.fromSite?.name ?? null,
          toSiteName: transfer.toSite.name,
          reason: transfer.reason,
        })),
    };
  });
}
