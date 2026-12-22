import { Router } from 'express';
import { requireAuth } from '../../core/auth.js';
import { asyncHandler, ok } from '../../core/http.js';
import { dataResponse, registerOperation } from '../../core/openapi.js';
import { usageSchema } from './usage.schemas.js';
import { getUsage } from './usage.service.js';

export const usageRouter = Router();

registerOperation('get', '/usage', {
  summary: 'Espacio usado del plan',
  description:
    'Cuánto ocupan la base de datos y los archivos (firmas) frente a los límites del plan de ' +
    'Supabase, para avisar antes de llegar a ellos.',
  tags: ['health'],
  responses: {
    200: {
      description: 'El uso',
      content: { 'application/json': { schema: dataResponse(usageSchema) } },
    },
  },
});

usageRouter.get(
  '/usage',
  requireAuth,
  asyncHandler(async (_req, res) => ok(res, await getUsage())),
);
