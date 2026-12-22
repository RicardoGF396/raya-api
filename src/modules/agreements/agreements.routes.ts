import { Router } from 'express';
import { z } from 'zod';
import { requireAuth } from '../../core/auth.js';
import { asyncHandler, ok, validate } from '../../core/http.js';
import { dataResponse, errorResponseSchema, registerOperation } from '../../core/openapi.js';
import { cancelSchema, idPath, weekQuerySchema } from '../expenses/expenses.schemas.js';
import {
  cancelAgreement,
  createAgreement,
  decideAgreement,
  listAgreements,
} from './agreements.service.js';
import {
  agreementSchema,
  createAgreementSchema,
  decideAgreementSchema,
} from './agreements.schemas.js';

export const agreementsRouter = Router();

const errorResponse = { content: { 'application/json': { schema: errorResponseSchema } } };
const auditContext = (req: { user?: { id?: string } | null }) => ({ userId: req.user?.id ?? null });
const json = <T extends z.ZodTypeAny>(schema: T) => ({
  content: { 'application/json': { schema } },
});
const weekClosed = {
  description: 'La semana está cerrada, o el registro ya no se puede cambiar',
  ...errorResponse,
};

registerOperation('get', '/agreements', {
  summary: 'Los acuerdos de una semana',
  description: 'Sprint 5. Por residente; pendientes, autorizados y rechazados (BR-14).',
  tags: ['agreements'],
  requestParams: { query: weekQuerySchema },
  responses: {
    200: { description: 'Listo', ...json(dataResponse(z.array(agreementSchema))) },
  },
});

agreementsRouter.get(
  '/agreements',
  requireAuth,
  asyncHandler(async (req, res) => {
    const { weekId } = validate(weekQuerySchema, req.query);
    ok(res, await listAgreements(weekId));
  }),
);

registerOperation('post', '/agreements', {
  summary: 'Registrar un acuerdo',
  description:
    'Sprint 5. No suma a ninguna obra (BR-14). Cae en la semana de hoy; después del corte, en la siguiente (BR-07).',
  tags: ['agreements'],
  requestBody: json(createAgreementSchema),
  responses: {
    201: { description: 'Listo', ...json(dataResponse(agreementSchema)) },
    404: { description: 'No existe', ...errorResponse },
    422: weekClosed,
  },
});

agreementsRouter.post(
  '/agreements',
  requireAuth,
  asyncHandler(async (req, res) => {
    const body = validate(createAgreementSchema, req.body);
    ok(res, await createAgreement(body, auditContext(req)), 201);
  }),
);

registerOperation('post', '/agreements/{id}/decide', {
  summary: 'Autorizar o rechazar un acuerdo',
  description:
    'Sprint 5. Guarda quién decidió y cuándo. Se puede cambiar mientras la semana siga abierta; cada cambio queda en el historial. Solo los autorizados se pagan (BR-14).',
  tags: ['agreements'],
  requestParams: { path: idPath },
  requestBody: json(decideAgreementSchema),
  responses: {
    200: { description: 'Listo', ...json(dataResponse(agreementSchema)) },
    404: { description: 'No existe', ...errorResponse },
    422: weekClosed,
  },
});

agreementsRouter.post(
  '/agreements/:id/decide',
  requireAuth,
  asyncHandler(async (req, res) => {
    const { id } = validate(idPath, req.params);
    const { decision, reason } = validate(decideAgreementSchema, req.body);
    ok(res, await decideAgreement(id, decision, { ...auditContext(req), reason }));
  }),
);

registerOperation('post', '/agreements/{id}/cancel', {
  summary: 'Cancelar un acuerdo',
  description: 'Sprint 5. Deja de contar; el motivo queda en el historial.',
  tags: ['agreements'],
  requestParams: { path: idPath },
  requestBody: json(cancelSchema),
  responses: {
    200: { description: 'Listo', ...json(dataResponse(agreementSchema)) },
    404: { description: 'No existe', ...errorResponse },
    422: weekClosed,
  },
});

agreementsRouter.post(
  '/agreements/:id/cancel',
  requireAuth,
  asyncHandler(async (req, res) => {
    const { id } = validate(idPath, req.params);
    const { reason } = validate(cancelSchema, req.body);
    ok(res, await cancelAgreement(id, reason, auditContext(req)));
  }),
);
