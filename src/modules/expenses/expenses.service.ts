import type { Expense, ExpenseCategory, PaymentMethod } from '@prisma/client';
import { prisma } from '../../db/prisma.js';
import type { PrismaTransaction } from '../../db/prisma.js';
import { AppError } from '../../core/errors.js';
import { writeAuditLog } from '../../core/audit.js';
import { lockOpenWeek } from '../attendance/week-lock.js';
import { openLandingWeek } from '../attendance/landing-week.js';

/**
 * Site expenses (BR-11, BR-12). Each one gets a folio from a Postgres sequence, written by hand on
 * the paper ticket, so a folio is never reused: an expense is cancelled, never deleted, and keeps
 * its folio. Once reviewed it is not edited either; a mistake is cancelled and captured again.
 */

type AuditContext = { userId: string | null };

export interface ExpenseInput {
  siteId: string;
  category: ExpenseCategory;
  amountCents: number;
  paidBy: string;
  paymentMethod: PaymentMethod;
  description?: string | null;
}

const TABLE = 'expenses';

/// BR-11: "G-0001". Four digits until the ten-thousandth, then as many as it takes.
export function formatReference(sequenceValue: number): string {
  return `G-${String(sequenceValue).padStart(4, '0')}`;
}

async function nextReference(tx: PrismaTransaction): Promise<string> {
  const [row] = await tx.$queryRaw<
    Array<{ value: bigint }>
  >`SELECT nextval('expense_reference_seq') AS value`;
  return formatReference(Number(row!.value));
}

async function assertActiveSite(tx: PrismaTransaction, siteId: string) {
  const site = await tx.site.findUnique({ where: { id: siteId }, select: { active: true } });
  if (!site) throw AppError.notFound('No encontramos esa obra.');
  if (!site.active) throw AppError.unprocessable('site_inactive');
}

const include = {
  site: { select: { id: true, name: true, supervisor: { select: { id: true, name: true } } } },
} as const;

export async function listExpenses(weekId: string) {
  return prisma.expense.findMany({
    where: { weekId },
    include,
    orderBy: { referenceNumber: 'desc' },
  });
}

export async function createExpense(input: ExpenseInput, context: AuditContext & { now?: Date }) {
  const { weekId, isLate } = await openLandingWeek(context.now ?? new Date(), context);

  return prisma.$transaction(async (tx) => {
    await lockOpenWeek(tx, weekId);
    await assertActiveSite(tx, input.siteId);
    const expense = await tx.expense.create({
      data: {
        weekId,
        siteId: input.siteId,
        referenceNumber: await nextReference(tx),
        category: input.category,
        description: input.description ?? null,
        amountCents: input.amountCents,
        paidBy: input.paidBy,
        paymentMethod: input.paymentMethod,
        isLate,
      },
      include,
    });
    await writeAuditLog(tx, {
      tableName: TABLE,
      recordId: expense.id,
      action: 'create',
      after: snapshot(expense),
      userId: context.userId,
    });
    return expense;
  });
}

/// Reads the expense under the week's lock and refuses what may no longer change.
async function lockExpense(tx: PrismaTransaction, id: string): Promise<Expense> {
  const found = await tx.expense.findUnique({ where: { id }, select: { weekId: true } });
  if (!found) throw AppError.notFound('No encontramos ese gasto.');
  await lockOpenWeek(tx, found.weekId);
  const expense = await tx.expense.findUniqueOrThrow({ where: { id } });
  if (expense.cancelledAt) throw AppError.unprocessable('already_cancelled');
  return expense;
}

export async function updateExpense(
  id: string,
  input: Partial<ExpenseInput>,
  context: AuditContext,
) {
  return prisma.$transaction(async (tx) => {
    const before = await lockExpense(tx, id);
    if (before.status === 'reviewed') throw AppError.unprocessable('expense_reviewed');
    if (input.siteId && input.siteId !== before.siteId) await assertActiveSite(tx, input.siteId);
    const expense = await tx.expense.update({ where: { id }, data: input, include });
    await writeAuditLog(tx, {
      tableName: TABLE,
      recordId: id,
      action: 'update',
      before: snapshot(before),
      after: snapshot(expense),
      userId: context.userId,
    });
    return expense;
  });
}

export async function reviewExpense(id: string, context: AuditContext) {
  return prisma.$transaction(async (tx) => {
    const before = await lockExpense(tx, id);
    if (before.status === 'reviewed')
      return tx.expense.findUniqueOrThrow({ where: { id }, include });
    const expense = await tx.expense.update({
      where: { id },
      data: { status: 'reviewed' },
      include,
    });
    await writeAuditLog(tx, {
      tableName: TABLE,
      recordId: id,
      action: 'update',
      before: { status: before.status },
      after: { referenceNumber: expense.referenceNumber, status: 'reviewed' },
      userId: context.userId,
    });
    return expense;
  });
}

/// Stops counting; the folio stays taken, since it is already written on a ticket (BR-11).
export async function cancelExpense(
  id: string,
  reason: string,
  context: AuditContext & { now?: Date },
) {
  return prisma.$transaction(async (tx) => {
    const before = await lockExpense(tx, id);
    const expense = await tx.expense.update({
      where: { id },
      data: { cancelledAt: context.now ?? new Date(), cancelReason: reason },
      include,
    });
    await writeAuditLog(tx, {
      tableName: TABLE,
      recordId: id,
      action: 'update',
      before: snapshot(before),
      after: { referenceNumber: expense.referenceNumber, cancelledAt: expense.cancelledAt },
      reason,
      userId: context.userId,
    });
    return expense;
  });
}

function snapshot(expense: Expense) {
  return {
    referenceNumber: expense.referenceNumber,
    siteId: expense.siteId,
    category: expense.category,
    amountCents: expense.amountCents,
    paidBy: expense.paidBy,
    paymentMethod: expense.paymentMethod,
    description: expense.description,
    status: expense.status,
  };
}
