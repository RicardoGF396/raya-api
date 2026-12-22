import { Router } from 'express';
import { z } from 'zod';
import { requireAuth } from '../../core/auth.js';
import { asyncHandler, ok, validate } from '../../core/http.js';
import { dataResponse, errorResponseSchema, registerOperation } from '../../core/openapi.js';
import {
  cancelExpense,
  createExpense,
  listExpenses,
  reviewExpense,
  updateExpense,
} from './expenses.service.js';
import {
  cancelSchema,
  createExpenseSchema,
  expenseSchema,
  idPath,
  updateExpenseSchema,
  weekQuerySchema,
} from './expenses.schemas.js';

export const expensesRouter = Router();

const errorResponse = { content: { 'application/json': { schema: errorResponseSchema } } };
const auditContext = (req: { user?: { id?: string } | null }) => ({ userId: req.user?.id ?? null });
const json = <T extends z.ZodTypeAny>(schema: T) => ({
  content: { 'application/json': { schema } },
});
const weekClosed = {
  description: 'La semana está cerrada, o el registro ya no se puede cambiar',
  ...errorResponse,
};

registerOperation('get', '/expenses', {
  summary: 'Los gastos de una semana',
  description:
    'Sprint 5. Con su folio, obra, residente y estado; los cancelados también, marcados.',
  tags: ['expenses'],
  requestParams: { query: weekQuerySchema },
  responses: {
    200: { description: 'Listo', ...json(dataResponse(z.array(expenseSchema))) },
  },
});

expensesRouter.get(
  '/expenses',
  requireAuth,
  asyncHandler(async (req, res) => {
    const { weekId } = validate(weekQuerySchema, req.query);
    ok(res, await listExpenses(weekId));
  }),
);

registerOperation('post', '/expenses', {
  summary: 'Registrar un gasto',
  description:
    'Sprint 5. Recibe un folio consecutivo G-0001 que no se reutiliza (BR-11). Cae en la semana de hoy; después del corte del viernes, en la siguiente y marcado como tardío (BR-07).',
  tags: ['expenses'],
  requestBody: json(createExpenseSchema),
  responses: {
    201: { description: 'Listo', ...json(dataResponse(expenseSchema)) },
    404: { description: 'No existe', ...errorResponse },
    422: weekClosed,
  },
});

expensesRouter.post(
  '/expenses',
  requireAuth,
  asyncHandler(async (req, res) => {
    const body = validate(createExpenseSchema, req.body);
    ok(res, await createExpense(body, auditContext(req)), 201);
  }),
);

registerOperation('patch', '/expenses/{id}', {
  summary: 'Corregir un gasto',
  description:
    'Sprint 5. Solo mientras no esté revisado ni cancelado y su semana siga abierta. El folio no cambia.',
  tags: ['expenses'],
  requestParams: { path: idPath },
  requestBody: json(updateExpenseSchema),
  responses: {
    200: { description: 'Listo', ...json(dataResponse(expenseSchema)) },
    404: { description: 'No existe', ...errorResponse },
    422: weekClosed,
  },
});

expensesRouter.patch(
  '/expenses/:id',
  requireAuth,
  asyncHandler(async (req, res) => {
    const { id } = validate(idPath, req.params);
    const body = validate(updateExpenseSchema, req.body);
    ok(res, await updateExpense(id, body, auditContext(req)));
  }),
);

registerOperation('post', '/expenses/{id}/review', {
  summary: 'Marcar un gasto como revisado',
  description: 'Sprint 5. Después ya no se edita; si estaba mal, se cancela y se captura otro.',
  tags: ['expenses'],
  requestParams: { path: idPath },
  responses: {
    200: { description: 'Listo', ...json(dataResponse(expenseSchema)) },
    404: { description: 'No existe', ...errorResponse },
    422: weekClosed,
  },
});

expensesRouter.post(
  '/expenses/:id/review',
  requireAuth,
  asyncHandler(async (req, res) => {
    const { id } = validate(idPath, req.params);
    ok(res, await reviewExpense(id, auditContext(req)));
  }),
);

registerOperation('post', '/expenses/{id}/cancel', {
  summary: 'Cancelar un gasto',
  description:
    'Sprint 5. Deja de sumar y conserva su folio, que ya está escrito en el ticket (BR-11). El motivo queda en el historial.',
  tags: ['expenses'],
  requestParams: { path: idPath },
  requestBody: json(cancelSchema),
  responses: {
    200: { description: 'Listo', ...json(dataResponse(expenseSchema)) },
    404: { description: 'No existe', ...errorResponse },
    422: weekClosed,
  },
});

expensesRouter.post(
  '/expenses/:id/cancel',
  requireAuth,
  asyncHandler(async (req, res) => {
    const { id } = validate(idPath, req.params);
    const { reason } = validate(cancelSchema, req.body);
    ok(res, await cancelExpense(id, reason, auditContext(req)));
  }),
);
