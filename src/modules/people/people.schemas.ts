import { z } from 'zod';

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Usa el formato AAAA-MM-DD.');
const uuid = z.string().uuid('No es un identificador válido.');

// ------------------------------------------------------------------ search

export const searchQuerySchema = z.object({
  q: z.string().min(2, 'Escribe al menos dos letras para buscar.'),
  limit: z.coerce.number().int().min(1).max(50).default(20),
  includeInactive: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
});

export const searchHitSchema = z.object({
  id: z.string(),
  fullName: z.string(),
  alias: z.string().nullable(),
  active: z.boolean(),
  payLines: z.array(
    z.object({
      id: z.string(),
      position: z.string(),
      weeklyWageCents: z.number().int().nullable(),
      siteName: z.string().nullable(),
      supervisorName: z.string().nullable(),
    }),
  ),
});

// ------------------------------------------------------------------ the card

export const workerCardSchema = z.object({
  id: z.string(),
  fullName: z.string(),
  alias: z.string().nullable(),
  active: z.boolean(),
  contractReceived: z.boolean(),
  payLines: z.array(
    z.object({
      id: z.string(),
      position: z.string(),
      active: z.boolean(),
      currentSite: z.object({ id: z.string(), name: z.string() }).nullable(),
      supervisorName: z.string().nullable(),
      wageHistory: z.array(
        z.object({
          id: z.string(),
          amountCents: z.number().int(),
          revision: z.number().int(),
          weekStartsOn: z.string(),
          authorizedBy: z.string(),
          authorizedAt: z.string(),
          reason: z.string().nullable(),
          inForce: z.boolean(),
        }),
      ),
      transfers: z.array(
        z.object({
          id: z.string(),
          fromSiteName: z.string().nullable(),
          toSiteName: z.string(),
          effectiveDate: z.string(),
          reason: z.string().nullable(),
        }),
      ),
    }),
  ),
});

export const weekViewQuerySchema = z.object({ weekStart: isoDate });

export const dayAssignmentSchema = z.object({
  date: z.string(),
  dayIndex: z.number().int(),
  siteId: z.string().nullable(),
  siteName: z.string().nullable(),
});

// ------------------------------------------------------------------ transfers

export const transferRequestSchema = z.object({
  payLineId: uuid,
  toSiteId: uuid,
  effectiveDate: isoDate,
  reason: z.string().max(300).optional().nullable(),
});

export const transferResponseSchema = z.object({
  id: z.string(),
  fromSiteId: z.string().nullable(),
  toSiteId: z.string(),
  effectiveDate: z.string(),
  reassignedDays: z.number().int(),
});

// ------------------------------------------------------------------ wages

export const wageRequestSchema = z.object({
  payLineId: uuid,
  amountCents: z.number().int().positive('El sueldo debe ser mayor que cero.'),
  effectiveWeekStart: isoDate,
  authorizedBy: z.string().min(1, 'Escribe quién autorizó el sueldo.'),
  authorizedAt: z.string().datetime().optional(),
  reason: z.string().max(300).optional().nullable(),
});

export const wageResponseSchema = z.object({
  id: z.string(),
  amountCents: z.number().int(),
  revision: z.number().int(),
  effectiveWeekStart: z.string(),
  corrects: z
    .object({ revision: z.number().int(), amountCents: z.number().int(), authorizedBy: z.string() })
    .nullable(),
});

// ------------------------------------------------------------------ catalog

export const supervisorSchema = z.object({
  id: z.string(),
  name: z.string(),
  active: z.boolean(),
});

export const siteSchema = z.object({
  id: z.string(),
  name: z.string(),
  address: z.string().nullable(),
  active: z.boolean(),
  signatureCapture: z.boolean(),
  supervisor: z.object({ id: z.string(), name: z.string() }).nullable(),
});

export const createSupervisorSchema = z.object({ name: z.string().min(1) });

export const createSiteSchema = z.object({
  name: z.string().min(1),
  address: z.string().max(300).optional().nullable(),
  supervisorId: uuid.optional().nullable(),
  signatureCapture: z.boolean().optional(),
});

export const updateSiteSchema = z.object({
  name: z.string().min(1).optional(),
  address: z.string().max(300).optional().nullable(),
  supervisorId: uuid.optional().nullable(),
  signatureCapture: z.boolean().optional(),
  active: z.boolean().optional(),
});

export const createWorkerSchema = z.object({
  fullName: z.string().min(1, 'Escribe el nombre completo.'),
  alias: z.string().max(80).optional().nullable(),
  position: z.string().min(1, 'Escribe el puesto.'),
  siteId: uuid.optional().nullable(),
  /// Sent back after a person has looked at the near-matches and said it is somebody else.
  ignoreSimilar: z.boolean().optional(),
});

export const createWorkerResponseSchema = z.object({
  worker: z.object({ id: z.string(), fullName: z.string() }).nullable(),
  similar: z.array(
    z.object({ id: z.string(), fullName: z.string(), similarity: z.number() }),
  ),
});

export const setActiveSchema = z.object({ active: z.boolean() });

export const listQuerySchema = z.object({
  includeInactive: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
});
