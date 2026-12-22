import { Router } from 'express';
import { z } from 'zod';
import { requireAuth } from '../../core/auth.js';
import { asyncHandler, ok, validate } from '../../core/http.js';
import { dataResponse, errorResponseSchema, registerOperation } from '../../core/openapi.js';
import { findWeek, getAttendanceMatrix, openWeek, saveAttendance } from './attendance.service.js';
import { getSiteProgress, markSiteReviewed, unmarkSiteReviewed } from './site-progress.service.js';
import {
  matrixQuerySchema,
  matrixSchema,
  openWeekResponseSchema,
  openWeekSchema,
  saveAttendanceResponseSchema,
  saveAttendanceSchema,
  siteProgressQuerySchema,
  siteProgressSchema,
  siteReviewPathSchema,
  siteReviewSchema,
  weekQuerySchema,
  weekSchema,
} from './attendance.schemas.js';

export const attendanceRouter = Router();

const errorResponse = { content: { 'application/json': { schema: errorResponseSchema } } };
const auditContext = (req: { user?: { id?: string } | null }) => ({ userId: req.user?.id ?? null });
const weekPath = z.object({ id: z.string().uuid() });

// ------------------------------------------------------------------ weeks

registerOperation('get', '/weeks', {
  summary: 'La semana de una fecha, si ya está abierta',
  description: 'Sprint 3. Leer nunca abre una semana: devuelve null si todavía no existe (BR-01).',
  tags: ['attendance'],
  requestParams: { query: weekQuerySchema },
  responses: {
    200: {
      description: 'La semana, o null',
      content: { 'application/json': { schema: dataResponse(weekSchema.nullable()) } },
    },
    422: { description: 'Fecha inválida', ...errorResponse },
  },
});

attendanceRouter.get(
  '/weeks',
  requireAuth,
  asyncHandler(async (req, res) => {
    const query = validate(weekQuerySchema, req.query);
    ok(res, await findWeek(query.date));
  }),
);

registerOperation('post', '/weeks', {
  summary: 'Abrir la semana de una fecha',
  description:
    'Sprint 3. Si ya existe, la devuelve sin tocarla. Al crearla, en las obras que siguen en papel ' +
    'escribe lunes a viernes en 1, sábado en 0.5 y domingo en 0 (BR-01, BR-20), en la obra donde ' +
    'estuvo cada línea de pago ese día (BR-05). El corte queda el viernes a las 12:00 del centro de ' +
    'México (BR-07).',
  tags: ['attendance'],
  requestBody: { content: { 'application/json': { schema: openWeekSchema } } },
  responses: {
    200: {
      description: 'La semana, y si se acaba de crear',
      content: { 'application/json': { schema: dataResponse(openWeekResponseSchema) } },
    },
    422: { description: 'Fecha inválida', ...errorResponse },
  },
});

attendanceRouter.post(
  '/weeks',
  requireAuth,
  asyncHandler(async (req, res) => {
    const body = validate(openWeekSchema, req.body);
    ok(res, await openWeek(body.date, auditContext(req)));
  }),
);

// ------------------------------------------------------------------ the matrix

registerOperation('get', '/weeks/{id}/attendance', {
  summary: 'La matriz de asistencia de una obra',
  description:
    'Sprint 3. Personas × días con extras, días y total en esa obra. Los días que la persona pasó ' +
    'en otra obra llegan en `elsewhere` para mostrarlos en gris (BR-05).',
  tags: ['attendance'],
  requestParams: { path: weekPath, query: matrixQuerySchema },
  responses: {
    200: {
      description: 'La matriz',
      content: { 'application/json': { schema: dataResponse(matrixSchema) } },
    },
    404: { description: 'No existe la semana o la obra', ...errorResponse },
  },
});

attendanceRouter.get(
  '/weeks/:id/attendance',
  requireAuth,
  asyncHandler(async (req, res) => {
    const { id } = validate(weekPath, req.params);
    const query = validate(matrixQuerySchema, req.query);
    ok(res, await getAttendanceMatrix(id, query.siteId));
  }),
);

registerOperation('post', '/weeks/{id}/attendance', {
  summary: 'Guardar cambios de la matriz por lote',
  description:
    'Sprint 3. Todo el lote se guarda o nada. Nadie suma más de un día entre dos obras en el mismo ' +
    'día y puesto (BR-03). Una semana cerrada no se edita (BR-09). Lo que llega después del corte ' +
    'queda marcado como tardío (BR-07).',
  tags: ['attendance'],
  requestParams: { path: weekPath },
  requestBody: { content: { 'application/json': { schema: saveAttendanceSchema } } },
  responses: {
    200: {
      description: 'Cuántos cambios se guardaron',
      content: { 'application/json': { schema: dataResponse(saveAttendanceResponseSchema) } },
    },
    404: { description: 'No existe la semana, la obra o la línea de pago', ...errorResponse },
    422: { description: 'BR-03, semana cerrada o datos inválidos', ...errorResponse },
  },
});

attendanceRouter.post(
  '/weeks/:id/attendance',
  requireAuth,
  asyncHandler(async (req, res) => {
    const { id } = validate(weekPath, req.params);
    const body = validate(saveAttendanceSchema, req.body);
    ok(res, await saveAttendance(id, body.changes, auditContext(req)));
  }),
);

// ------------------------------------------------------------------ progress by site

registerOperation('get', '/weeks/{id}/progress', {
  summary: 'Avance de la asistencia por obra',
  description:
    'Cada obra activa con su gente, sus pendientes (firmas sin salida BR-18, conflictos BR-03, ' +
    'personas sin sueldo BR-06) y si alguien ya la revisó. Una revisión deja de contar en cuanto ' +
    'cambia algo de esa obra en la semana.',
  tags: ['attendance'],
  requestParams: { path: weekPath, query: siteProgressQuerySchema },
  responses: {
    200: {
      description: 'Las obras, por nombre',
      content: { 'application/json': { schema: dataResponse(z.array(siteProgressSchema)) } },
    },
    404: { description: 'No existe la semana', ...errorResponse },
  },
});

attendanceRouter.get(
  '/weeks/:id/progress',
  requireAuth,
  asyncHandler(async (req, res) => {
    const { id } = validate(weekPath, req.params);
    const query = validate(siteProgressQuerySchema, req.query);
    ok(res, await getSiteProgress(id, query.supervisorId));
  }),
);

registerOperation('post', '/weeks/{id}/sites/{siteId}/review', {
  summary: 'Marcar la asistencia de una obra como revisada',
  description: 'Queda en el historial (BR-16). Una semana cerrada no se toca (BR-09).',
  tags: ['attendance'],
  requestParams: { path: siteReviewPathSchema },
  responses: {
    200: {
      description: 'Revisada',
      content: { 'application/json': { schema: dataResponse(siteReviewSchema) } },
    },
    404: { description: 'No existe la semana o la obra', ...errorResponse },
    422: { description: 'Semana cerrada', ...errorResponse },
  },
});

attendanceRouter.post(
  '/weeks/:id/sites/:siteId/review',
  requireAuth,
  asyncHandler(async (req, res) => {
    const { id, siteId } = validate(siteReviewPathSchema, req.params);
    ok(res, await markSiteReviewed(id, siteId, auditContext(req)));
  }),
);

registerOperation('delete', '/weeks/{id}/sites/{siteId}/review', {
  summary: 'Quitar la marca de revisada',
  description: 'La obra vuelve a la lista de pendientes. Queda en el historial (BR-16).',
  tags: ['attendance'],
  requestParams: { path: siteReviewPathSchema },
  responses: {
    200: {
      description: 'Sin marca',
      content: { 'application/json': { schema: dataResponse(z.object({ removed: z.literal(true) })) } },
    },
    404: { description: 'No existe la semana', ...errorResponse },
    422: { description: 'Semana cerrada', ...errorResponse },
  },
});

attendanceRouter.delete(
  '/weeks/:id/sites/:siteId/review',
  requireAuth,
  asyncHandler(async (req, res) => {
    const { id, siteId } = validate(siteReviewPathSchema, req.params);
    await unmarkSiteReviewed(id, siteId, auditContext(req));
    ok(res, { removed: true as const });
  }),
);
