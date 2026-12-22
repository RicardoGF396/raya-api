import type { PersonPay, SiteCost } from './payroll.js';

/**
 * The printed reports of a week (sprint 6), built from the payroll already calculated, so a report
 * can never disagree with the payroll screen. Pure: the service gathers, this arranges and adds.
 */

const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);
const byName = (a: string, b: string) => a.localeCompare(b, 'es');

// ------------------------------------------------------------------ summary per supervisor

export interface SummaryAgreement {
  agreementId: string;
  supervisorId: string;
  supervisorName: string;
  description: string;
  beneficiary: string | null;
  amountCents: number;
  status: 'pending' | 'approved' | 'rejected';
}

export interface SupervisorSummary {
  /// Null groups the sites that have no supervisor.
  supervisorId: string | null;
  supervisorName: string | null;
  /// The sheet's "Número, obra y total": numbered in alphabetical order.
  sites: Array<{
    number: number;
    siteId: string | null;
    siteName: string | null;
    costCents: number;
  }>;
  sitesCents: number;
  agreements: SummaryAgreement[];
  /// BR-14: only approved agreements are paid, so only they add up.
  approvedAgreementsCents: number;
  totalCents: number;
}

export interface WeekSummaryReport {
  supervisors: SupervisorSummary[];
  /// The general summary: each supervisor's total, and all of them together.
  totalCents: number;
}

export function supervisorSummaries(
  sites: SiteCost[],
  agreements: SummaryAgreement[],
): WeekSummaryReport {
  const groups = new Map<
    string | null,
    { name: string | null; sites: SiteCost[]; agreements: SummaryAgreement[] }
  >();
  const group = (supervisorId: string | null, name: string | null) => {
    let found = groups.get(supervisorId);
    if (!found) {
      found = { name, sites: [], agreements: [] };
      groups.set(supervisorId, found);
    }
    return found;
  };

  for (const site of sites) group(site.supervisorId, site.supervisorName).sites.push(site);
  for (const agreement of agreements) {
    group(agreement.supervisorId, agreement.supervisorName).agreements.push(agreement);
  }

  const supervisors = [...groups.entries()].map(([supervisorId, found]): SupervisorSummary => {
    const ordered = [...found.sites].sort((a, b) => byName(a.siteName ?? '', b.siteName ?? ''));
    const sitesCents = sum(ordered.map((site) => site.costCents));
    const approvedAgreementsCents = sum(
      found.agreements
        .filter((agreement) => agreement.status === 'approved')
        .map((agreement) => agreement.amountCents),
    );
    return {
      supervisorId,
      supervisorName: found.name,
      sites: ordered.map((site, index) => ({
        number: index + 1,
        siteId: site.siteId,
        siteName: site.siteName,
        costCents: site.costCents,
      })),
      sitesCents,
      agreements: found.agreements,
      approvedAgreementsCents,
      totalCents: sitesCents + approvedAgreementsCents,
    };
  });

  // Named supervisors alphabetically; the group without one last.
  supervisors.sort((a, b) =>
    a.supervisorId === null
      ? 1
      : b.supervisorId === null
        ? -1
        : byName(a.supervisorName ?? '', b.supervisorName ?? ''),
  );
  return { supervisors, totalCents: sum(supervisors.map((supervisor) => supervisor.totalCents)) };
}

// ------------------------------------------------------------------ envelopes

export interface CashExpense {
  paidBy: string;
  siteId: string;
  amountCents: number;
}

export interface EnvelopeReport {
  envelopes: Array<{
    workerId: string;
    workerName: string;
    alias: string | null;
    siteId: string | null;
    envelopeCents: number;
  }>;
  /// A reimbursement goes in an envelope of its own, one per person who paid, exact to the cent.
  reimbursements: Array<{ paidBy: string; amountCents: number; expenses: number }>;
  envelopesCents: number;
  reimbursementsCents: number;
  /// BR-13: must equal the payroll's cash to withdraw.
  cashToWithdrawCents: number;
}

/// `lastSite` gives each worker the site of the last day they worked this week, if any.
export function envelopeReport(
  people: PersonPay[],
  lastSite: Map<string, string>,
  cashExpenses: CashExpense[],
): EnvelopeReport {
  const envelopes = people
    .map((person) => ({
      workerId: person.workerId,
      workerName: person.workerName,
      alias: person.alias,
      siteId: lastSite.get(person.workerId) ?? null,
      envelopeCents: person.envelopeCents,
    }))
    .sort((a, b) => byName(a.workerName, b.workerName));

  const byPayer = new Map<string, { amountCents: number; expenses: number }>();
  for (const expense of cashExpenses) {
    const key = expense.paidBy.trim();
    const found = byPayer.get(key) ?? { amountCents: 0, expenses: 0 };
    found.amountCents += expense.amountCents;
    found.expenses += 1;
    byPayer.set(key, found);
  }
  const reimbursements = [...byPayer.entries()]
    .map(([paidBy, found]) => ({ paidBy, ...found }))
    .sort((a, b) => byName(a.paidBy, b.paidBy));

  const envelopesCents = sum(envelopes.map((envelope) => envelope.envelopeCents));
  const reimbursementsCents = sum(reimbursements.map((reimbursement) => reimbursement.amountCents));
  return {
    envelopes,
    reimbursements,
    envelopesCents,
    reimbursementsCents,
    cashToWithdrawCents: envelopesCents + reimbursementsCents,
  };
}
