import { describe, expect, it, vi } from 'vitest';
import { Prisma } from '@prisma/client';

/// Sprint 3B: what the matrix tells Normis about a day built from signatures.

const db = {
  week: { findUnique: vi.fn() },
  site: { findUnique: vi.fn(), findMany: vi.fn() },
  payLine: { findMany: vi.fn() },
  $disconnect: vi.fn(),
};
vi.mock('../src/db/prisma.js', () => ({ prisma: db }));

const { getAttendanceMatrix } = await import('../src/modules/attendance/attendance.service.js');

const SITE = '00000000-0000-4000-8000-0000000000b1';
const ELSEWHERE = '00000000-0000-4000-8000-0000000000b2';
const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

const payLine = (id: string, homeSiteId: string, extra: Record<string, unknown>) => ({
  id,
  workerId: `w-${id}`,
  homeSiteId,
  position: 'Albañil',
  active: true,
  worker: { fullName: `Persona ${id}`, alias: null, active: true },
  transfers: [],
  attendance: [],
  punches: [],
  weeklyWages: [],
  ...extra,
});

describe('the matrix at a site that captures on the phone', () => {
  it('shows signatures, a day left in conflict, somebody added on site and a punch at night', async () => {
    db.week.findUnique.mockResolvedValue({ id: 'week', startsOn: day('2026-12-21'), cutoffAt: new Date('2026-12-25T18:00:00Z'), status: 'open' });
    db.site.findUnique.mockResolvedValue({ id: SITE, name: 'Obra Uno', signatureCapture: true });
    db.site.findMany.mockResolvedValue([{ id: ELSEWHERE, name: 'Obra Dos' }]);
    db.payLine.findMany.mockResolvedValue([
      // Signed in and out here, but a paper day elsewhere already fills Monday: conflict.
      payLine('a', SITE, {
        attendance: [{ date: day('2026-12-21'), siteId: ELSEWHERE, value: new Prisma.Decimal(1), overtimeCents: 0, source: 'paper', isLate: false }],
        punches: [
          { id: 'in-a', siteId: SITE, date: day('2026-12-21'), type: 'in', serverTime: new Date('2026-12-21T14:00:00Z') },
          { id: 'out-a', siteId: SITE, date: day('2026-12-21'), type: 'out', serverTime: new Date('2026-12-21T23:00:00Z') },
        ],
      }),
      // Belongs to the other site, signed in here at 5:30 and never out.
      payLine('b', ELSEWHERE, {
        punches: [{ id: 'in-b', siteId: SITE, date: day('2026-12-22'), type: 'in', serverTime: new Date('2026-12-22T11:30:00Z') }],
      }),
    ]);

    const matrix = await getAttendanceMatrix('week', SITE);
    const a = matrix.rows.find((row) => row.payLineId === 'a')!.cells[0]!;
    const b = matrix.rows.find((row) => row.payLineId === 'b')!.cells[1]!;

    expect(a).toMatchObject({ value: null, conflict: true, addedOnSite: false, punchIn: { id: 'in-a', outsideHours: false } });
    expect(a.punchOut?.id).toBe('out-a');
    // Pending (BR-18): in without out. Added from the search, and at night.
    expect(b).toMatchObject({ value: null, conflict: false, addedOnSite: true, punchOut: null, punchIn: { id: 'in-b', outsideHours: true } });
  });
});

describe('what each site of the matrix pays (BR-02)', () => {
  it('splits the week exactly as the payroll does, so the sites never drift a cent', async () => {
    // $1,000 a week: ½ day at A, ½ at B, 2 at C. Rounded site by site: $90.91 + $90.91 + $363.64 =
    // $545.46. The payroll pays $545.45 once, and the sites must add up to that.
    const A = SITE;
    const B = ELSEWHERE;
    const C = '00000000-0000-4000-8000-0000000000b3';
    const attendance = [
      {
        date: day('2026-12-21'),
        siteId: A,
        value: new Prisma.Decimal(0.5),
        overtimeCents: 0,
        source: 'paper',
        isLate: false,
      },
      {
        date: day('2026-12-22'),
        siteId: B,
        value: new Prisma.Decimal(0.5),
        overtimeCents: 0,
        source: 'paper',
        isLate: false,
      },
      {
        date: day('2026-12-23'),
        siteId: C,
        value: new Prisma.Decimal(1),
        overtimeCents: 0,
        source: 'paper',
        isLate: false,
      },
      {
        date: day('2026-12-24'),
        siteId: C,
        value: new Prisma.Decimal(1),
        overtimeCents: 0,
        source: 'paper',
        isLate: false,
      },
    ];
    db.week.findUnique.mockResolvedValue({
      id: 'week',
      startsOn: day('2026-12-21'),
      cutoffAt: new Date('2026-12-25T18:00:00Z'),
      status: 'open',
    });
    db.site.findMany.mockResolvedValue([
      { id: A, name: 'Obra Uno' },
      { id: B, name: 'Obra Dos' },
      { id: C, name: 'Obra Tres' },
    ]);
    db.payLine.findMany.mockResolvedValue([
      payLine('a', A, { attendance, weeklyWages: [{ amountCents: 100_000, revision: 1 }] }),
    ]);

    let total = 0;
    for (const siteId of [A, B, C]) {
      db.site.findUnique.mockResolvedValue({ id: siteId, name: 'Obra', signatureCapture: false });
      const matrix = await getAttendanceMatrix('week', siteId);
      total += matrix.rows[0]!.payCents!;
    }
    expect(total).toBe(54_545);
  });
});
