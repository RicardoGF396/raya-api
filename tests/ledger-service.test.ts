import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Sprint 5: expenses, concepts per person and agreements, against a mocked Prisma. One object plays
 * both the client and the transaction. Fictional data only.
 */

const calls: string[] = [];
const db = {
  week: { findUnique: vi.fn() },
  site: { findUnique: vi.fn() },
  supervisor: { findUnique: vi.fn() },
  payLine: { findUnique: vi.fn() },
  expense: { findUnique: vi.fn(), findUniqueOrThrow: vi.fn(), create: vi.fn(), update: vi.fn() },
  payItem: { findUnique: vi.fn(), findUniqueOrThrow: vi.fn(), create: vi.fn(), update: vi.fn() },
  agreement: { findUnique: vi.fn(), findUniqueOrThrow: vi.fn(), create: vi.fn(), update: vi.fn() },
  auditLog: { create: vi.fn() },
  $executeRaw: vi.fn(async () => {
    calls.push('lock');
    return 1;
  }),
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

const { createExpense, updateExpense, reviewExpense, cancelExpense, formatReference } =
  await import('../src/modules/expenses/expenses.service.js');
const { createPayItem, cancelPayItem } =
  await import('../src/modules/pay-items/pay-items.service.js');
const { createAgreement, decideAgreement } =
  await import('../src/modules/agreements/agreements.service.js');
const { landingWeek } = await import('../src/modules/attendance/domain/cutoff.js');

const WEEK = '00000000-0000-4000-8000-000000000001';
const NEXT = '00000000-0000-4000-8000-000000000002';
const SITE = '00000000-0000-4000-8000-0000000000b1';
const LINE = '00000000-0000-4000-8000-0000000000a1';
const SUP = '00000000-0000-4000-8000-0000000000c1';
const ID = '00000000-0000-4000-8000-0000000000d1';
const ctx = { userId: 'user-1' };

// Wednesday 23 Dec 2026 at 10:00 in Mexico, and Friday 25 Dec at 13:00 (an hour past the cutoff).
const WEDNESDAY = new Date('2026-12-23T16:00:00Z');
const FRIDAY_AFTERNOON = new Date('2026-12-25T19:00:00Z');

const expenseInput = {
  siteId: SITE,
  category: 'fuel' as const,
  amountCents: 45_000,
  paidBy: 'Residente Uno',
  paymentMethod: 'company_paid' as const,
};
const expenseRow = {
  id: ID,
  weekId: WEEK,
  siteId: SITE,
  referenceNumber: 'G-0007',
  category: 'fuel',
  description: null,
  amountCents: 45_000,
  paidBy: 'Residente Uno',
  paymentMethod: 'company_paid',
  status: 'pending',
  isLate: false,
  cancelledAt: null,
  cancelReason: null,
};

beforeEach(() => {
  vi.clearAllMocks();
  calls.length = 0;
  openWeek.mockImplementation(async (weekStart: string) => ({
    week: { id: weekStart === '2026-12-21' ? WEEK : NEXT },
  }));
  db.week.findUnique.mockResolvedValue({ status: 'open' });
  db.site.findUnique.mockResolvedValue({ active: true });
  db.supervisor.findUnique.mockResolvedValue({ active: true });
  db.payLine.findUnique.mockResolvedValue({ id: LINE });
  db.$queryRaw.mockResolvedValue([{ value: 7n }]);
  db.expense.create.mockImplementation(async ({ data }) => ({ id: ID, ...data }));
  db.expense.findUnique.mockResolvedValue({ weekId: WEEK });
  db.expense.findUniqueOrThrow.mockResolvedValue(expenseRow);
  db.expense.update.mockImplementation(async ({ data }) => ({ ...expenseRow, ...data }));
  db.payItem.create.mockImplementation(async ({ data }) => ({ id: ID, ...data }));
  db.agreement.create.mockImplementation(async ({ data }) => ({ id: ID, ...data }));
  db.agreement.findUnique.mockResolvedValue({ weekId: WEEK });
  db.agreement.update.mockImplementation(async ({ data }) => ({ id: ID, ...data }));
});

describe('the week a record lands in (BR-07)', () => {
  it('is this week until Friday noon in Mexico, then the next one, marked late', () => {
    expect(landingWeek(WEDNESDAY)).toEqual({ weekStart: '2026-12-21', isLate: false });
    expect(landingWeek(new Date('2026-12-25T17:59:00Z'))).toEqual({
      weekStart: '2026-12-21',
      isLate: false,
    });
    expect(landingWeek(FRIDAY_AFTERNOON)).toEqual({ weekStart: '2026-12-28', isLate: true });
    // Sunday night in Mexico is already Monday in UTC; it still belongs to the week that ends.
    expect(landingWeek(new Date('2026-12-28T04:00:00Z'))).toEqual({
      weekStart: '2026-12-28',
      isLate: true,
    });
    expect(landingWeek(new Date('2026-12-28T07:00:00Z'))).toEqual({
      weekStart: '2026-12-28',
      isLate: false,
    });
  });
});

describe('expenses (BR-11, BR-12)', () => {
  it('formats the folio from the sequence', () => {
    expect(formatReference(1)).toBe('G-0001');
    expect(formatReference(123)).toBe('G-0123');
    expect(formatReference(12_345)).toBe('G-12345');
  });

  it('takes the next folio and locks the week before writing', async () => {
    const expense = await createExpense(expenseInput, { ...ctx, now: WEDNESDAY });
    expect(expense).toMatchObject({ referenceNumber: 'G-0007', weekId: WEEK, isLate: false });
    expect(calls).toEqual(['lock']);
    expect(db.auditLog.create).toHaveBeenCalledOnce();
  });

  it('puts one recorded after the cutoff in the next week, marked late', async () => {
    const expense = await createExpense(expenseInput, { ...ctx, now: FRIDAY_AFTERNOON });
    expect(openWeek).toHaveBeenCalledWith('2026-12-28', expect.anything());
    expect(expense).toMatchObject({ weekId: NEXT, isLate: true });
  });

  it('refuses a closed week and an inactive site', async () => {
    db.week.findUnique.mockResolvedValueOnce({ status: 'closed' });
    await expect(createExpense(expenseInput, { ...ctx, now: WEDNESDAY })).rejects.toMatchObject({
      code: 'week_closed',
    });
    db.site.findUnique.mockResolvedValueOnce({ active: false });
    await expect(createExpense(expenseInput, { ...ctx, now: WEDNESDAY })).rejects.toMatchObject({
      code: 'site_inactive',
    });
    expect(db.expense.create).not.toHaveBeenCalled();
  });

  it('is not edited once reviewed, but can still be cancelled, keeping its folio', async () => {
    db.expense.findUniqueOrThrow.mockResolvedValue({ ...expenseRow, status: 'reviewed' });
    await expect(updateExpense(ID, { amountCents: 1 }, ctx)).rejects.toMatchObject({
      code: 'expense_reviewed',
    });

    const cancelled = await cancelExpense(ID, 'Se capturó dos veces', ctx);
    expect(cancelled.referenceNumber).toBe('G-0007');
    expect(db.expense.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ cancelReason: 'Se capturó dos veces' }),
      }),
    );
    expect(db.auditLog.create.mock.calls[0]![0].data.reason).toBe('Se capturó dos veces');
  });

  it('refuses to touch a cancelled expense', async () => {
    db.expense.findUniqueOrThrow.mockResolvedValue({ ...expenseRow, cancelledAt: new Date() });
    await expect(reviewExpense(ID, ctx)).rejects.toMatchObject({ code: 'already_cancelled' });
  });
});

describe('concepts per person (BR-10)', () => {
  const input = {
    weekId: WEEK,
    payLineId: LINE,
    siteId: SITE,
    type: 'shortage' as const,
    amountCents: 5_000,
    reason: 'Herramienta perdida',
  };

  it('goes into the open week it was captured in, with its audit entry', async () => {
    const item = await createPayItem(input, ctx);
    expect(item).toMatchObject({ weekId: WEEK, type: 'shortage', amountCents: 5_000 });
    expect(calls).toEqual(['lock']);
    expect(db.auditLog.create).toHaveBeenCalledOnce();
  });

  it('is refused in a closed week', async () => {
    db.week.findUnique.mockResolvedValue({ status: 'closed' });
    await expect(createPayItem(input, ctx)).rejects.toMatchObject({ code: 'week_closed' });
    db.payItem.findUnique.mockResolvedValue({ weekId: WEEK });
    await expect(cancelPayItem(ID, 'No aplica', ctx)).rejects.toMatchObject({
      code: 'week_closed',
    });
  });
});

describe('agreements (BR-14)', () => {
  it('records who decided and when, and a change of mind is audited too', async () => {
    db.agreement.findUniqueOrThrow.mockResolvedValue({
      id: ID,
      weekId: WEEK,
      status: 'approved',
      cancelledAt: null,
    });
    const now = new Date('2026-12-24T17:00:00Z');
    const agreement = await decideAgreement(ID, 'rejected', { ...ctx, now });
    expect(agreement).toMatchObject({ status: 'rejected', decidedBy: 'user-1', decidedAt: now });
    expect(db.auditLog.create.mock.calls[0]![0].data.before).toMatchObject({ status: 'approved' });
  });

  it('lands in the next week after the cutoff', async () => {
    const agreement = await createAgreement(
      { supervisorId: SUP, description: 'Renta de andamio', amountCents: 80_000 },
      { ...ctx, now: FRIDAY_AFTERNOON },
    );
    expect(agreement).toMatchObject({ weekId: NEXT, isLate: true, beneficiary: null });
  });
});
