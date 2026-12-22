import { Router } from 'express';
import { z } from 'zod';
import { requireAuth } from '../../core/auth.js';
import { asyncHandler, ok, validate } from '../../core/http.js';
import { dataResponse, errorResponseSchema, registerOperation } from '../../core/openapi.js';
import { cancelSchema, idPath, weekQuerySchema } from '../expenses/expenses.schemas.js';
import { cancelPayItem, createPayItem, listPayItems } from './pay-items.service.js';
import { createPayItemSchema, payItemSchema } from './pay-items.schemas.js';

export const payItemsRouter = Router();

const errorResponse = { content: { 'application/json': { schema: errorResponseSchema } } };
const auditContext = (req: { user?: { id?: string } | null }) => ({ userId: req.user?.id ?? null });
const json = <T extends z.ZodTypeAny>(schema: T) => ({
  content: { 'application/json': { schema } },
});
const weekClosed = {
  description: 'La semana está cerrada, o el registro ya no se puede cambiar',
  ...errorResponse,
};

registerOperation('get', '/pay-items', {
  summary: 'Los conceptos por persona de una semana',
  description:
    'Sprint 5. Apoyo de pasaje, bono, reposición, faltante y extra (BR-10), con su obra y motivo.',
  tags: ['pay-items'],
  requestParams: { query: weekQuerySchema },
  responses: {
    200: { description: 'Listo', ...json(dataResponse(z.array(payItemSchema))) },
  },
});

payItemsRouter.get(
  '/pay-items',
  requireAuth,
  asyncHandler(async (req, res) => {
    const { weekId } = validate(weekQuerySchema, req.query);
    ok(res, await listPayItems(weekId));
  }),
);

registerOperation('post', '/pay-items', {
  summary: 'Registrar un concepto',
  description:
    'Sprint 5. El monto va positivo; el faltante resta al calcular (BR-10). Solo en una semana abierta.',
  tags: ['pay-items'],
  requestBody: json(createPayItemSchema),
  responses: {
    201: { description: 'Listo', ...json(dataResponse(payItemSchema)) },
    404: { description: 'No existe', ...errorResponse },
    422: weekClosed,
  },
});

payItemsRouter.post(
  '/pay-items',
  requireAuth,
  asyncHandler(async (req, res) => {
    const body = validate(createPayItemSchema, req.body);
    ok(res, await createPayItem(body, auditContext(req)), 201);
  }),
);

registerOperation('post', '/pay-items/{id}/cancel', {
  summary: 'Cancelar un concepto',
  description: 'Sprint 5. Deja de sumar; el motivo queda en el historial.',
  tags: ['pay-items'],
  requestParams: { path: idPath },
  requestBody: json(cancelSchema),
  responses: {
    200: { description: 'Listo', ...json(dataResponse(payItemSchema)) },
    404: { description: 'No existe', ...errorResponse },
    422: weekClosed,
  },
});

payItemsRouter.post(
  '/pay-items/:id/cancel',
  requireAuth,
  asyncHandler(async (req, res) => {
    const { id } = validate(idPath, req.params);
    const { reason } = validate(cancelSchema, req.body);
    ok(res, await cancelPayItem(id, reason, auditContext(req)));
  }),
);
