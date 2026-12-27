import { prisma } from '../../db/prisma.js';
import { AppError } from '../../core/errors.js';
import { writeAuditLog } from '../../core/audit.js';
import { weekDates } from '../people/domain/site-by-day.js';
import { buildMatrixRows, loadMatrixPayLines, type MatrixPayLine } from './attendance.service.js';
import { lockOpenWeek } from './week-lock.js';
import {
  siteIssues,
  siteStatus,
  type SiteIssues,
  type SiteProgressStatus,
} from './domain/site-progress.js';

/**
 * Attendance site by site: which of the week's sites still need someone to look at them, and the
 * mark that says one was checked. Normis goes through 30-odd sites a week; this is her list.
 */

export interface SiteProgress extends SiteIssues {
  site: {
    id: string;
    name: string;
    signatureCapture: boolean;
    supervisor: { id: string; name: string } | null;
  };
  status: SiteProgressStatus;
  /// When it was marked as reviewed, if that mark still holds.
  reviewedAt: string | null;
}

const isoDay = (date: Date) => date.toISOString().slice(0, 10);
const asDate = (isoDate: string) => new Date(`${isoDate}T00:00:00.000Z`);
/// The list never shows where else someone worked, so the other sites' names are not read.
const NO_NAMES: ReadonlyMap<string, string> = new Map();

/**
 * The pay lines that can have a row on each site: placed there (home site or a transfer) or with
 * a day or a signature there. `buildMatrixRows` drops every other line, so handing each site only
 * its own keeps the result and spares going through every line of the week once per site.
 */
export function payLinesBySite(payLines: readonly MatrixPayLine[]): Map<string, MatrixPayLine[]> {
  const bySite = new Map<string, MatrixPayLine[]>();
  for (const payLine of payLines) {
    const touched = new Set<string>();
    if (payLine.homeSiteId) touched.add(payLine.homeSiteId);
    for (const transfer of payLine.transfers) {
      touched.add(transfer.toSiteId);
      if (transfer.fromSiteId) touched.add(transfer.fromSiteId);
    }
    for (const day of payLine.attendance) touched.add(day.siteId);
    for (const punch of payLine.punches) touched.add(punch.siteId);
    for (const siteId of touched) {
      const lines = bySite.get(siteId);
      if (lines) lines.push(payLine);
      else bySite.set(siteId, [payLine]);
    }
  }
  return bySite;
}

export async function getSiteProgress(
  weekId: string,
  supervisorId?: string,
): Promise<SiteProgress[]> {
  const week = await prisma.week.findUnique({ where: { id: weekId } });
  if (!week) throw AppError.notFound('No encontramos esa semana.');
  const dates = weekDates(isoDay(week.startsOn));
  const from = asDate(dates[0]!);
  const to = asDate(dates[6]!);

  const sites = await prisma.site.findMany({
    where: { active: true, ...(supervisorId ? { supervisorId } : {}) },
    include: { supervisor: { select: { id: true, name: true } } },
    orderBy: { name: 'asc' },
  });
  const siteIds = sites.map((site) => site.id);

  // Every site's people in one read, beside the reviews and the last thing that happened in each
  // site's week (a day saved, or a signature taken): a handful of queries for the whole week.
  const [payLines, reviews, lastDays, lastPunches] = await Promise.all([
    loadMatrixPayLines(week, siteIds),
    prisma.siteWeekReview.findMany({ where: { weekId, siteId: { in: siteIds } } }),
    prisma.attendance.groupBy({
      by: ['siteId'],
      where: { weekId, siteId: { in: siteIds } },
      _max: { updatedAt: true },
    }),
    prisma.punch.groupBy({
      by: ['siteId'],
      where: { siteId: { in: siteIds }, date: { gte: from, lte: to } },
      _max: { createdAt: true },
    }),
  ]);
  const reviewOf = new Map(reviews.map((review) => [review.siteId, review.reviewedAt]));
  const lastChange = new Map<string, Date>();
  for (const day of lastDays)
    if (day._max.updatedAt) lastChange.set(day.siteId, day._max.updatedAt);
  for (const punch of lastPunches) {
    const at = punch._max.createdAt;
    const known = lastChange.get(punch.siteId);
    if (at && (!known || at > known)) lastChange.set(punch.siteId, at);
  }

  const linesOf = payLinesBySite(payLines);
  return sites.map((site) => {
    const issues = siteIssues(buildMatrixRows(linesOf.get(site.id) ?? [], site.id, dates, NO_NAMES));
    const reviewedAt = reviewOf.get(site.id) ?? null;
    const { status, reviewCurrent } = siteStatus(
      issues,
      reviewedAt,
      lastChange.get(site.id) ?? null,
    );
    return {
      site: {
        id: site.id,
        name: site.name,
        signatureCapture: site.signatureCapture,
        supervisor: site.supervisor,
      },
      ...issues,
      status,
      reviewedAt: reviewCurrent && reviewedAt ? reviewedAt.toISOString() : null,
    };
  });
}

/// Marks a site's week as checked. Doing it again moves the mark to now. A closed week refuses it (BR-09).
export async function markSiteReviewed(
  weekId: string,
  siteId: string,
  context: { userId: string | null; now?: Date },
): Promise<{ reviewedAt: string }> {
  const now = context.now ?? new Date();
  return prisma.$transaction(async (tx) => {
    await lockOpenWeek(tx, weekId);
    const site = await tx.site.findUnique({ where: { id: siteId }, select: { id: true } });
    if (!site) throw AppError.notFound('No encontramos esa obra.');

    const before = await tx.siteWeekReview.findUnique({
      where: { weekId_siteId: { weekId, siteId } },
    });
    const review = await tx.siteWeekReview.upsert({
      where: { weekId_siteId: { weekId, siteId } },
      create: { weekId, siteId, reviewedAt: now, reviewedBy: context.userId },
      update: { reviewedAt: now, reviewedBy: context.userId },
    });
    await writeAuditLog(tx, {
      tableName: 'site_week_reviews',
      recordId: `${weekId}:${siteId}`,
      action: before ? 'update' : 'create',
      before: before ? { reviewedAt: before.reviewedAt.toISOString() } : null,
      after: { reviewedAt: review.reviewedAt.toISOString() },
      reason: null,
      userId: context.userId,
    });
    return { reviewedAt: review.reviewedAt.toISOString() };
  });
}

/// Takes the mark back: the site returns to the list. Nothing else changes.
export async function unmarkSiteReviewed(
  weekId: string,
  siteId: string,
  context: { userId: string | null },
): Promise<void> {
  await prisma.$transaction(async (tx) => {
    await lockOpenWeek(tx, weekId);
    const before = await tx.siteWeekReview.findUnique({
      where: { weekId_siteId: { weekId, siteId } },
    });
    if (!before) return;
    await tx.siteWeekReview.delete({ where: { weekId_siteId: { weekId, siteId } } });
    await writeAuditLog(tx, {
      tableName: 'site_week_reviews',
      recordId: `${weekId}:${siteId}`,
      action: 'delete',
      before: { reviewedAt: before.reviewedAt.toISOString() },
      after: null,
      reason: null,
      userId: context.userId,
    });
  });
}
