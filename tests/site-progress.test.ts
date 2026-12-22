import { beforeEach, describe, expect, it, vi } from 'vitest';
import { siteIssues, siteStatus } from '../src/modules/attendance/domain/site-progress.js';

/// Attendance site by site: what is left to check. Fictional data only.

const cell = (
  overrides: Partial<{ punchIn: unknown; punchOut: unknown; conflict: boolean }> = {},
) => ({
  punchIn: null,
  punchOut: null,
  conflict: false,
  ...overrides,
});
const row = (cells = [cell()], weeklyWageCents: number | null = 250_000, active = true) => ({
  active,
  weeklyWageCents,
  cells,
});

describe('what is left on a site', () => {
  it('counts open signatures (BR-18), conflicts (BR-03) and active people without a wage (BR-06)', () => {
    const issues = siteIssues([
      row([cell({ punchIn: {} }), cell({ punchIn: {}, punchOut: {} })]),
      row([cell({ punchIn: {}, punchOut: {}, conflict: true })], null),
      row([cell()], null, false),
    ]);
    expect(issues).toEqual({ people: 3, openPunches: 1, conflicts: 1, missingWage: 1 });
  });
});

describe('a review', () => {
  const clean = { people: 4, openPunches: 0, conflicts: 0, missingWage: 0 };
  const reviewed = new Date('2026-12-23T18:00:00Z');

  it('holds while nothing in the site changed afterwards', () => {
    expect(siteStatus(clean, reviewed, new Date('2026-12-23T17:00:00Z')).status).toBe('reviewed');
    expect(siteStatus(clean, reviewed, null).status).toBe('reviewed');
  });

  it('stops counting once a day is saved or a signature taken after it', () => {
    expect(siteStatus(clean, reviewed, new Date('2026-12-23T18:00:01Z'))).toEqual({
      status: 'unreviewed',
      reviewCurrent: false,
    });
  });

  it('never hides an open issue, reviewed or not', () => {
    expect(siteStatus({ ...clean, openPunches: 2 }, reviewed, null).status).toBe('issues');
    expect(siteStatus({ ...clean, missingWage: 1 }, null, null).status).toBe('issues');
  });
});

// ------------------------------------------------------------------ the mark, against a mocked Prisma

const db = {
  week: { findUnique: vi.fn() },
  site: { findUnique: vi.fn() },
  siteWeekReview: { findUnique: vi.fn(), upsert: vi.fn(), delete: vi.fn() },
  auditLog: { create: vi.fn() },
  $executeRaw: vi.fn(async () => 1),
  $disconnect: vi.fn(),
  $transaction: vi.fn(async (callback: (client: unknown) => unknown) => callback(db)),
};
vi.mock('../src/db/prisma.js', () => ({ prisma: db }));

const { markSiteReviewed, unmarkSiteReviewed } =
  await import('../src/modules/attendance/site-progress.service.js');

beforeEach(() => {
  for (const fn of [
    db.week.findUnique,
    db.site.findUnique,
    db.siteWeekReview.findUnique,
    db.siteWeekReview.upsert,
    db.siteWeekReview.delete,
    db.auditLog.create,
  ]) {
    fn.mockReset();
  }
});

describe('marking a site as reviewed', () => {
  const now = new Date('2026-12-23T18:00:00Z');

  it('records who and when, in the history (BR-16)', async () => {
    db.week.findUnique.mockResolvedValue({ status: 'open' });
    db.site.findUnique.mockResolvedValue({ id: 'site-1' });
    db.siteWeekReview.findUnique.mockResolvedValue(null);
    db.siteWeekReview.upsert.mockResolvedValue({ reviewedAt: now });

    const result = await markSiteReviewed('week-1', 'site-1', { userId: 'user-1', now });

    expect(result).toEqual({ reviewedAt: now.toISOString() });
    expect(db.siteWeekReview.upsert.mock.calls[0]![0].create).toEqual({
      weekId: 'week-1',
      siteId: 'site-1',
      reviewedAt: now,
      reviewedBy: 'user-1',
    });
    expect(db.auditLog.create).toHaveBeenCalledOnce();
  });

  it('refuses a closed week (BR-09)', async () => {
    db.week.findUnique.mockResolvedValue({ status: 'closed' });
    await expect(
      markSiteReviewed('week-1', 'site-1', { userId: 'user-1', now }),
    ).rejects.toMatchObject({
      status: 422,
    });
    expect(db.siteWeekReview.upsert).not.toHaveBeenCalled();
  });

  it('takes the mark back, and does nothing when there was none', async () => {
    db.week.findUnique.mockResolvedValue({ status: 'open' });
    db.siteWeekReview.findUnique
      .mockResolvedValueOnce({ reviewedAt: now })
      .mockResolvedValueOnce(null);

    await unmarkSiteReviewed('week-1', 'site-1', { userId: 'user-1' });
    await unmarkSiteReviewed('week-1', 'site-1', { userId: 'user-1' });

    expect(db.siteWeekReview.delete).toHaveBeenCalledOnce();
    expect(db.auditLog.create).toHaveBeenCalledOnce();
  });
});
