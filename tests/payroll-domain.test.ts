import { describe, expect, it } from 'vitest';
import { allocateCents, payForDaysCents } from '../src/modules/payroll/domain/pay.js';
import { wageInForce } from '../src/modules/payroll/domain/wage.js';
import { roundEnvelopeCents } from '../src/modules/payroll/domain/envelope.js';
import { signedPayItemCents } from '../src/modules/payroll/domain/pay-items.js';
import { saturdayAbsenceAdjustment } from '../src/modules/payroll/domain/saturday.js';
import {
  computeWeekPayroll,
  payForLine,
  type PayLineInput,
} from '../src/modules/payroll/domain/payroll.js';

// Fictional people and sites only.
const SITE_1 = 'site-1';
const SITE_2 = 'site-2';
const SITES = [
  { siteId: SITE_1, siteName: 'Obra Uno', supervisorId: 'sup-a', supervisorName: 'Residente A' },
  { siteId: SITE_2, siteName: 'Obra Dos', supervisorId: 'sup-a', supervisorName: 'Residente A' },
];

const fullWeek = (siteId: string) => [
  ...[1, 1, 1, 1, 1].map((value) => ({ siteId, value, overtimeCents: 0 })),
  { siteId, value: 0.5, overtimeCents: 0 },
];

function line(overrides: Partial<PayLineInput>): PayLineInput {
  return {
    payLineId: 'line-1',
    workerId: 'worker-1',
    workerName: 'Juan Prueba',
    alias: null,
    position: 'Albañil',
    weeklyWageCents: 240_000,
    days: fullWeek(SITE_1),
    payItems: [],
    adjustments: [],
    ...overrides,
  };
}

describe('the reference example (spec)', () => {
  // Juan earns $2,400 a week. Monday at site 1, Tuesday to Saturday at site 2.
  const juan = line({
    days: [
      { siteId: SITE_1, value: 1, overtimeCents: 0 },
      ...[1, 1, 1, 1].map((value) => ({ siteId: SITE_2, value, overtimeCents: 0 })),
      { siteId: SITE_2, value: 0.5, overtimeCents: 0 },
    ],
  });
  const payroll = computeWeekPayroll({
    payLines: [juan],
    sites: SITES,
    expenses: [],
    agreements: [],
  });

  it('charges $436.36 to site 1 and $1,963.64 to site 2', () => {
    const bySite = Object.fromEntries(payroll.sites.map((site) => [site.siteId, site]));
    expect(bySite[SITE_1]).toMatchObject({ days: 1, payrollCents: 43_636 });
    expect(bySite[SITE_2]).toMatchObject({ days: 4.5, payrollCents: 196_364 });
  });

  it('puts exactly $2,400.00 in his envelope', () => {
    expect(payroll.people[0]).toMatchObject({ totalCents: 240_000, envelopeCents: 240_000 });
    expect(payroll.totals.payrollCents).toBe(240_000);
  });

  it('discounts $218.18 the next week when Monday confirms he missed Saturday (BR-08)', () => {
    expect(saturdayAbsenceAdjustment(240_000, 0.5)).toEqual({ days: -0.5, amountCents: -21_818 });

    const nextWeek = computeWeekPayroll({
      payLines: [
        line({
          days: fullWeek(SITE_2),
          adjustments: [{ siteId: SITE_2, days: -0.5, amountCents: -21_818 }],
        }),
      ],
      sites: SITES,
      expenses: [],
      agreements: [],
    });
    expect(nextWeek.people[0]!.totalCents).toBe(240_000 - 21_818);
    expect(nextWeek.people[0]!.envelopeCents).toBe(218_200);
    expect(nextWeek.sites.find((site) => site.siteId === SITE_2)!.adjustmentsCents).toBe(-21_818);
  });
});

describe('splitting a pay line between sites', () => {
  it('always adds up to the total, whatever the rounding', () => {
    for (const total of [0, 1, 99_999, 100_001, 43_637]) {
      for (const weights of [[1], [1, 1], [2, 9], [1, 1, 1], [3, 0, 8]]) {
        const parts = allocateCents(total, weights);
        expect(parts.reduce((a, b) => a + b, 0)).toBe(total);
      }
    }
  });

  it('gives the leftover cent to the largest remainder', () => {
    expect(allocateCents(100, [1, 1, 1])).toEqual([34, 33, 33]);
    expect(allocateCents(10, [1, 2])).toEqual([3, 7]);
  });

  it('never lets the sites drift from the envelope by a cent (BR-02)', () => {
    // $1,000 a week: 1.5 days at one site and 4 at the other. Rounding each site separately
    // would give $272.73 + $727.27 = $1,000.00 here, but not in general; the split always does.
    const pay = payForLine(
      line({
        weeklyWageCents: 100_000,
        days: [
          { siteId: SITE_1, value: 1, overtimeCents: 0 },
          { siteId: SITE_1, value: 0.5, overtimeCents: 0 },
          ...[1, 1, 1, 1].map((value) => ({ siteId: SITE_2, value, overtimeCents: 0 })),
        ],
      }),
    );
    expect(pay.wageCents).toBe(payForDaysCents(100_000, 5.5));
    expect(pay.sites.reduce((total, site) => total + site.wageCents, 0)).toBe(pay.wageCents);
  });
});

describe('two positions (BR-04)', () => {
  it('pays both wages in one envelope', () => {
    const payroll = computeWeekPayroll({
      payLines: [
        line({ payLineId: 'helper', position: 'Ayudante', weeklyWageCents: 180_000 }),
        line({ payLineId: 'watch', position: 'Velador', weeklyWageCents: 120_000 }),
      ],
      sites: SITES,
      expenses: [],
      agreements: [],
    });
    expect(payroll.people).toHaveLength(1);
    expect(payroll.people[0]!.lines.map((l) => l.totalCents)).toEqual([180_000, 120_000]);
    expect(payroll.people[0]!.envelopeCents).toBe(300_000);
  });
});

describe('the wage in force (BR-06)', () => {
  const wages = [
    { amountCents: 200_000, effectiveWeekStart: '2026-12-07', revision: 1 },
    { amountCents: 240_000, effectiveWeekStart: '2026-12-21', revision: 1 },
    { amountCents: 250_000, effectiveWeekStart: '2026-12-21', revision: 2 },
  ];

  it('keeps the old wage for the weeks before the new one applies', () => {
    expect(wageInForce(wages, '2026-12-14')).toBe(200_000);
  });

  it('uses the new wage from its week on, in its latest revision', () => {
    expect(wageInForce(wages, '2026-12-21')).toBe(250_000);
    expect(wageInForce(wages, '2027-01-04')).toBe(250_000);
  });

  it('has none before the first authorization', () => {
    expect(wageInForce(wages, '2026-11-30')).toBeNull();
  });

  it('pays nothing and warns when a pay line has no wage', () => {
    const payroll = computeWeekPayroll({
      payLines: [line({ weeklyWageCents: null })],
      sites: SITES,
      expenses: [],
      agreements: [],
    });
    expect(payroll.people[0]!.totalCents).toBe(0);
    expect(payroll.warnings).toEqual([
      { code: 'missing_wage', payLineId: 'line-1', workerId: 'worker-1' },
    ]);
  });
});

describe('concepts (BR-10)', () => {
  it('adds every concept except a shortage, which takes', () => {
    expect(signedPayItemCents('bonus', 5_000)).toBe(5_000);
    expect(signedPayItemCents('shortage', 5_000)).toBe(-5_000);
    expect(signedPayItemCents('shortage', -5_000)).toBe(-5_000);

    const pay = payForLine(
      line({
        payItems: [
          { siteId: SITE_1, type: 'transport_allowance', amountCents: 10_000 },
          { siteId: SITE_1, type: 'shortage', amountCents: 3_000 },
        ],
        days: fullWeek(SITE_1).map((day, index) =>
          index === 0 ? { ...day, overtimeCents: 2_500 } : day,
        ),
      }),
    );
    expect(pay).toMatchObject({
      wageCents: 240_000,
      overtimeCents: 2_500,
      payItemsCents: 7_000,
      totalCents: 249_500,
    });
  });

  it('warns about an envelope that comes out negative instead of hiding it', () => {
    const payroll = computeWeekPayroll({
      payLines: [
        line({ days: [], payItems: [{ siteId: SITE_1, type: 'shortage', amountCents: 1_000 }] }),
      ],
      sites: SITES,
      expenses: [],
      agreements: [],
    });
    expect(payroll.people[0]!.totalCents).toBe(-1_000);
    expect(payroll.warnings).toContainEqual({ code: 'negative_envelope', workerId: 'worker-1' });
  });
});

describe('the envelope (BR-15)', () => {
  it('rounds to the nearest peso, half a peso up', () => {
    expect(roundEnvelopeCents(212_727)).toBe(212_700);
    expect(roundEnvelopeCents(212_750)).toBe(212_800);
    expect(roundEnvelopeCents(212_749)).toBe(212_700);
    expect(roundEnvelopeCents(0)).toBe(0);
  });
});

describe('site cost and cash (BR-13, BR-14)', () => {
  const payroll = computeWeekPayroll({
    payLines: [line({})],
    sites: SITES,
    expenses: [
      { siteId: SITE_1, amountCents: 50_000, paymentMethod: 'cash_reimbursement' },
      { siteId: SITE_1, amountCents: 20_000, paymentMethod: 'fuel_voucher' },
      { siteId: SITE_1, amountCents: 300_000, paymentMethod: 'company_paid' },
    ],
    agreements: [
      { supervisorId: 'sup-a', amountCents: 80_000, status: 'approved' },
      { supervisorId: 'sup-a', amountCents: 15_000, status: 'pending' },
      { supervisorId: 'sup-a', amountCents: 9_000, status: 'rejected' },
    ],
  });

  it('charges the site its payroll plus every expense', () => {
    expect(payroll.sites[0]).toMatchObject({
      payrollCents: 240_000,
      expensesCents: 370_000,
      costCents: 610_000,
    });
  });

  it('withdraws the envelopes plus only the expenses paid in cash', () => {
    expect(payroll.totals).toMatchObject({
      envelopesCents: 240_000,
      cashExpensesCents: 70_000,
      cashToWithdrawCents: 310_000,
    });
  });

  it('keeps agreements out of every site', () => {
    expect(payroll.totals).toMatchObject({
      approvedAgreementsCents: 80_000,
      pendingAgreementsCents: 15_000,
    });
    expect(payroll.sites.reduce((total, site) => total + site.costCents, 0)).toBe(610_000);
  });
});
