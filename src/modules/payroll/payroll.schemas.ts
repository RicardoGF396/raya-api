import { z } from 'zod';
import { weekSchema } from '../attendance/attendance.schemas.js';

const uuid = z.string().uuid('No es un identificador válido.');
const cents = z.number().int();

// ------------------------------------------------------------------ payroll

const siteShareSchema = z.object({
  siteId: z.string().nullable(),
  days: z.number(),
  wageCents: cents,
  overtimeCents: cents,
  payItemsCents: cents,
  adjustmentsCents: cents,
  totalCents: cents,
});

const payLinePaySchema = z.object({
  payLineId: z.string(),
  position: z.string(),
  weeklyWageCents: cents.nullable(),
  days: z.number(),
  wageCents: cents,
  overtimeCents: cents,
  payItemsCents: cents,
  adjustmentsCents: cents,
  totalCents: cents,
  sites: z.array(siteShareSchema),
});

const personPaySchema = z.object({
  workerId: z.string(),
  workerName: z.string(),
  alias: z.string().nullable(),
  lines: z.array(payLinePaySchema),
  totalCents: cents,
  envelopeCents: cents,
});

const siteCostSchema = z.object({
  siteId: z.string().nullable(),
  siteName: z.string().nullable(),
  supervisorId: z.string().nullable(),
  supervisorName: z.string().nullable(),
  days: z.number(),
  wageCents: cents,
  overtimeCents: cents,
  payItemsCents: cents,
  adjustmentsCents: cents,
  payrollCents: cents,
  expensesCents: cents,
  cashExpensesCents: cents,
  costCents: cents,
});

const payrollWarningSchema = z.object({
  code: z.enum(['missing_wage', 'negative_envelope']),
  workerId: z.string(),
  payLineId: z.string().optional(),
});

export const payrollSchema = z.object({
  week: weekSchema,
  source: z.enum(['live', 'closure']),
  closedAt: z.string().nullable(),
  closedBy: z.string().nullable(),
  people: z.array(personPaySchema),
  sites: z.array(siteCostSchema),
  totals: z.object({
    payrollCents: cents,
    envelopesCents: cents,
    expensesCents: cents,
    cashExpensesCents: cents,
    cashToWithdrawCents: cents,
    approvedAgreementsCents: cents,
    pendingAgreementsCents: cents,
  }),
  warnings: z.array(payrollWarningSchema),
});

export const weekSummarySchema = z.object({
  week: weekSchema,
  people: z.number().int(),
  payrollCents: cents,
  envelopesCents: cents,
  closedAt: z.string().nullable(),
});

// ------------------------------------------------------------------ closing

const pendingItemSchema = z.object({
  payLineId: z.string().nullable(),
  workerId: z.string().nullable(),
  workerName: z.string().nullable(),
  position: z.string().nullable(),
  siteId: z.string().nullable(),
  siteName: z.string().nullable(),
  date: z.string().nullable(),
  amountCents: cents.nullable(),
});

export const pendingSchema = z.object({
  code: z.enum([
    'before_cutoff',
    'pending_exit',
    'conflict',
    'missing_wage',
    'site_without_attendance',
    'expenses_pending',
    'agreements_pending',
    'negative_envelope',
  ]),
  count: z.number().int(),
  items: z.array(pendingItemSchema),
});

export const closeCheckSchema = z.object({ week: weekSchema, pendings: z.array(pendingSchema) });

export const closeWeekSchema = z.object({
  confirm: z.boolean().optional(),
  reason: z.string().trim().max(500).nullable().optional(),
});

export const closeResultSchema = z.object({
  week: weekSchema,
  closedAt: z.string(),
  pendings: z.array(pendingSchema),
});

// ------------------------------------------------------------------ Saturday

export const saturdayListSchema = z.object({
  week: weekSchema,
  saturday: z.string(),
  nextWeek: weekSchema.nullable(),
  editable: z.boolean(),
  rows: z.array(
    z.object({
      payLineId: z.string(),
      workerId: z.string(),
      workerName: z.string(),
      alias: z.string().nullable(),
      position: z.string(),
      siteId: z.string(),
      siteName: z.string(),
      days: z.number(),
      signed: z.boolean(),
      weeklyWageCents: cents.nullable(),
      discountCents: cents.nullable(),
      confirmed: z.boolean(),
    }),
  ),
});

export const confirmSaturdaySchema = z.object({
  absentPayLineIds: z.array(uuid).max(2000),
});

// ------------------------------------------------------------------ reports (sprint 6)

const reportHeader = {
  week: weekSchema,
  source: z.enum(['live', 'closure']),
  closedAt: z.string().nullable(),
  generatedAt: z.string(),
};
const agreementStatus = z.enum(['pending', 'approved', 'rejected']);

export const summaryReportSchema = z.object({
  type: z.literal('summary'),
  ...reportHeader,
  supervisors: z.array(
    z.object({
      supervisorId: z.string().nullable(),
      supervisorName: z.string().nullable(),
      sites: z.array(
        z.object({
          number: z.number().int(),
          siteId: z.string().nullable(),
          siteName: z.string().nullable(),
          costCents: cents,
        }),
      ),
      sitesCents: cents,
      agreements: z.array(
        z.object({
          agreementId: z.string(),
          supervisorId: z.string(),
          supervisorName: z.string(),
          description: z.string(),
          beneficiary: z.string().nullable(),
          amountCents: cents,
          status: agreementStatus,
        }),
      ),
      approvedAgreementsCents: cents,
      totalCents: cents,
    }),
  ),
  totalCents: cents,
});

export const sitePayrollReportSchema = z.object({
  type: z.literal('site-payroll'),
  ...reportHeader,
  dates: z.array(z.string()),
  sites: z.array(
    z.object({
      siteId: z.string().nullable(),
      siteName: z.string().nullable(),
      supervisorName: z.string().nullable(),
      rows: z.array(
        z.object({
          workerName: z.string(),
          alias: z.string().nullable(),
          position: z.string(),
          days: z.array(z.number().nullable()),
          totalDays: z.number(),
          weeklyWageCents: cents.nullable(),
          wageCents: cents,
          overtimeCents: cents,
          payItemsCents: cents,
          adjustmentsCents: cents,
          totalCents: cents,
        }),
      ),
      expenses: z.array(
        z.object({
          referenceNumber: z.string(),
          category: z.string(),
          description: z.string().nullable(),
          amountCents: cents,
          paymentMethod: z.string(),
        }),
      ),
      payrollCents: cents,
      expensesCents: cents,
      costCents: cents,
    }),
  ),
});

export const envelopesReportSchema = z.object({
  type: z.literal('envelopes'),
  ...reportHeader,
  envelopes: z.array(
    z.object({
      workerId: z.string(),
      workerName: z.string(),
      alias: z.string().nullable(),
      siteId: z.string().nullable(),
      siteName: z.string().nullable(),
      envelopeCents: cents,
    }),
  ),
  reimbursements: z.array(
    z.object({ paidBy: z.string(), amountCents: cents, expenses: z.number().int() }),
  ),
  envelopesCents: cents,
  reimbursementsCents: cents,
  cashToWithdrawCents: cents,
  /// What the payroll says; equal to cashToWithdrawCents unless something is wrong.
  payrollCashToWithdrawCents: cents,
});

export const attendanceReportSchema = z.object({
  type: z.literal('attendance'),
  ...reportHeader,
  dates: z.array(z.string()),
  sites: z.array(
    z.object({
      siteId: z.string(),
      siteName: z.string(),
      supervisorName: z.string().nullable(),
      rows: z.array(
        z.object({
          workerName: z.string(),
          alias: z.string().nullable(),
          position: z.string(),
          days: z.array(
            z.object({
              value: z.number().nullable(),
              punchIn: z.string().nullable(),
              punchOut: z.string().nullable(),
              signed: z.boolean(),
            }),
          ),
          totalDays: z.number(),
        }),
      ),
      transfers: z.array(
        z.object({
          date: z.string(),
          workerName: z.string(),
          position: z.string(),
          fromSiteName: z.string().nullable(),
          toSiteName: z.string(),
          reason: z.string().nullable(),
        }),
      ),
    }),
  ),
});

export const reportSchema = z.discriminatedUnion('type', [
  summaryReportSchema,
  sitePayrollReportSchema,
  envelopesReportSchema,
  attendanceReportSchema,
]);
