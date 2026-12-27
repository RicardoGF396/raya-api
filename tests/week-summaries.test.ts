import { describe, expect, it, vi } from 'vitest';

/**
 * The list of weeks (sprint 4): an open week is calculated, a closed one shows the totals saved at
 * closing (BR-09) without bringing its whole copy back. Mocked Prisma, fictional data only.
 */

const OPEN = '00000000-0000-4000-8000-000000000002';
const CLOSED = '00000000-0000-4000-8000-000000000001';
const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

const db = {
  week: {
    findMany: vi.fn(async () => [
      { id: OPEN, startsOn: day('2026-12-28'), cutoffAt: day('2027-01-01'), status: 'open', closure: null },
      {
        id: CLOSED,
        startsOn: day('2026-12-21'),
        cutoffAt: day('2026-12-25'),
        status: 'closed',
        closure: { closedAt: new Date('2026-12-28T15:00:00Z') },
      },
    ]),
    findUnique: vi.fn(async () => ({ id: OPEN, startsOn: day('2026-12-28') })),
  },
  $queryRaw: vi.fn(async () => [
    { weekId: CLOSED, people: 12, payrollCents: 3_600_000n, envelopesCents: 3_600_000n },
  ]),
  payLine: { findMany: vi.fn(async () => []) },
  expense: { findMany: vi.fn(async () => []) },
  agreement: { findMany: vi.fn(async () => []) },
  site: { findMany: vi.fn(async () => []) },
};
vi.mock('../src/db/prisma.js', () => ({ prisma: db }));

const { listWeekSummaries } = await import('../src/modules/payroll/payroll.service.js');

describe('the list of weeks', () => {
  it('shows a closed week’s saved totals and calculates the open one', async () => {
    const summaries = await listWeekSummaries();

    expect(summaries.map((summary) => summary.week.id)).toEqual([OPEN, CLOSED]);
    expect(summaries[0]).toMatchObject({ people: 0, payrollCents: 0, closedAt: null });
    expect(summaries[1]).toMatchObject({
      people: 12,
      payrollCents: 3_600_000,
      envelopesCents: 3_600_000,
      closedAt: '2026-12-28T15:00:00.000Z',
    });
    // Only the open week is calculated: one read of its pay lines, none for the closed week.
    expect(db.payLine.findMany).toHaveBeenCalledOnce();
  });

  it('never loads the saved copies themselves, only their totals', async () => {
    await listWeekSummaries();
    const args = db.week.findMany.mock.calls.at(-1) as unknown as [{ select: Record<string, unknown> }];
    expect(args[0].select.closure).toEqual({ select: { closedAt: true } });
  });
});
