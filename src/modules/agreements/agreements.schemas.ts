import { z } from 'zod';

const uuid = z.string().uuid('No es un identificador válido.');

export const createAgreementSchema = z.object({
  supervisorId: uuid,
  description: z.string().trim().min(3, 'Describe el acuerdo.').max(500),
  amountCents: z
    .number()
    .int('El monto va en centavos.')
    .positive('El monto debe ser mayor a cero.'),
  beneficiary: z.string().trim().max(120).nullable().optional(),
});

export const decideAgreementSchema = z.object({
  decision: z.enum(['approved', 'rejected']),
  reason: z.string().trim().max(500).nullable().optional(),
});

export const agreementSchema = z.object({
  id: z.string(),
  weekId: z.string(),
  description: z.string(),
  amountCents: z.number().int(),
  beneficiary: z.string().nullable(),
  status: z.enum(['pending', 'approved', 'rejected']),
  decidedBy: z.string().nullable(),
  decidedAt: z.string().nullable(),
  isLate: z.boolean(),
  cancelledAt: z.string().nullable(),
  cancelReason: z.string().nullable(),
  createdAt: z.string(),
  supervisor: z.object({ id: z.string(), name: z.string() }),
});
