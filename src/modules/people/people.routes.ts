import { Router } from 'express';
import { z } from 'zod';
import { requireAuth } from '../../core/auth.js';
import { asyncHandler, ok, validate } from '../../core/http.js';
import { dataResponse, errorResponseSchema, registerOperation } from '../../core/openapi.js';
import { AppError } from '../../core/errors.js';
import { getPayLineWeek, getWorkerCard, listWorkers, searchWorkers } from './people.service.js';
import { createTransfer } from './transfers.service.js';
import { authorizeWeeklyWage } from './wages.service.js';
import {
  createSite,
  createSupervisor,
  createWorker,
  listSites,
  listSupervisors,
  updateSupervisor,
  updateWorker,
  updateSite,
} from './catalog.service.js';
import {
  createSiteSchema,
  createSupervisorSchema,
  createWorkerResponseSchema,
  createWorkerSchema,
  dayAssignmentSchema,
  listQuerySchema,
  searchHitSchema,
  searchQuerySchema,
  updatedWorkerSchema,
  updateSupervisorSchema,
  updateWorkerSchema,
  siteSchema,
  supervisorSchema,
  transferRequestSchema,
  transferResponseSchema,
  updateSiteSchema,
  wageRequestSchema,
  wageResponseSchema,
  weekViewQuerySchema,
  workerCardSchema,
  workerListQuerySchema,
  workerListSchema,
} from './people.schemas.js';

export const peopleRouter = Router();

const errorResponse = { content: { 'application/json': { schema: errorResponseSchema } } };
const auditContext = (req: { user?: { id?: string } | null }) => ({ userId: req.user?.id ?? null });

// ------------------------------------------------------------------ search

registerOperation('get', '/workers/search', {
  summary: 'Buscar a una persona por parte de su nombre',
  description:
    'Sprint 2. Busca sobre el nombre normalizado, así que no hace falta escribir acentos ni ' +
    'mayúsculas: "juan per" encuentra a Juan Pérez.',
  tags: ['people'],
  requestParams: { query: searchQuerySchema },
  responses: {
    200: {
      description: 'Resultados ordenados por parecido',
      content: { 'application/json': { schema: dataResponse(z.array(searchHitSchema)) } },
    },
    400: { description: 'Búsqueda inválida', ...errorResponse },
  },
});

peopleRouter.get(
  '/workers/search',
  requireAuth,
  asyncHandler(async (req, res) => {
    const query = validate(searchQuerySchema, req.query);
    const hits = await searchWorkers(query.q, {
      limit: query.limit,
      includeInactive: query.includeInactive,
    });
    ok(res, hits);
  }),
);

// ------------------------------------------------------------------ the list

registerOperation('get', '/workers', {
  summary: 'Lista de trabajadores, por páginas',
  description:
    'La tabla de Trabajadores. Pagina y filtra en el servidor: por nombre (sin acentos ni ' +
    'mayúsculas), estado, obra, residente y quién no tiene sueldo todavía (BR-06). Ordena por nombre.',
  tags: ['people'],
  requestParams: { query: workerListQuerySchema },
  responses: {
    200: {
      description: 'Una página de la lista y el total que coincide',
      content: { 'application/json': { schema: dataResponse(workerListSchema) } },
    },
    400: { description: 'Filtros inválidos', ...errorResponse },
    401: { description: 'Sin sesión', ...errorResponse },
  },
});

peopleRouter.get(
  '/workers',
  requireAuth,
  asyncHandler(async (req, res) => {
    const query = validate(workerListQuerySchema, req.query);
    ok(res, await listWorkers(query));
  }),
);

// ------------------------------------------------------------------ the card

registerOperation('get', '/workers/{id}', {
  summary: 'Ficha de la persona',
  description:
    'Sprint 2. Líneas de pago, historial de sueldos con sus autorizaciones y los movimientos ' +
    'entre obras.',
  tags: ['people'],
  requestParams: { path: z.object({ id: z.string().uuid() }) },
  responses: {
    200: {
      description: 'La ficha',
      content: { 'application/json': { schema: dataResponse(workerCardSchema) } },
    },
    404: { description: 'No existe', ...errorResponse },
  },
});

peopleRouter.get(
  '/workers/:id',
  requireAuth,
  asyncHandler(async (req, res) => {
    const card = await getWorkerCard(req.params.id as string);
    if (!card) throw AppError.notFound('No encontramos a esa persona.');
    ok(res, card);
  }),
);

registerOperation('get', '/pay-lines/{id}/week', {
  summary: 'En qué obra estuvo cada día de la semana',
  description:
    'Sprint 2. Se calcula desde el historial de movimientos: un cambio de obra no reescribe los ' +
    'días anteriores (BR-05).',
  tags: ['people'],
  requestParams: {
    path: z.object({ id: z.string().uuid() }),
    query: weekViewQuerySchema,
  },
  responses: {
    200: {
      description: 'Los siete días, de lunes a domingo',
      content: { 'application/json': { schema: dataResponse(z.array(dayAssignmentSchema)) } },
    },
    404: { description: 'No existe la línea de pago', ...errorResponse },
  },
});

peopleRouter.get(
  '/pay-lines/:id/week',
  requireAuth,
  asyncHandler(async (req, res) => {
    const { weekStart } = validate(weekViewQuerySchema, req.query);
    const week = await getPayLineWeek(req.params.id as string, weekStart);
    if (!week) throw AppError.notFound('No encontramos esa línea de pago.');
    ok(res, week);
  }),
);

// ------------------------------------------------------------------ transfers

registerOperation('post', '/transfers', {
  summary: 'Mover a alguien de obra',
  description:
    'Sprint 2. Valida que la obra destino esté activa y que la fecha caiga en una semana abierta, ' +
    'y reasigna los días desde esa fecha (BR-05, BR-09).',
  tags: ['people'],
  requestBody: { content: { 'application/json': { schema: transferRequestSchema } } },
  responses: {
    201: {
      description: 'Movimiento registrado',
      content: { 'application/json': { schema: dataResponse(transferResponseSchema) } },
    },
    404: { description: 'No existe la línea de pago o la obra', ...errorResponse },
    422: { description: 'Obra dada de baja, o semana cerrada', ...errorResponse },
  },
});

peopleRouter.post(
  '/transfers',
  requireAuth,
  asyncHandler(async (req, res) => {
    const body = validate(transferRequestSchema, req.body);
    const transfer = await createTransfer(body, auditContext(req));
    ok(res, transfer, 201);
  }),
);

// ------------------------------------------------------------------ wages

registerOperation('post', '/weekly-wages', {
  summary: 'Autorizar un sueldo semanal',
  description:
    'Sprint 2. Exige quién autorizó, la fecha y la semana desde la que aplica, y rechaza semanas ' +
    'cerradas. Un sueldo nunca se edita: una corrección entra como revisión nueva y la anterior ' +
    'queda legible (BR-06).',
  tags: ['people'],
  requestBody: { content: { 'application/json': { schema: wageRequestSchema } } },
  responses: {
    201: {
      description: 'Sueldo autorizado',
      content: { 'application/json': { schema: dataResponse(wageResponseSchema) } },
    },
    404: { description: 'No existe la línea de pago', ...errorResponse },
    422: { description: 'Sin autorización, o semana cerrada', ...errorResponse },
  },
});

peopleRouter.post(
  '/weekly-wages',
  requireAuth,
  asyncHandler(async (req, res) => {
    const body = validate(wageRequestSchema, req.body);
    const wage = await authorizeWeeklyWage(body, auditContext(req));
    ok(res, wage, 201);
  }),
);

// ------------------------------------------------------------------ catalog

registerOperation('get', '/supervisors', {
  summary: 'Residentes',
  tags: ['catalog'],
  requestParams: { query: listQuerySchema },
  responses: {
    200: {
      description: 'Los residentes',
      content: { 'application/json': { schema: dataResponse(z.array(supervisorSchema)) } },
    },
  },
});

peopleRouter.get(
  '/supervisors',
  requireAuth,
  asyncHandler(async (req, res) => {
    const { includeInactive } = validate(listQuerySchema, req.query);
    ok(res, await listSupervisors(includeInactive));
  }),
);

registerOperation('post', '/supervisors', {
  summary: 'Dar de alta un residente',
  tags: ['catalog'],
  requestBody: { content: { 'application/json': { schema: createSupervisorSchema } } },
  responses: {
    201: {
      description: 'Residente dado de alta',
      content: { 'application/json': { schema: dataResponse(supervisorSchema) } },
    },
    409: { description: 'Ya existe uno con ese nombre', ...errorResponse },
  },
});

peopleRouter.post(
  '/supervisors',
  requireAuth,
  asyncHandler(async (req, res) => {
    const body = validate(createSupervisorSchema, req.body);
    ok(res, await createSupervisor(body.name, auditContext(req)), 201);
  }),
);

registerOperation('patch', '/supervisors/{id}', {
  summary: 'Cambiar el nombre de un residente, o darlo de alta o de baja',
  description:
    'Sprint 2. Una baja desactiva; nada se borra, porque hay nómina colgando (BR-16). El nombre ' +
    'se edita desde la tabla de Residentes y sigue siendo único.',
  tags: ['catalog'],
  requestParams: { path: z.object({ id: z.string().uuid() }) },
  requestBody: { content: { 'application/json': { schema: updateSupervisorSchema } } },
  responses: {
    200: {
      description: 'Actualizado',
      content: { 'application/json': { schema: dataResponse(supervisorSchema) } },
    },
    404: { description: 'No existe', ...errorResponse },
  },
});

peopleRouter.patch(
  '/supervisors/:id',
  requireAuth,
  asyncHandler(async (req, res) => {
    const body = validate(updateSupervisorSchema, req.body);
    ok(res, await updateSupervisor(req.params.id as string, body, auditContext(req)));
  }),
);

registerOperation('get', '/sites', {
  summary: 'Obras',
  tags: ['catalog'],
  requestParams: { query: listQuerySchema },
  responses: {
    200: {
      description: 'Las obras',
      content: { 'application/json': { schema: dataResponse(z.array(siteSchema)) } },
    },
  },
});

peopleRouter.get(
  '/sites',
  requireAuth,
  asyncHandler(async (req, res) => {
    const { includeInactive } = validate(listQuerySchema, req.query);
    ok(res, await listSites(includeInactive));
  }),
);

registerOperation('post', '/sites', {
  summary: 'Dar de alta una obra',
  tags: ['catalog'],
  requestBody: { content: { 'application/json': { schema: createSiteSchema } } },
  responses: {
    201: {
      description: 'Obra dada de alta',
      content: { 'application/json': { schema: dataResponse(siteSchema) } },
    },
    409: { description: 'Ya existe una con ese nombre', ...errorResponse },
  },
});

peopleRouter.post(
  '/sites',
  requireAuth,
  asyncHandler(async (req, res) => {
    const body = validate(createSiteSchema, req.body);
    ok(res, await createSite(body, auditContext(req)), 201);
  }),
);

registerOperation('patch', '/sites/{id}', {
  summary: 'Editar una obra o darla de baja',
  tags: ['catalog'],
  requestParams: { path: z.object({ id: z.string().uuid() }) },
  requestBody: { content: { 'application/json': { schema: updateSiteSchema } } },
  responses: {
    200: {
      description: 'Actualizada',
      content: { 'application/json': { schema: dataResponse(siteSchema) } },
    },
    404: { description: 'No existe', ...errorResponse },
    409: { description: 'Ya existe otra con ese nombre', ...errorResponse },
  },
});

peopleRouter.patch(
  '/sites/:id',
  requireAuth,
  asyncHandler(async (req, res) => {
    const body = validate(updateSiteSchema, req.body);
    ok(res, await updateSite(req.params.id as string, body, auditContext(req)));
  }),
);

registerOperation('post', '/workers', {
  summary: 'Dar de alta a un trabajador',
  description:
    'Sprint 2. Si hay nombres parecidos no lo da de alta: devuelve los candidatos para que una ' +
    'persona decida, porque en una obra hay homónimos de verdad. Reenvía con ignoreSimilar para ' +
    'confirmar que es otra persona.',
  tags: ['catalog'],
  requestBody: { content: { 'application/json': { schema: createWorkerSchema } } },
  responses: {
    200: {
      description: 'Hay nombres parecidos; nadie fue dado de alta todavía',
      content: { 'application/json': { schema: dataResponse(createWorkerResponseSchema) } },
    },
    201: {
      description: 'Dado de alta',
      content: { 'application/json': { schema: dataResponse(createWorkerResponseSchema) } },
    },
    409: { description: 'Ya existe alguien con ese mismo nombre', ...errorResponse },
  },
});

peopleRouter.post(
  '/workers',
  requireAuth,
  asyncHandler(async (req, res) => {
    const body = validate(createWorkerSchema, req.body);
    const result = await createWorker(body, auditContext(req));
    // No alta yet: the near-matches go back for a person to rule out.
    ok(res, result, result.worker ? 201 : 200);
  }),
);

registerOperation('patch', '/workers/{id}', {
  summary: 'Editar nombre, contrato o estado de un trabajador',
  description:
    'Sprint 2. Una baja desactiva a la persona y sus líneas de pago; nada se borra. Puesto, obra ' +
    'y sueldo no se editan aquí: cambian con un movimiento (BR-05) o un sueldo autorizado (BR-06).',
  tags: ['catalog'],
  requestParams: { path: z.object({ id: z.string().uuid() }) },
  requestBody: { content: { 'application/json': { schema: updateWorkerSchema } } },
  responses: {
    200: { description: 'Actualizado', content: { 'application/json': { schema: dataResponse(updatedWorkerSchema) } } },
    409: { description: 'Ya hay alguien con ese nombre', ...errorResponse },
    404: { description: 'No existe', ...errorResponse },
  },
});

peopleRouter.patch(
  '/workers/:id',
  requireAuth,
  asyncHandler(async (req, res) => {
    const body = validate(updateWorkerSchema, req.body);
    const worker = await updateWorker(req.params.id as string, body, auditContext(req));
    ok(res, {
      id: worker.id,
      fullName: worker.fullName,
      active: worker.active,
      contractReceived: worker.contractReceived,
    });
  }),
);
