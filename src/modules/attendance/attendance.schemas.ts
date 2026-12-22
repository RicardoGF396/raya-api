import { z } from 'zod';

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Usa el formato AAAA-MM-DD.');
const uuid = z.string().uuid('No es un identificador válido.');

// ------------------------------------------------------------------ weeks

export const weekQuerySchema = z.object({ date: isoDate });
export const openWeekSchema = z.object({ date: isoDate });

export const weekSchema = z.object({
  id: z.string(),
  startsOn: z.string(),
  endsOn: z.string(),
  cutoffAt: z.string(),
  status: z.enum(['open', 'closed']),
  pastCutoff: z.boolean(),
});

export const openWeekResponseSchema = z.object({
  week: weekSchema,
  created: z.boolean(),
  defaultDays: z.number().int(),
});

// ------------------------------------------------------------------ the matrix

export const matrixQuerySchema = z.object({ siteId: uuid });

const punchRefSchema = z.object({
  id: z.string(),
  at: z.string(),
  outsideHours: z.boolean(),
});

const matrixCellSchema = z.object({
  date: z.string(),
  value: z.number().nullable(),
  overtimeCents: z.number().int(),
  source: z.enum(['signature', 'manual', 'paper']).nullable(),
  late: z.boolean(),
  assignedHere: z.boolean(),
  elsewhere: z.array(z.object({ siteId: z.string(), siteName: z.string(), value: z.number() })),
  // Sprint 3B: the signatures behind a day at a site that captures on the phone.
  punchIn: punchRefSchema.nullable(),
  punchOut: punchRefSchema.nullable(),
  addedOnSite: z.boolean(),
  conflict: z.boolean(),
});

const matrixRowSchema = z.object({
  payLineId: z.string(),
  workerId: z.string(),
  workerName: z.string(),
  alias: z.string().nullable(),
  position: z.string(),
  active: z.boolean(),
  weeklyWageCents: z.number().int().nullable(),
  cells: z.array(matrixCellSchema),
  days: z.number(),
  overtimeCents: z.number().int(),
  payCents: z.number().int().nullable(),
});

export const matrixSchema = z.object({
  week: weekSchema,
  site: z.object({ id: z.string(), name: z.string(), signatureCapture: z.boolean() }),
  dates: z.array(z.string()),
  rows: z.array(matrixRowSchema),
});

// ------------------------------------------------------------------ saving

export const saveAttendanceSchema = z.object({
  changes: z
    .array(
      z.object({
        payLineId: uuid,
        date: isoDate,
        siteId: uuid,
        // BR-03.
        value: z.union([z.literal(1), z.literal(0.5), z.literal(0)], {
          errorMap: () => ({ message: 'Cada día se marca como 1, 0.5 o 0.' }),
        }),
        overtimeCents: z
          .number()
          .int('Las horas extra van en centavos enteros.')
          .min(0, 'Las horas extra no pueden ser negativas.')
          .max(10_000_000, 'Ese monto de horas extra es demasiado alto.')
          .optional(),
      }),
    )
    .min(1, 'No hay cambios que guardar.')
    // A whole site of 60 people for a whole week, with room to spare.
    .max(1_000, 'Son demasiados cambios en una sola vez.'),
});

export const saveAttendanceResponseSchema = z.object({
  saved: z.number().int(),
  unchanged: z.number().int(),
  late: z.boolean(),
});

// ------------------------------------------------------------------ progress by site

export const siteProgressQuerySchema = z.object({ supervisorId: uuid.optional() });

export const siteProgressSchema = z.object({
  site: z.object({
    id: z.string(),
    name: z.string(),
    signatureCapture: z.boolean(),
    supervisor: z.object({ id: z.string(), name: z.string() }).nullable(),
  }),
  people: z.number().int(),
  openPunches: z.number().int(),
  conflicts: z.number().int(),
  missingWage: z.number().int(),
  status: z.enum(['reviewed', 'issues', 'unreviewed']),
  reviewedAt: z.string().nullable(),
});

export const siteReviewPathSchema = z.object({ id: uuid, siteId: uuid });
export const siteReviewSchema = z.object({ reviewedAt: z.string() });
