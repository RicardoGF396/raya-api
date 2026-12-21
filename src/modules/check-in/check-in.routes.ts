import { Router, type Request } from 'express';
import { z } from 'zod';
import { requireAuth } from '../../core/auth.js';
import { AppError } from '../../core/errors.js';
import { asyncHandler, ok, validate } from '../../core/http.js';
import { dataResponse, errorResponseSchema, registerOperation } from '../../core/openapi.js';
import { signedSignatureUrl } from '../../core/storage.js';
import { prisma } from '../../db/prisma.js';
import { requireAccessLink } from './access-link.middleware.js';
import { createAccessLink, deactivateAccessLink, listAccessLinks } from './access-links.service.js';
import { getCheckInToday, punchIn, punchOut, searchForCheckIn } from './check-in.service.js';
import {
  accessLinkPath,
  accessLinkSchema,
  checkInSearchHitSchema,
  checkInSearchQuerySchema,
  checkInTodaySchema,
  createAccessLinkSchema,
  createdAccessLinkSchema,
  punchPath,
  punchResultSchema,
  punchSchema,
  signatureUrlSchema,
  todayQuerySchema,
} from './check-in.schemas.js';

export const checkInRouter = Router();

const errorResponse = { content: { 'application/json': { schema: errorResponseSchema } } };
const linkSecurity = [{ accessLinkToken: [] }];
const auditContext = (req: Request) => ({ userId: req.user?.id ?? null });
const device = (req: Request) => req.header('user-agent')?.slice(0, 200) ?? null;
const SIGNATURE_URL_SECONDS = 300;

// ------------------------------------------------------------------ links (administration)

registerOperation('get', '/access-links', {
  summary: 'Links de captura',
  description: 'Sprint 3B. Activos primero, con sus obras y su último uso.',
  tags: ['check-in'],
  responses: {
    200: { description: 'Los links', content: { 'application/json': { schema: dataResponse(z.array(accessLinkSchema)) } } },
  },
});

checkInRouter.get(
  '/access-links',
  requireAuth,
  asyncHandler(async (_req, res) => ok(res, await listAccessLinks())),
);

registerOperation('post', '/access-links', {
  summary: 'Crear un link de captura',
  description:
    'Sprint 3B. El de un encargado da acceso a una obra; el de un residente, a una o más. Solo obras con ' +
    'captura en celular. El token se devuelve una sola vez: en la base queda su hash.',
  tags: ['check-in'],
  requestBody: { content: { 'application/json': { schema: createAccessLinkSchema } } },
  responses: {
    201: { description: 'El link y su token', content: { 'application/json': { schema: dataResponse(createdAccessLinkSchema) } } },
    400: { description: 'Obras que no aplican', ...errorResponse },
    404: { description: 'No existe alguna obra', ...errorResponse },
  },
});

checkInRouter.post(
  '/access-links',
  requireAuth,
  asyncHandler(async (req, res) => {
    const body = validate(createAccessLinkSchema, req.body);
    ok(res, await createAccessLink(body, auditContext(req)), 201);
  }),
);

registerOperation('post', '/access-links/{id}/deactivate', {
  summary: 'Desactivar un link de captura',
  description: 'Sprint 3B. Deja de funcionar en la siguiente petición.',
  tags: ['check-in'],
  requestParams: { path: accessLinkPath },
  responses: {
    200: { description: 'El link desactivado', content: { 'application/json': { schema: dataResponse(accessLinkSchema) } } },
    404: { description: 'No existe el link', ...errorResponse },
  },
});

checkInRouter.post(
  '/access-links/:id/deactivate',
  requireAuth,
  asyncHandler(async (req, res) => {
    const { id } = validate(accessLinkPath, req.params);
    ok(res, await deactivateAccessLink(id, auditContext(req)));
  }),
);

// ------------------------------------------------------------------ capture (link token)

const linkErrors = {
  401: { description: 'Sin token o token inválido', ...errorResponse },
  403: { description: 'Link desactivado u obra fuera del link', ...errorResponse },
  429: { description: 'Demasiadas peticiones con este link', ...errorResponse },
};

registerOperation('get', '/check-in/today', {
  summary: 'La captura del día',
  description:
    'Sprint 3B. Con el token del link: sus obras y, de la elegida (o la primera), la lista del día con ' +
    'el estado de cada quien. Sin sueldos ni otras obras.',
  tags: ['check-in'],
  security: linkSecurity,
  requestParams: { query: todayQuerySchema },
  responses: {
    200: { description: 'La lista del día', content: { 'application/json': { schema: dataResponse(checkInTodaySchema) } } },
    ...linkErrors,
  },
});

checkInRouter.get(
  '/check-in/today',
  requireAccessLink,
  asyncHandler(async (req, res) => {
    const query = validate(todayQuerySchema, req.query);
    ok(res, await getCheckInToday(req.accessLink!, query.siteId));
  }),
);

const punchDoc = (summary: string, description: string) => ({
  summary,
  description,
  tags: ['check-in'],
  security: linkSecurity,
  requestBody: { content: { 'application/json': { schema: punchSchema } } },
  responses: {
    200: { description: 'La persona con su estado nuevo', content: { 'application/json': { schema: dataResponse(punchResultSchema) } } },
    ...linkErrors,
    404: { description: 'No existe la persona', ...errorResponse },
    409: { description: 'Ya firmó, o falta la entrada', ...errorResponse },
    422: { description: 'Firma inválida o semana cerrada', ...errorResponse },
  },
});

registerOperation(
  'post',
  '/check-in/punch-in',
  punchDoc('Firma de entrada', 'BR-17. La hora es la del servidor. La firma se guarda en el bucket privado.'),
);

checkInRouter.post(
  '/check-in/punch-in',
  requireAccessLink,
  asyncHandler(async (req, res) => {
    const body = validate(punchSchema, req.body);
    ok(res, await punchIn(req.accessLink!, body, { device: device(req) }));
  }),
);

registerOperation(
  'post',
  '/check-in/punch-out',
  punchDoc(
    'Firma de salida',
    'BR-17. Calcula el día (½ con menos de 5 horas) y lo escribe en la asistencia con source = signature. ' +
      'Si pasaría de 1 entre obras (BR-03), guarda la firma y deja el día para Normis (`recorded: false`).',
  ),
);

checkInRouter.post(
  '/check-in/punch-out',
  requireAccessLink,
  asyncHandler(async (req, res) => {
    const body = validate(punchSchema, req.body);
    ok(res, await punchOut(req.accessLink!, body, { device: device(req) }));
  }),
);

registerOperation('get', '/check-in/workers/search', {
  summary: 'Buscar a alguien que no está en la lista',
  description: 'Sprint 3B. Solo nombre y puesto.',
  tags: ['check-in'],
  security: linkSecurity,
  requestParams: { query: checkInSearchQuerySchema },
  responses: {
    200: { description: 'Coincidencias', content: { 'application/json': { schema: dataResponse(z.array(checkInSearchHitSchema)) } } },
    ...linkErrors,
  },
});

checkInRouter.get(
  '/check-in/workers/search',
  requireAccessLink,
  asyncHandler(async (req, res) => {
    const { q } = validate(checkInSearchQuerySchema, req.query);
    ok(res, await searchForCheckIn(q));
  }),
);

// ------------------------------------------------------------------ signatures in the matrix

registerOperation('get', '/punches/{id}/signature', {
  summary: 'Ver una firma',
  description: 'BR-19. URL firmada de 5 minutos al bucket privado. La firma original nunca se modifica.',
  tags: ['check-in'],
  requestParams: { path: punchPath },
  responses: {
    200: { description: 'La URL', content: { 'application/json': { schema: dataResponse(signatureUrlSchema) } } },
    404: { description: 'No existe la firma', ...errorResponse },
  },
});

checkInRouter.get(
  '/punches/:id/signature',
  requireAuth,
  asyncHandler(async (req, res) => {
    const { id } = validate(punchPath, req.params);
    const punch = await prisma.punch.findUnique({ where: { id }, select: { signaturePath: true } });
    if (!punch) throw AppError.notFound('No encontramos esa firma.');
    ok(res, { url: await signedSignatureUrl(punch.signaturePath, SIGNATURE_URL_SECONDS), expiresInSeconds: SIGNATURE_URL_SECONDS });
  }),
);
