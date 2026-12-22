import { z } from 'zod';

const uuid = z.string().uuid('No es un identificador válido.');

export const payItemTypeSchema = z.enum([
  'transport_allowance',
  'bonus',
  'back_pay',
  'shortage',
  'extra',
]);

export const createPayItemSchema = z.object({
  weekId: uuid,
  payLineId: uuid,
  siteId: uuid,
  type: payItemTypeSchema,
  // BR-10: always positive; a shortage subtracts when the payroll adds it up.
  amountCents: z
    .number()
    .int('El monto va en centavos.')
    .positive('El monto debe ser mayor a cero.'),
  reason: z.string().trim().min(3, 'Escribe el motivo.').max(500),
});

export const payItemSchema = z.object({
  id: z.string(),
  weekId: z.string(),
  type: payItemTypeSchema,
  amountCents: z.number().int(),
  reason: z.string().nullable(),
  cancelledAt: z.string().nullable(),
  cancelReason: z.string().nullable(),
  createdAt: z.string(),
  site: z.object({ id: z.string(), name: z.string() }),
  payLine: z.object({
    id: z.string(),
    position: z.string(),
    worker: z.object({ id: z.string(), fullName: z.string(), alias: z.string().nullable() }),
  }),
});
