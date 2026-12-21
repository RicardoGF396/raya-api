import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The rules the two write endpoints of sprint 2 enforce, with the database stubbed out the way the
 * rest of the suite does it. What is checked here is the decision — refuse, or record — not Prisma.
 */

const tx = {
  payLine: { findUnique: vi.fn(), update: vi.fn() },
  site: { findUnique: vi.fn() },
  week: { findUnique: vi.fn() },
  transfer: { create: vi.fn() },
  attendance: { updateMany: vi.fn() },
  weeklyWage: { findFirst: vi.fn(), create: vi.fn() },
  auditLog: { create: vi.fn() },
  $executeRaw: vi.fn(),
};

vi.mock('../src/db/prisma.js', () => ({
  prisma: {
    $queryRaw: vi.fn(),
    $disconnect: vi.fn(),
    $transaction: vi.fn(async (callback: (client: typeof tx) => unknown) => callback(tx)),
    site: { findUnique: vi.fn() },
    supervisor: { findUnique: vi.fn() },
    worker: { findUnique: vi.fn() },
  },
}));

const { createTransfer } = await import('../src/modules/people/transfers.service.js');
const { authorizeWeeklyWage } = await import('../src/modules/people/wages.service.js');

const CONTEXT = { userId: 'user-1' };
const MONDAY = new Date('2026-12-21T00:00:00.000Z');

const payLine = {
  id: 'pay-line-1',
  position: 'Albañil',
  homeSiteId: 'site-1',
  worker: { fullName: 'Juan Pérez' },
  homeSite: { id: 'site-1', name: 'Obra Uno' },
};

beforeEach(() => {
  for (const model of Object.values(tx)) {
    if (typeof model === 'function') {
      model.mockReset();
      continue;
    }
    for (const method of Object.values(model)) vi.mocked(method).mockReset();
  }

  tx.payLine.findUnique.mockResolvedValue(payLine);
  tx.site.findUnique.mockResolvedValue({ id: 'site-2', name: 'Obra Dos', active: true });
  tx.week.findUnique.mockResolvedValue({ id: 'week-1', startsOn: MONDAY, status: 'open' });
  tx.transfer.create.mockResolvedValue({ id: 'transfer-1' });
  tx.attendance.updateMany.mockResolvedValue({ count: 0 });
  tx.payLine.update.mockResolvedValue({});
  tx.weeklyWage.findFirst.mockResolvedValue(null);
  tx.weeklyWage.create.mockImplementation(({ data }: { data: Record<string, unknown> }) => ({
    id: 'wage-1',
    ...data,
  }));
  tx.auditLog.create.mockResolvedValue({});
});

describe('createTransfer', () => {
  const input = { payLineId: 'pay-line-1', toSiteId: 'site-2', effectiveDate: '2026-12-22' };

  it('records the move and points the pay line at the new site', async () => {
    const result = await createTransfer(input, CONTEXT);

    expect(result).toMatchObject({ fromSiteId: 'site-1', toSiteId: 'site-2', reassignedDays: 0 });
    expect(tx.payLine.update).toHaveBeenCalledWith({
      where: { id: 'pay-line-1' },
      data: { homeSiteId: 'site-2' },
    });
  });

  // BR-16: every write leaves its trail, in the same transaction.
  it('audits the move', async () => {
    await createTransfer(input, CONTEXT);
    expect(tx.auditLog.create).toHaveBeenCalledTimes(1);
  });

  it('refuses a site that is dada de baja', async () => {
    tx.site.findUnique.mockResolvedValue({ id: 'site-2', name: 'Obra Dos', active: false });
    await expect(createTransfer(input, CONTEXT)).rejects.toThrow(/dada de baja/);
  });

  // BR-09: a closed week is settled, and a move inside one would change what was already paid.
  it('refuses a closed week', async () => {
    tx.week.findUnique.mockResolvedValue({ id: 'week-1', startsOn: MONDAY, status: 'closed' });
    await expect(createTransfer(input, CONTEXT)).rejects.toMatchObject({ code: 'week_closed' });
  });

  it('refuses a week that was never opened', async () => {
    tx.week.findUnique.mockResolvedValue(null);
    await expect(createTransfer(input, CONTEXT)).rejects.toThrow(/Abre la semana/);
  });

  it('refuses moving somebody to the site they are already on', async () => {
    tx.site.findUnique.mockResolvedValue({ id: 'site-1', name: 'Obra Uno', active: true });
    await expect(
      createTransfer({ ...input, toSiteId: 'site-1' }, CONTEXT),
    ).rejects.toThrow(/ya está en/);
  });

  it('takes the days already captured with it', async () => {
    tx.attendance.updateMany.mockResolvedValue({ count: 3 });
    const result = await createTransfer(input, CONTEXT);

    expect(result.reassignedDays).toBe(3);
    // Only from the effective date onward: the earlier days stay with the old site (BR-05).
    expect(tx.attendance.updateMany).toHaveBeenCalledWith({
      where: {
        payLineId: 'pay-line-1',
        date: { gte: new Date('2026-12-22T00:00:00.000Z') },
        weekId: 'week-1',
      },
      data: { siteId: 'site-2' },
    });
  });
});

describe('authorizeWeeklyWage', () => {
  const input = {
    payLineId: 'pay-line-1',
    amountCents: 250000,
    effectiveWeekStart: '2026-12-21',
    authorizedBy: 'Normis',
  };

  it('stores the first authorization of a week as revision 1', async () => {
    const result = await authorizeWeeklyWage(input, CONTEXT);

    expect(result).toMatchObject({ revision: 1, amountCents: 250000, corrects: null });
  });

  // BR-06: a wage is never edited. A correction is the next revision, and it says what it replaced.
  it('stores a correction as the next revision and names the one it replaces', async () => {
    tx.weeklyWage.findFirst.mockResolvedValue({
      id: 'wage-0',
      revision: 1,
      amountCents: 240000,
      authorizedBy: 'Normis',
    });

    const result = await authorizeWeeklyWage(input, CONTEXT);

    expect(result.revision).toBe(2);
    expect(result.corrects).toMatchObject({ revision: 1, amountCents: 240000 });
    // The earlier row is untouched: nothing updates or deletes it.
    expect(tx.weeklyWage.create).toHaveBeenCalledOnce();
  });

  it('refuses a wage with nobody authorizing it', async () => {
    await expect(
      authorizeWeeklyWage({ ...input, authorizedBy: '   ' }, CONTEXT),
    ).rejects.toMatchObject({ code: 'wage_not_authorized' });
  });

  it('refuses a closed week', async () => {
    tx.week.findUnique.mockResolvedValue({ id: 'week-1', startsOn: MONDAY, status: 'closed' });
    await expect(authorizeWeeklyWage(input, CONTEXT)).rejects.toMatchObject({ code: 'week_closed' });
  });

  it('refuses a wage of zero', async () => {
    await expect(authorizeWeeklyWage({ ...input, amountCents: 0 }, CONTEXT)).rejects.toThrow(
      /mayor que cero/,
    );
  });

  // Re-authorizing the same figure is a double click, not a correction.
  it('refuses re-authorizing the same amount for the same week', async () => {
    tx.weeklyWage.findFirst.mockResolvedValue({
      id: 'wage-0',
      revision: 1,
      amountCents: 250000,
      authorizedBy: 'Normis',
    });
    await expect(authorizeWeeklyWage(input, CONTEXT)).rejects.toThrow(/ya tiene ese mismo sueldo/);
  });

  it('audits the authorization', async () => {
    await authorizeWeeklyWage(input, CONTEXT);
    expect(tx.auditLog.create).toHaveBeenCalledTimes(1);
  });
});
