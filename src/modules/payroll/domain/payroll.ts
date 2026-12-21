import { roundEnvelopeCents } from './envelope.js';
import { allocateCents, payForDaysCents } from './pay.js';
import { signedPayItemCents, type PayItemType } from './pay-items.js';

/**
 * A week's payroll, from what was recorded to what each person is paid and what each site cost
 * (BR-02, BR-10, BR-13, BR-14, BR-15). Pure: the service gathers the rows, this does the maths.
 *
 * Every amount is an integer number of cents. The one rounding of a pay line's days happens once,
 * over all its days (BR-02); the result is then split between its sites so that the sites always
 * add up to exactly what the person is paid.
 */

export interface PayrollInput {
  payLines: PayLineInput[];
  sites: SiteInput[];
  expenses: ExpenseInput[];
  agreements: AgreementInput[];
}

export interface PayLineInput {
  payLineId: string;
  workerId: string;
  workerName: string;
  alias: string | null;
  position: string;
  /// BR-06. Null when no wage is in force for this week.
  weeklyWageCents: number | null;
  days: Array<{ siteId: string; value: number; overtimeCents: number }>;
  payItems: Array<{ siteId: string; type: PayItemType; amountCents: number }>;
  /// Corrections carried into this week (BR-08, BR-09). Already signed.
  adjustments: Array<{ siteId: string | null; days: number | null; amountCents: number }>;
}

export interface SiteInput {
  siteId: string;
  siteName: string;
  supervisorId: string | null;
  supervisorName: string | null;
}

export interface ExpenseInput {
  siteId: string;
  amountCents: number;
  paymentMethod: 'cash_reimbursement' | 'fuel_voucher' | 'company_paid';
}

export interface AgreementInput {
  supervisorId: string;
  amountCents: number;
  status: 'pending' | 'approved' | 'rejected';
}

export interface SiteShare {
  /// Null for an adjustment that names no site.
  siteId: string | null;
  days: number;
  wageCents: number;
  overtimeCents: number;
  payItemsCents: number;
  adjustmentsCents: number;
  totalCents: number;
}

export interface PayLinePay {
  payLineId: string;
  position: string;
  weeklyWageCents: number | null;
  days: number;
  wageCents: number;
  overtimeCents: number;
  payItemsCents: number;
  adjustmentsCents: number;
  totalCents: number;
  sites: SiteShare[];
}

export interface PersonPay {
  workerId: string;
  workerName: string;
  alias: string | null;
  lines: PayLinePay[];
  /// What the person is owed, in cents.
  totalCents: number;
  /// BR-15: the cash in the envelope, rounded to the peso.
  envelopeCents: number;
}

export interface SiteCost {
  siteId: string | null;
  siteName: string | null;
  supervisorId: string | null;
  supervisorName: string | null;
  days: number;
  wageCents: number;
  overtimeCents: number;
  payItemsCents: number;
  adjustmentsCents: number;
  /// Everything paid to people for this site.
  payrollCents: number;
  expensesCents: number;
  /// Reimbursed in cash or as a fuel voucher in cash (BR-12).
  cashExpensesCents: number;
  /// BR-13: payroll + concepts + expenses.
  costCents: number;
}

export type PayrollWarning =
  | { code: 'missing_wage'; payLineId: string; workerId: string }
  | { code: 'negative_envelope'; workerId: string };

export interface PayrollTotals {
  payrollCents: number;
  envelopesCents: number;
  expensesCents: number;
  cashExpensesCents: number;
  /// BR-13: the envelopes plus the expenses paid in cash.
  cashToWithdrawCents: number;
  /// BR-14: authorized agreements are paid, but belong to no site.
  approvedAgreementsCents: number;
  pendingAgreementsCents: number;
}

export interface WeekPayroll {
  people: PersonPay[];
  sites: SiteCost[];
  totals: PayrollTotals;
  warnings: PayrollWarning[];
}

const isCash = (method: ExpenseInput['paymentMethod']) => method !== 'company_paid';
const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);

export function payForLine(line: PayLineInput): PayLinePay {
  const shares = new Map<string | null, SiteShare>();
  const shareFor = (siteId: string | null) => {
    let share = shares.get(siteId);
    if (!share) {
      share = {
        siteId,
        days: 0,
        wageCents: 0,
        overtimeCents: 0,
        payItemsCents: 0,
        adjustmentsCents: 0,
        totalCents: 0,
      };
      shares.set(siteId, share);
    }
    return share;
  };

  for (const day of line.days) {
    const share = shareFor(day.siteId);
    share.days += day.value;
    share.overtimeCents += day.overtimeCents;
  }

  const days = sum([...shares.values()].map((share) => share.days));
  const wageCents = line.weeklyWageCents === null ? 0 : payForDaysCents(line.weeklyWageCents, days);
  const worked = [...shares.values()];
  const split = allocateCents(
    wageCents,
    worked.map((share) => Math.round(share.days * 2)),
  );
  worked.forEach((share, index) => (share.wageCents = split[index]!));

  for (const item of line.payItems)
    shareFor(item.siteId).payItemsCents += signedPayItemCents(item.type, item.amountCents);
  for (const adjustment of line.adjustments)
    shareFor(adjustment.siteId).adjustmentsCents += adjustment.amountCents;

  const sites = [...shares.values()].map((share) => ({
    ...share,
    totalCents:
      share.wageCents + share.overtimeCents + share.payItemsCents + share.adjustmentsCents,
  }));

  return {
    payLineId: line.payLineId,
    position: line.position,
    weeklyWageCents: line.weeklyWageCents,
    days,
    wageCents,
    overtimeCents: sum(sites.map((site) => site.overtimeCents)),
    payItemsCents: sum(sites.map((site) => site.payItemsCents)),
    adjustmentsCents: sum(sites.map((site) => site.adjustmentsCents)),
    totalCents: sum(sites.map((site) => site.totalCents)),
    sites,
  };
}

export function computeWeekPayroll(input: PayrollInput): WeekPayroll {
  const warnings: PayrollWarning[] = [];

  // People, in the order their first pay line arrives.
  const people = new Map<string, PersonPay>();
  for (const line of input.payLines) {
    let person = people.get(line.workerId);
    if (!person) {
      person = {
        workerId: line.workerId,
        workerName: line.workerName,
        alias: line.alias,
        lines: [],
        totalCents: 0,
        envelopeCents: 0,
      };
      people.set(line.workerId, person);
    }
    person.lines.push(payForLine(line));
    if (line.weeklyWageCents === null) {
      warnings.push({ code: 'missing_wage', payLineId: line.payLineId, workerId: line.workerId });
    }
  }
  for (const person of people.values()) {
    person.totalCents = sum(person.lines.map((line) => line.totalCents));
    person.envelopeCents = roundEnvelopeCents(person.totalCents);
    if (person.totalCents < 0)
      warnings.push({ code: 'negative_envelope', workerId: person.workerId });
  }

  // Sites: every site named by a day, a concept, an adjustment or an expense.
  const siteInfo = new Map(input.sites.map((site) => [site.siteId, site]));
  const sites = new Map<string | null, SiteCost>();
  const costFor = (siteId: string | null) => {
    let cost = sites.get(siteId);
    if (!cost) {
      const info = siteId === null ? undefined : siteInfo.get(siteId);
      cost = {
        siteId,
        siteName: info?.siteName ?? null,
        supervisorId: info?.supervisorId ?? null,
        supervisorName: info?.supervisorName ?? null,
        days: 0,
        wageCents: 0,
        overtimeCents: 0,
        payItemsCents: 0,
        adjustmentsCents: 0,
        payrollCents: 0,
        expensesCents: 0,
        cashExpensesCents: 0,
        costCents: 0,
      };
      sites.set(siteId, cost);
    }
    return cost;
  };
  for (const person of people.values()) {
    for (const line of person.lines) {
      for (const share of line.sites) {
        const cost = costFor(share.siteId);
        cost.days += share.days;
        cost.wageCents += share.wageCents;
        cost.overtimeCents += share.overtimeCents;
        cost.payItemsCents += share.payItemsCents;
        cost.adjustmentsCents += share.adjustmentsCents;
        cost.payrollCents += share.totalCents;
      }
    }
  }
  for (const expense of input.expenses) {
    const cost = costFor(expense.siteId);
    cost.expensesCents += expense.amountCents;
    if (isCash(expense.paymentMethod)) cost.cashExpensesCents += expense.amountCents;
  }
  for (const cost of sites.values()) cost.costCents = cost.payrollCents + cost.expensesCents;

  const personList = [...people.values()];
  const envelopesCents = sum(personList.map((person) => person.envelopeCents));
  const cashExpensesCents = sum(
    input.expenses.filter((e) => isCash(e.paymentMethod)).map((e) => e.amountCents),
  );

  return {
    people: personList,
    sites: [...sites.values()].sort(
      (a, b) => (a.siteName ?? '￿').localeCompare(b.siteName ?? '￿', 'es') || 0,
    ),
    totals: {
      payrollCents: sum(personList.map((person) => person.totalCents)),
      envelopesCents,
      expensesCents: sum(input.expenses.map((expense) => expense.amountCents)),
      cashExpensesCents,
      cashToWithdrawCents: envelopesCents + cashExpensesCents,
      approvedAgreementsCents: sum(
        input.agreements.filter((a) => a.status === 'approved').map((a) => a.amountCents),
      ),
      pendingAgreementsCents: sum(
        input.agreements.filter((a) => a.status === 'pending').map((a) => a.amountCents),
      ),
    },
    warnings,
  };
}
