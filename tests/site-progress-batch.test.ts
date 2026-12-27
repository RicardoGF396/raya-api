import { describe, expect, it, vi } from 'vitest';
import { Prisma } from '@prisma/client';

/**
 * The list of sites reads every site's people at once; each grid reads its own. Both must say the
 * same thing about a site, or Normis would see a site as done that its grid shows unfinished.
 * Fictional data only.
 */

const NORTH = '00000000-0000-4000-8000-0000000000c1';
const SOUTH = '00000000-0000-4000-8000-0000000000c2';
const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const paper = (iso: string, siteId: string, value = 1) => ({
  date: day(iso),
  siteId,
  value: new Prisma.Decimal(value),
  overtimeCents: 0,
  source: 'paper',
  isLate: false,
});
const punch = (id: string, iso: string, siteId: string, type: 'in' | 'out') => ({
  id,
  siteId,
  date: day(iso),
  type,
  serverTime: new Date(`${iso}T${type === 'in' ? '14' : '23'}:00:00Z`),
});
const payLine = (id: string, homeSiteId: string, extra: Record<string, unknown> = {}) => ({
  id,
  workerId: `w-${id}`,
  homeSiteId,
  position: 'Albañil',
  active: true,
  worker: { fullName: `Persona ${id}`, alias: null, active: true },
  transfers: [],
  attendance: [],
  punches: [],
  weeklyWages: [{ amountCents: 300_000 }],
  ...extra,
});

const PAY_LINES = [
  // Paper days at the north site, no wage: blocks the close (BR-06).
  payLine('a', NORTH, { weeklyWages: [], attendance: [paper('2026-12-21', NORTH)] }),
  // Moved north to south on Wednesday (BR-05), signed in at the south site and never out (BR-18).
  payLine('b', SOUTH, {
    transfers: [{ fromSiteId: NORTH, toSiteId: SOUTH, effectiveDate: day('2026-12-23') }],
    attendance: [paper('2026-12-21', NORTH), paper('2026-12-22', NORTH)],
    punches: [punch('b-in', '2026-12-23', SOUTH, 'in')],
  }),
  // Signed in and out at the south site on a day already full at the north one (BR-03).
  payLine('c', NORTH, {
    attendance: [paper('2026-12-21', NORTH)],
    punches: [punch('c-in', '2026-12-21', SOUTH, 'in'), punch('c-out', '2026-12-21', SOUTH, 'out')],
  }),
  // Given their baja with nothing recorded: on neither grid.
  payLine('d', NORTH, { active: false }),
];

const SITES = [
  { id: NORTH, name: 'Obra Norte', signatureCapture: false, supervisor: null },
  { id: SOUTH, name: 'Obra Sur', signatureCapture: true, supervisor: null },
];

const db = {
  week: {
    findUnique: vi.fn(async () => ({
      id: 'week',
      startsOn: day('2026-12-21'),
      cutoffAt: day('2026-12-25'),
      status: 'open',
    })),
  },
  site: {
    findUnique: vi.fn(async ({ where }: { where: { id: string } }) =>
      SITES.find((site) => site.id === where.id),
    ),
    findMany: vi.fn(async () => SITES),
  },
  payLine: { findMany: vi.fn(async () => PAY_LINES) },
  siteWeekReview: { findMany: vi.fn(async () => []) },
  attendance: { groupBy: vi.fn(async () => []) },
  punch: { groupBy: vi.fn(async () => []) },
  $disconnect: vi.fn(),
};
vi.mock('../src/db/prisma.js', () => ({ prisma: db }));

const { getAttendanceMatrix } = await import('../src/modules/attendance/attendance.service.js');
const { getSiteProgress, payLinesBySite } =
  await import('../src/modules/attendance/site-progress.service.js');
const { buildMatrixRows } = await import('../src/modules/attendance/attendance.service.js');
const { siteIssues } = await import('../src/modules/attendance/domain/site-progress.js');

describe('the list of sites and each site’s grid', () => {
  it('count the same people and the same pendings, site by site', async () => {
    const progress = await getSiteProgress('week');

    for (const site of SITES) {
      const matrix = await getAttendanceMatrix('week', site.id);
      const listed = progress.find((entry) => entry.site.id === site.id)!;
      expect({
        people: listed.people,
        openPunches: listed.openPunches,
        conflicts: listed.conflicts,
        missingWage: listed.missingWage,
      }).toEqual(siteIssues(matrix.rows));
    }

    // And the fixture means something: each pending shows up where it belongs.
    const north = progress.find((entry) => entry.site.id === NORTH)!;
    const south = progress.find((entry) => entry.site.id === SOUTH)!;
    expect(north).toMatchObject({ people: 3, missingWage: 1, status: 'issues' });
    expect(south).toMatchObject({ openPunches: 1, conflicts: 1, status: 'issues' });
  });

  it('reads everyone once for the whole week, not once per site', async () => {
    db.payLine.findMany.mockClear();
    await getSiteProgress('week');
    expect(db.payLine.findMany).toHaveBeenCalledOnce();
  });

  it('hands each site only its own people, and builds the same rows from them', () => {
    const dates = ['21', '22', '23', '24', '25', '26', '27'].map((d) => `2026-12-${d}`);
    const lines = PAY_LINES as unknown as Parameters<typeof buildMatrixRows>[0];
    const bySite = payLinesBySite(lines);

    for (const site of SITES) {
      expect(buildMatrixRows(bySite.get(site.id) ?? [], site.id, dates, new Map())).toEqual(
        buildMatrixRows(lines, site.id, dates, new Map()),
      );
    }
    // Moved from the north site and signed at the south one: on both lists. Only ever north: not south.
    expect(bySite.get(SOUTH)!.map((line) => line.id).sort()).toEqual(['b', 'c']);
    expect(bySite.get(NORTH)!.map((line) => line.id).sort()).toEqual(['a', 'b', 'c', 'd']);
  });
});
