import { z } from 'zod';

const uuid = z.string().uuid('No es un identificador válido.');
const amount = z
  .number()
  .int('El monto va en centavos.')
  .positive('El monto debe ser mayor a cero.');

export const expenseCategorySchema = z.enum([
  'material',
  'tool',
  'water_truck',
  'cleaning',
  'fuel',
  'freight',
  'repair',
  'other',
]);
export const paymentMethodSchema = z.enum(['cash_reimbursement', 'fuel_voucher', 'company_paid']);

export const weekQuerySchema = z.object({ weekId: uuid });
export const idPath = z.object({ id: uuid });

export const createExpenseSchema = z.object({
  siteId: uuid,
  category: expenseCategorySchema,
  amountCents: amount,
  paidBy: z.string().trim().min(1, 'Escribe quién pagó.').max(120),
  paymentMethod: paymentMethodSchema,
  description: z.string().trim().max(500).nullable().optional(),
});

export const updateExpenseSchema = createExpenseSchema.partial();

export const cancelSchema = z.object({
  reason: z.string().trim().min(5, 'Escribe por qué se cancela.').max(500),
});

export const expenseSchema = z.object({
  id: z.string(),
  weekId: z.string(),
  referenceNumber: z.string(),
  category: expenseCategorySchema,
  description: z.string().nullable(),
  amountCents: z.number().int(),
  paidBy: z.string(),
  paymentMethod: paymentMethodSchema,
  status: z.enum(['pending', 'reviewed']),
  isLate: z.boolean(),
  cancelledAt: z.string().nullable(),
  cancelReason: z.string().nullable(),
  createdAt: z.string(),
  site: z.object({
    id: z.string(),
    name: z.string(),
    supervisor: z.object({ id: z.string(), name: z.string() }).nullable(),
  }),
});
