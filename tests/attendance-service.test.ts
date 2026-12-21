import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Prisma } from '@prisma/client';

/**
 * What the attendance service decides — refuse, record, or leave alone — with the database
 * stubbed out the way the rest of the suite does it. The real-database race for BR-03 lives in
 * attendance-concurrency.test.ts.
 */

const calls: string[] = [];
const tx = {
  week: { findUnique: vi.fn(), createMany: vi.fn(), findUniqueOrThrow: vi.fn() },
  site: { findMany: vi.fn() },
  payLine: { findMany: vi.fn() },
  attendance: { findMany: vi.fn(), upsert: vi.fn(), createMany: vi.fn() },
  auditLog: { create: vi.fn(), createMany: vi.fn() },
  $queryRaw: vi.fn(),
  $executeRaw: vi.fn(),
};

vi.mock('../src/db/prisma.js', () => ({
  prisma: {
    $queryRaw: vi.fn(),
    $disconnect: vi.fn(),
    $transaction: vi.fn(async (callback: (client: typeof tx) => unknown) => callback(tx)),
  },
}));

const { openWeek, saveAttendance } = await import('../src/modules/attendance/attendance.service.js');

const WEEK_ID = '00000000-0000-4000-8000-000000000001';
const LINE = '00000000-0000-4000-8000-0000000000a1';
const SITE_A = '00000000-0000-4000-8000-0000000000b1';
const SITE_B = '00000000-0000-4000-8000-0000000000b2';
const MONDAY = new Date('2026-12-21T00:00:00.000Z');
const CUTOFF = new Date('2026-12-25T18:00:00.000Z'); // Friday noon in Mexico
const BEFORE_CUTOFF = new Date('2026-12-23T15:00:00.000Z');
const AFTER_CUTOFF = new Date('2026-12-26T15:00:00.000Z');

const openWeekRow = { id: WEEK_ID, startsOn: MONDAY, cutoffAt: CUTOFF, status: 'open' as const };
const recorded = (siteId: string, value: number, extra: Record<string, unknown> = {}) => ({
  id: `att-${siteId}`,
  payLineId: LINE,
  date: new Date('2026-12-22T00:00:00.000Z'),
  siteId,
  value: new Prisma.Decimal(value),
  overtimeCents: 0,
  isLate: false,
  ...extra,
});

beforeEach(() => {
  calls.length = 0;
  for (const model of Object.values(tx)) {
    if (typeof model === 'function') {
      vi.mocked(model).mockReset();
      continue;
    }
    for (const method of Object.values(model)) vi.mocked(method).mockReset();
  }

  tx.week.findUnique.mockResolvedValue(openWeekRow);
  tx.site.findMany.mockResolvedValue([
    { id: SITE_A, name: 'Obra A', signatureCapture: false, active: true },
    { id: SITE_B, name: 'Obra B', signatureCapture: true, active: true },
  ]);
  tx.$queryRaw.mockImplementation(async () => {
    calls.push('lock');
    return [{ id: LINE }];
  });
  tx.attendance.findMany.mockImplementation(async () => {
    calls.push('read');
    return [];
  });
  tx.attendance.upsert.mockImplementation(async ({ create }: { create: Record<string, unknown> }) => ({
    id: 'att-new',
    ...create,
  }));
  tx.payLine.findMany.mockResolvedValue([{ id: LINE, position: 'Albañil', worker: { fullName: 'Juan Prueba' } }]);
  tx.auditLog.createMany.mockResolvedValue({ count: 1 });
  tx.auditLog.create.mockResolvedValue({});
});

const change = (siteId: string, value: number, extra: Record<string, unknown> = {}) => ({
  payLineId: LINE,
  date: '2026-12-22',
  siteId,
  value,
  ...extra,
});

describe('saveAttendance', () => {
  it('records a change and its audit entry (BR-16)', async () => {
    const result = await saveAttendance(WEEK_ID, [change(SITE_A, 0)], { userId: 'u', now: BEFORE_CUTOFF });

    expect(result).toEqual({ saved: 1, unchanged: 0, late: false });
    expect(tx.auditLog.createMany).toHaveBeenCalledTimes(1);
    const [{ data }] = tx.auditLog.createMany.mock.calls[0] as [{ data: Array<Record<string, unknown>> }];
    expect(data[0]).toMatchObject({ tableName: 'attendance', action: 'create', userId: 'u' });
  });

  it('refuses a closed week (BR-09)', async () => {
    tx.week.findUnique.mockResolvedValue({ ...openWeekRow, status: 'closed' });
    await expect(saveAttendance(WEEK_ID, [change(SITE_A, 1)], { userId: 'u' })).rejects.toMatchObject({
      code: 'week_closed',
      status: 422,
    });
    expect(tx.attendance.upsert).not.toHaveBeenCalled();
  });

  it('refuses a date outside the week', async () => {
    await expect(
      saveAttendance(WEEK_ID, [{ ...change(SITE_A, 1), date: '2026-12-28' }], { userId: 'u' }),
    ).rejects.toMatchObject({ status: 400 });
  });

  it('refuses a value other than 1, 0.5 or 0 (BR-03)', async () => {
    await expect(saveAttendance(WEEK_ID, [change(SITE_A, 2)], { userId: 'u' })).rejects.toMatchObject({
      status: 400,
    });
  });

  it('refuses a second whole day at another site, naming the person (BR-03)', async () => {
    tx.attendance.findMany.mockResolvedValue([recorded(SITE_A, 1)]);

    const failure = saveAttendance(WEEK_ID, [change(SITE_B, 1)], { userId: 'u', now: BEFORE_CUTOFF });
    await expect(failure).rejects.toMatchObject({ code: 'day_value_exceeded', status: 422 });
    await expect(failure).rejects.toThrow(/Juan Prueba sumaría 2 días el 2026-12-22/);
    expect(tx.attendance.upsert).not.toHaveBeenCalled();
  });

  it('locks the pay lines before reading their days, so a concurrent save sees this one (BR-03)', async () => {
    await saveAttendance(WEEK_ID, [change(SITE_A, 1)], { userId: 'u', now: BEFORE_CUTOFF });
    expect(calls).toEqual(['lock', 'read']);
    const [sql] = tx.$queryRaw.mock.calls[0] as [TemplateStringsArray];
    expect(sql.join('?')).toMatch(/FOR UPDATE/);
  });

  it('marks what arrives after the cutoff as late (BR-07)', async () => {
    const result = await saveAttendance(WEEK_ID, [change(SITE_A, 1)], { userId: 'u', now: AFTER_CUTOFF });
    expect(result.late).toBe(true);
    expect(tx.attendance.upsert.mock.calls[0]![0]).toMatchObject({ create: { isLate: true } });
  });

  it('keeps a late day late when it is corrected on time', async () => {
    tx.attendance.findMany.mockResolvedValue([recorded(SITE_A, 1, { isLate: true })]);
    await saveAttendance(WEEK_ID, [change(SITE_A, 0.5)], { userId: 'u', now: BEFORE_CUTOFF });
    expect(tx.attendance.upsert.mock.calls[0]![0]).toMatchObject({ update: { isLate: true } });
  });

  it('skips a change that matches what is recorded, and writes no audit for it', async () => {
    tx.attendance.findMany.mockResolvedValue([recorded(SITE_A, 1)]);
    const result = await saveAttendance(WEEK_ID, [change(SITE_A, 1)], { userId: 'u', now: BEFORE_CUTOFF });
    expect(result).toEqual({ saved: 0, unchanged: 1, late: false });
    expect(tx.attendance.upsert).not.toHaveBeenCalled();
  });

  it('keeps the overtime already recorded when a change leaves it out', async () => {
    tx.attendance.findMany.mockResolvedValue([recorded(SITE_A, 1, { overtimeCents: 25_000 })]);
    await saveAttendance(WEEK_ID, [change(SITE_A, 0.5)], { userId: 'u', now: BEFORE_CUTOFF });
    expect(tx.attendance.upsert.mock.calls[0]![0]).toMatchObject({ update: { overtimeCents: 25_000 } });
  });

  it('records paper sites as paper and phone sites as manual corrections', async () => {
    await saveAttendance(
      WEEK_ID,
      [change(SITE_A, 0.5), { ...change(SITE_B, 0.5), date: '2026-12-23' }],
      { userId: 'u', now: BEFORE_CUTOFF },
    );
    const sources = tx.attendance.upsert.mock.calls.map((call) => (call[0] as { create: { source: string } }).create.source);
    expect(sources).toEqual(['paper', 'manual']);
  });
});

describe('openWeek', () => {
  it('writes the defaults only when it creates the week', async () => {
    tx.week.createMany.mockResolvedValue({ count: 1 });
    tx.week.findUniqueOrThrow.mockResolvedValue(openWeekRow);
    tx.site.findMany.mockResolvedValue([{ id: SITE_A }]);
    tx.payLine.findMany.mockResolvedValue([{ id: LINE, homeSiteId: SITE_A, transfers: [] }]);
    tx.attendance.createMany.mockImplementation(async ({ data }: { data: unknown[] }) => ({ count: data.length }));

    const result = await openWeek('2026-12-23', { userId: 'u' });

    expect(result).toMatchObject({ created: true, defaultDays: 7 });
    expect(result.week.startsOn).toBe('2026-12-21'); // Wednesday's week starts on Monday (BR-01)
    expect(tx.week.createMany.mock.calls[0]![0]).toMatchObject({
      data: [{ cutoffAt: CUTOFF }], // BR-07, noon in Mexico
      skipDuplicates: true,
    });
    const [{ data }] = tx.attendance.createMany.mock.calls[0] as [{ data: Array<{ value: number; source: string }> }];
    expect(data.map((day) => day.value)).toEqual([1, 1, 1, 1, 1, 0.5, 0]);
    expect(new Set(data.map((day) => day.source))).toEqual(new Set(['paper']));
  });

  it('changes nothing when the week is already open', async () => {
    tx.week.createMany.mockResolvedValue({ count: 0 });
    tx.week.findUniqueOrThrow.mockResolvedValue(openWeekRow);

    const result = await openWeek('2026-12-21', { userId: 'u' });

    expect(result).toMatchObject({ created: false, defaultDays: 0 });
    expect(tx.attendance.createMany).not.toHaveBeenCalled();
    expect(tx.auditLog.create).not.toHaveBeenCalled();
  });
});
