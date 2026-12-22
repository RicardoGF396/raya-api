import { Router } from 'express';
import { z } from 'zod';
import { requireAuth } from '../../core/auth.js';
import { asyncHandler, ok, validate } from '../../core/http.js';
import { dataResponse, errorResponseSchema, registerOperation } from '../../core/openapi.js';
import {
  createPosition,
  deletePosition,
  listPositions,
  renamePosition,
} from './positions.service.js';
import { positionNameSchema, positionPathSchema, positionSchema } from './positions.schemas.js';

export const positionsRouter = Router();

const errorResponse = { content: { 'application/json': { schema: errorResponseSchema } } };
const auditContext = (req: { user?: { id?: string } | null }) => ({ userId: req.user?.id ?? null });

registerOperation('get', '/positions', {
  summary: 'Puestos',
  description:
    'El catálogo que ofrece el selector de puesto, con cuántas personas tienen cada uno.',
  tags: ['catalog'],
  responses: {
    200: {
      description: 'Los puestos, por nombre',
      content: { 'application/json': { schema: dataResponse(z.array(positionSchema)) } },
    },
  },
});

positionsRouter.get(
  '/positions',
  requireAuth,
  asyncHandler(async (_req, res) => {
    ok(res, await listPositions());
  }),
);

registerOperation('post', '/positions', {
  summary: 'Crear un puesto',
  tags: ['catalog'],
  requestBody: { content: { 'application/json': { schema: positionNameSchema } } },
  responses: {
    201: {
      description: 'Puesto creado',
      content: { 'application/json': { schema: dataResponse(positionSchema) } },
    },
    409: {
      description: 'Ya existe, escrito igual o con otros acentos o mayúsculas',
      ...errorResponse,
    },
  },
});

positionsRouter.post(
  '/positions',
  requireAuth,
  asyncHandler(async (req, res) => {
    const { name } = validate(positionNameSchema, req.body);
    ok(res, await createPosition(name, auditContext(req)), 201);
  }),
);

registerOperation('patch', '/positions/{id}', {
  summary: 'Renombrar un puesto',
  description:
    'Cambia el nombre aquí y en cada línea de pago que lo tiene, en una sola transacción (BR-16).',
  tags: ['catalog'],
  requestParams: { path: positionPathSchema },
  requestBody: { content: { 'application/json': { schema: positionNameSchema } } },
  responses: {
    200: {
      description: 'Puesto renombrado',
      content: { 'application/json': { schema: dataResponse(positionSchema) } },
    },
    404: { description: 'No existe', ...errorResponse },
    409: { description: 'Ya existe otro puesto con ese nombre', ...errorResponse },
  },
});

positionsRouter.patch(
  '/positions/:id',
  requireAuth,
  asyncHandler(async (req, res) => {
    const { id } = validate(positionPathSchema, req.params);
    const { name } = validate(positionNameSchema, req.body);
    ok(res, await renamePosition(id, name, auditContext(req)));
  }),
);

registerOperation('delete', '/positions/{id}', {
  summary: 'Eliminar un puesto',
  description: 'Solo mientras nadie lo tenga; con personas se puede renombrar, no eliminar.',
  tags: ['catalog'],
  requestParams: { path: positionPathSchema },
  responses: {
    200: {
      description: 'Eliminado',
      content: {
        'application/json': { schema: dataResponse(z.object({ deleted: z.literal(true) })) },
      },
    },
    404: { description: 'No existe', ...errorResponse },
    409: { description: 'Alguien lo tiene', ...errorResponse },
  },
});

positionsRouter.delete(
  '/positions/:id',
  requireAuth,
  asyncHandler(async (req, res) => {
    const { id } = validate(positionPathSchema, req.params);
    await deletePosition(id, auditContext(req));
    ok(res, { deleted: true as const });
  }),
);
