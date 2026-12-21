import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Closing a week and Monday's Saturday list (sprint 4), against a mocked Prisma. One object plays
 * both the client and the transaction, so the order of calls across them can be checked.
 */

const calls: string[] = [];
const db = {
  week: { findUnique: vi.fn(), update: vi.fn() },
  payLine: { findMany: vi.fn() },
  expense: { findMany: vi.fn(), aggregate: vi.fn() },
  agreement: { findMany: vi.fn(), aggregate: vi.fn() },
  site: { findMany: vi.fn() },
  punch: { findMany: vi.fn() },
  attendance: { findMany: vi.fn() },
  weekClosure: { create: vi.fn() },
  adjustment: { findMany: vi.fn(), create: vi.fn(), delete: vi.fn() },
  auditLog: { create: vi.fn() },
  $executeRaw: vi.fn(),
  $queryRaw: vi.fn(),
  $disconnect: vi.fn(),
  $transaction: vi.fn(async (callback: (client: unknown) => unknown) => callback(db)),
};
vi.mock('../src/db/prisma.js', () => ({ prisma: db }));

const openWeek = vi.fn();
vi.mock('../src/modules/attendance/attendance.service.js', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  openWeek,
}));

const { closeWeek, checkWeekClose } = await import('../src/modules/payroll/closing.service.js');
const { confirmSaturday, getSaturdayList } =
  await import('../src/modules/payroll/saturday.service.js');

// Fictional data only.
const WEEK = '00000000-0000-4000-8000-000000000001';
const NEXT = '00000000-0000-4000-8000-000000000002';
const LINE = '00000000-0000-4000-8000-0000000000a1';
const SITE = '00000000-0000-4000-8000-0000000000b1';
const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const AFTER_CUTOFF = new Date('2026-12-26T12:00:00Z');

const openRow = {
  id: WEEK,
  startsOn: day('2026-12-21'),
  cutoffAt: new Date('2026-12-25T18:00:00Z'),
  status: 'open',
};
const closedRow = { ...openRow, status: 'closed' };
const nextRow = {
  id: NEXT,
  startsOn: day('2026-12-28'),
  cutoffAt: new Date('2027-01-01T18:00:00Z'),
  status: 'open',
};

const juanLine = {
  id: LINE,
  position: 'Albañil',
  worker: { id: 'w1', fullName: 'Juan Prueba', alias: null },
  attendance: [
    ...['21', '22', '23', '24', '25'].map(() => ({ siteId: SITE, value: 1, overtimeCents: 0 })),
    { siteId: SITE, value: 0.5, overtimeCents: 0 },
  ],
  payItems: [],
  adjustments: [],
  weeklyWages: [
    { amountCents: 240_000, revision: 1, effectiveWeek: { startsOn: day('2026-12-07') } },
  ],
};

function resetAll() {
  calls.length = 0;
  for (const model of Object.values(db)) {
    if (typeof model === 'function') {
      model.mockReset();
      continue;
    }
    for (const method of Object.values(model)) (method as ReturnType<typeof vi.fn>).mockReset();
  }
  db.$transaction.mockImplementation(async (callback: (client: unknown) => unknown) =>
    callback(db),
  );
  openWeek.mockReset();
}

beforeEach(() => {
  resetAll();
  db.$executeRaw.mockImplementation(async () => calls.push('lock'));
  db.week.findUnique.mockImplementation(async () => {
    calls.push('read week');
    return openRow;
  });
  db.week.update.mockImplementation(async ({ data }: { data: object }) => ({
    ...openRow,
    ...data,
  }));
  db.payLine.findMany.mockResolvedValue([juanLine]);
  db.expense.findMany.mockResolvedValue([]);
  db.agreement.findMany.mockResolvedValue([]);
  db.expense.aggregate.mockResolvedValue({ _count: { _all: 0 }, _sum: { amountCents: null } });
  db.agreement.aggregate.mockResolvedValue({ _count: { _all: 0 }, _sum: { amountCents: null } });
  db.site.findMany.mockImplementation(async ({ where }: { where: Record<string, unknown> }) =>
    'active' in where
      ? [{ id: SITE, name: 'Obra Uno' }]
      : [{ id: SITE, name: 'Obra Uno', supervisor: null }],
  );
  db.punch.findMany.mockResolvedValue([]);
  db.attendance.findMany.mockResolvedValue([
    { payLineId: LINE, siteId: SITE, date: day('2026-12-21') },
  ]);
  db.weekClosure.create.mockImplementation(async ({ data }: { data: { closedAt: Date } }) => ({
    id: 'closure-1',
    ...data,
  }));
  db.auditLog.create.mockResolvedValue({});
});

describe('closing a week (BR-09)', () => {
  it('closes a week with nothing pending and saves the payroll as paid', async () => {
    const result = await closeWeek(WEEK, {}, { userId: 'normis', now: AFTER_CUTOFF });

    expect(result.week.status).toBe('closed');
    expect(result.pendings).toEqual([]);
    const [{ data }] = db.weekClosure.create.mock.calls[0] as [
      {
        data: {
          snapshot: { version: number; totals: { payrollCents: number; envelopesCents: number } };
          closedBy: string;
        };
      },
    ];
    expect(data.closedBy).toBe('normis');
    expect(data.snapshot.version).toBe(1);
    expect(data.snapshot.totals).toMatchObject({ payrollCents: 240_000, envelopesCents: 240_000 });
    expect(db.week.update).toHaveBeenCalledWith({
      where: { id: WEEK },
      data: { status: 'closed' },
    });
  });

  it('takes the exclusive lock before reading the week, so no save slips in (BR-09)', async () => {
    await closeWeek(WEEK, {}, { userId: 'normis', now: AFTER_CUTOFF });
    expect(calls.slice(0, 2)).toEqual(['lock', 'read week']);
    const [sql] = db.$executeRaw.mock.calls[0] as [TemplateStringsArray];
    expect(sql.join('')).toContain('FOR UPDATE');
  });

  it('records who closed it and why in the history (BR-16)', async () => {
    await closeWeek(WEEK, {}, { userId: 'normis', now: AFTER_CUTOFF });
    expect(db.auditLog.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        tableName: 'weeks',
        action: 'update',
        userId: 'normis',
        reason: 'Cierre sin pendientes',
      }),
    });
  });

  it('refuses to close with pendings unless confirmed with a reason, and lists them', async () => {
    db.punch.findMany.mockResolvedValue([
      {
        payLineId: LINE,
        siteId: SITE,
        date: day('2026-12-24'),
        type: 'in',
        payLine: { position: 'Albañil', worker: { id: 'w1', fullName: 'Juan Prueba' } },
        site: { name: 'Obra Uno' },
      },
    ]);

    const refusal = closeWeek(
      WEEK,
      { confirm: true },
      { userId: 'normis', now: new Date('2026-12-24T12:00:00Z') },
    );
    await expect(refusal).rejects.toMatchObject({ code: 'close_has_pendings', status: 422 });
    const error = (await refusal.catch((caught: unknown) => caught)) as {
      details: { pendings: Array<{ code: string }> };
    };
    expect(error.details.pendings.map((pending) => pending.code)).toEqual([
      'before_cutoff',
      'pending_exit',
    ]);
    expect(db.weekClosure.create).not.toHaveBeenCalled();

    const closed = await closeWeek(
      WEEK,
      { confirm: true, reason: 'Juan se fue sin firmar; Normis lo confirmó por teléfono' },
      { userId: 'normis', now: new Date('2026-12-24T12:00:00Z') },
    );
    expect(closed.pendings.map((pending) => pending.code)).toEqual([
      'before_cutoff',
      'pending_exit',
    ]);
    expect(db.auditLog.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        reason: 'Juan se fue sin firmar; Normis lo confirmó por teléfono',
      }),
    });
  });

  it('refuses a week that is already closed', async () => {
    db.week.findUnique.mockResolvedValue(closedRow);
    await expect(closeWeek(WEEK, {}, { userId: 'normis' })).rejects.toMatchObject({
      code: 'week_closed',
    });
  });

  it('flags signed days that never reached the attendance, lines without a wage and empty sites', async () => {
    db.punch.findMany.mockResolvedValue(
      (['in', 'out'] as const).map((type) => ({
        payLineId: LINE,
        siteId: 'site-2',
        date: day('2026-12-22'),
        type,
        payLine: { position: 'Albañil', worker: { id: 'w1', fullName: 'Juan Prueba' } },
        site: { name: 'Obra Dos' },
      })),
    );
    db.payLine.findMany.mockResolvedValue([{ ...juanLine, weeklyWages: [] }]);
    db.site.findMany.mockImplementation(async ({ where }: { where: Record<string, unknown> }) =>
      'active' in where
        ? [
            { id: SITE, name: 'Obra Uno' },
            { id: 'site-3', name: 'Obra Tres' },
          ]
        : [{ id: SITE, name: 'Obra Uno', supervisor: null }],
    );

    const { pendings } = await checkWeekClose(WEEK, AFTER_CUTOFF);
    expect(pendings.map((pending) => [pending.code, pending.count])).toEqual([
      ['conflict', 1],
      ['missing_wage', 1],
      ['site_without_attendance', 1],
    ]);
    expect(pendings[2]!.items[0]).toMatchObject({ siteName: 'Obra Tres' });
  });
});

describe("Monday's Saturday list (BR-08)", () => {
  const saturdayDay = (source: 'paper' | 'signature') => ({
    payLineId: LINE,
    siteId: SITE,
    value: 0.5,
    source,
    site: { name: 'Obra Uno' },
    payLine: juanLine,
  });

  beforeEach(() => {
    db.week.findUnique.mockImplementation(
      async ({ where }: { where: { id?: string; startsOn?: Date } }) =>
        where.id === WEEK ? closedRow : where.id === NEXT || where.startsOn ? nextRow : null,
    );
    db.attendance.findMany.mockResolvedValue([saturdayDay('paper')]);
    db.adjustment.findMany.mockResolvedValue([]);
    db.adjustment.create.mockImplementation(async ({ data }: { data: object }) => ({
      id: 'adj-1',
      ...data,
    }));
  });

  it('needs the week closed first', async () => {
    db.week.findUnique.mockResolvedValue(openRow);
    await expect(getSaturdayList(WEEK)).rejects.toMatchObject({ code: 'week_not_closed' });
  });

  it('shows what confirming the absence would discount', async () => {
    const list = await getSaturdayList(WEEK);
    expect(list.saturday).toBe('2026-12-26');
    expect(list.rows[0]).toMatchObject({
      workerName: 'Juan Prueba',
      days: 0.5,
      discountCents: 21_818,
      signed: false,
      confirmed: false,
    });
  });

  it('discounts $218.18 in the next week, charged to the Saturday’s site', async () => {
    await confirmSaturday(WEEK, [LINE], { userId: 'normis' });
    expect(db.adjustment.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        payLineId: LINE,
        siteId: SITE,
        sourceWeekId: WEEK,
        targetWeekId: NEXT,
        kind: 'saturday_absence',
        absenceDate: day('2026-12-26'),
        days: -0.5,
        amountCents: -21_818,
      }),
    });
    expect(db.auditLog.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ tableName: 'adjustments', action: 'create' }),
    });
  });

  it('opens the next week when nobody has yet', async () => {
    db.week.findUnique.mockImplementation(async ({ where }: { where: { id?: string } }) =>
      where.id === WEEK ? closedRow : where.id === NEXT ? nextRow : null,
    );
    openWeek.mockResolvedValue({
      week: { id: NEXT, status: 'open' },
      created: true,
      defaultDays: 0,
    });
    await confirmSaturday(WEEK, [LINE], { userId: 'normis' });
    expect(openWeek).toHaveBeenCalledWith(
      '2026-12-28',
      expect.objectContaining({ userId: 'normis' }),
    );
    expect(db.adjustment.create).toHaveBeenCalledTimes(1);
  });

  it('never discounts the same Saturday twice', async () => {
    db.adjustment.findMany.mockResolvedValue([
      { id: 'adj-1', payLineId: LINE, targetWeekId: NEXT },
    ]);
    await confirmSaturday(WEEK, [LINE], { userId: 'normis' });
    expect(db.adjustment.create).not.toHaveBeenCalled();
    expect(db.adjustment.delete).not.toHaveBeenCalled();
  });

  it('removes a discount when the person is taken off the list', async () => {
    db.adjustment.findMany.mockResolvedValue([
      { id: 'adj-1', payLineId: LINE, targetWeekId: NEXT },
    ]);
    db.adjustment.delete.mockResolvedValue({ id: 'adj-1', payLineId: LINE, amountCents: -21_818 });
    await confirmSaturday(WEEK, [], { userId: 'normis' });
    expect(db.adjustment.delete).toHaveBeenCalledWith({ where: { id: 'adj-1' } });
    expect(db.auditLog.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ action: 'delete' }),
    });
  });

  it('refuses a signed Saturday: the signature says the person came', async () => {
    db.attendance.findMany.mockResolvedValue([saturdayDay('signature')]);
    await expect(confirmSaturday(WEEK, [LINE], { userId: 'normis' })).rejects.toMatchObject({
      status: 422,
    });
    expect(db.adjustment.create).not.toHaveBeenCalled();
  });

  it('cannot change once the next week has closed too', async () => {
    db.week.findUnique.mockImplementation(async ({ where }: { where: { id?: string } }) =>
      where.id === WEEK ? closedRow : { ...nextRow, status: 'closed' },
    );
    await expect(confirmSaturday(WEEK, [LINE], { userId: 'normis' })).rejects.toMatchObject({
      code: 'week_closed',
    });
    expect((await getSaturdayList(WEEK)).editable).toBe(false);
  });
});
