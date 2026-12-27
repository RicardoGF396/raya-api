import { Router } from 'express';
import { env, stage } from '../../config/env.js';
import { optionalAuth } from '../../core/auth.js';
import { asyncHandler } from '../../core/http.js';
import { dataResponse, errorResponseSchema, registerOperation } from '../../core/openapi.js';
import { checkDatabase } from './health.service.js';
import { healthResponseSchema, type HealthResponse } from './health.schemas.js';

export const healthRouter = Router();

registerOperation('get', '/health', {
  summary: 'Estado de la API y de la base de datos',
  description:
    'Sprint 0. Responde sin sesión; cuando la petición trae un token válido incluye al usuario.',
  tags: ['health'],
  security: [],
  responses: {
    200: {
      description: 'La API responde',
      content: { 'application/json': { schema: dataResponse(healthResponseSchema) } },
    },
    503: {
      description: 'La base de datos no responde',
      content: { 'application/json': { schema: errorResponseSchema } },
    },
  },
});

healthRouter.get(
  '/health',
  optionalAuth,
  asyncHandler(async (req, res) => {
    const database = await checkDatabase();
    const body: HealthResponse = {
      status: database === 'up' ? 'ok' : 'degraded',
      version: process.env.npm_package_version ?? '0.1.0',
      environment: env.NODE_ENV,
      stage,
      database,
      user: req.user ? { id: req.user.id, email: req.user.email } : null,
      timestamp: new Date().toISOString(),
    };
    res.status(database === 'up' ? 200 : 503).json({ data: body });
  }),
);
