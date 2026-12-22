import { describe, expect, it } from 'vitest';
import {
  envelopeReport,
  supervisorSummaries,
  type SummaryAgreement,
} from '../src/modules/payroll/domain/reports.js';
import type { PersonPay, SiteCost } from '../src/modules/payroll/domain/payroll.js';

/// Sprint 6. Fictional sites, supervisors and people only.

const site = (
  siteId: string | null,
  siteName: string | null,
  supervisorId: string | null,
  costCents: number,
): SiteCost => ({
  siteId,
  siteName,
  supervisorId,
  supervisorName:
    supervisorId === 'sup-a' ? 'Residente A' : supervisorId === 'sup-b' ? 'Residente B' : null,
  days: 0,
  wageCents: 0,
  overtimeCents: 0,
  payItemsCents: 0,
  adjustmentsCents: 0,
  payrollCents: costCents,
  expensesCents: 0,
  cashExpensesCents: 0,
  costCents,
});

const agreement = (
  status: SummaryAgreement['status'],
  amountCents: number,
  supervisorId = 'sup-a',
): SummaryAgreement => ({
  agreementId: `${status}-${amountCents}`,
  supervisorId,
  supervisorName: supervisorId === 'sup-a' ? 'Residente A' : 'Residente C',
  description: 'Renta de andamio',
  beneficiary: null,
  amountCents,
  status,
});

describe('the summary per supervisor (BR-13, BR-14)', () => {
  const report = supervisorSummaries(
    [
      site('s2', 'Obra Zeta', 'sup-a', 500_000),
      site('s1', 'Obra Alfa', 'sup-a', 250_050),
      site('s3', 'Obra Beta', 'sup-b', 100_000),
      site(null, null, null, -21_818),
    ],
    [
      agreement('approved', 80_000),
      agreement('rejected', 20_000),
      agreement('pending', 5_000),
      agreement('approved', 7_000, 'sup-c'),
    ],
  );
  const [a, b, c, none] = report.supervisors;

  it('numbers each supervisor’s sites in alphabetical order, as on the sheet', () => {
    expect(a!.supervisorName).toBe('Residente A');
    expect(a!.sites.map((s) => [s.number, s.siteName, s.costCents])).toEqual([
      [1, 'Obra Alfa', 250_050],
      [2, 'Obra Zeta', 500_000],
    ]);
  });

  it('lists every agreement but adds only the approved ones', () => {
    expect(a!.agreements).toHaveLength(3);
    expect(a!.approvedAgreementsCents).toBe(80_000);
    expect(a!.totalCents).toBe(750_050 + 80_000);
  });

  it('keeps a supervisor with only agreements, and puts sites without one last', () => {
    expect(b!.totalCents).toBe(100_000);
    expect(c).toMatchObject({ supervisorName: 'Residente C', sites: [], totalCents: 7_000 });
    expect(none).toMatchObject({ supervisorId: null, totalCents: -21_818 });
  });

  it('adds up to the general summary exactly', () => {
    expect(report.totalCents).toBe(830_050 + 100_000 + 7_000 - 21_818);
  });
});

describe('the envelope list (BR-13, BR-15)', () => {
  const person = (workerId: string, workerName: string, envelopeCents: number): PersonPay => ({
    workerId,
    workerName,
    alias: null,
    lines: [],
    totalCents: envelopeCents,
    envelopeCents,
  });

  it('gives reimbursements their own envelope per payer, and adds up to the cash to withdraw', () => {
    const report = envelopeReport(
      [person('w2', 'Pedro Demo', 180_000), person('w1', 'Ana Ejemplo', 212_700)],
      new Map([['w1', 's1']]),
      [
        { paidBy: 'Residente A', siteId: 's1', amountCents: 45_050 },
        { paidBy: 'Residente A ', siteId: 's2', amountCents: 10_000 },
        { paidBy: 'Pedro Demo', siteId: 's1', amountCents: 3_333 },
      ],
    );
    expect(report.envelopes.map((e) => [e.workerName, e.siteId])).toEqual([
      ['Ana Ejemplo', 's1'],
      ['Pedro Demo', null],
    ]);
    expect(report.reimbursements).toEqual([
      { paidBy: 'Pedro Demo', amountCents: 3_333, expenses: 1 },
      { paidBy: 'Residente A', amountCents: 55_050, expenses: 2 },
    ]);
    // Reimbursements stay exact to the cent, so the sum matches BR-13's cash to withdraw.
    expect(report.cashToWithdrawCents).toBe(392_700 + 58_383);
  });
});
