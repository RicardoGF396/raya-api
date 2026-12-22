import { Router } from 'express';
import { z } from 'zod';
import { requireAuth } from '../../core/auth.js';
import { asyncHandler, ok, validate } from '../../core/http.js';
import { dataResponse, errorResponseSchema, registerOperation } from '../../core/openapi.js';
import { checkWeekClose, closeWeek } from './closing.service.js';
import { getWeekPayroll, listWeekSummaries } from './payroll.service.js';
import { confirmSaturday, getSaturdayList } from './saturday.service.js';
import { REPORT_TYPES, getWeekReport } from './reports.service.js';
import { buildWeekWorkbook } from './export.service.js';
import {
  closeCheckSchema,
  closeResultSchema,
  closeWeekSchema,
  confirmSaturdaySchema,
  payrollSchema,
  reportSchema,
  saturdayListSchema,
  weekSummarySchema,
} from './payroll.schemas.js';

export const payrollRouter = Router();

const errorResponse = { content: { 'application/json': { schema: errorResponseSchema } } };
const auditContext = (req: { user?: { id?: string } | null }) => ({ userId: req.user?.id ?? null });
const weekPath = z.object({ id: z.string().uuid() });

// ------------------------------------------------------------------ payroll

registerOperation('get', '/weeks/overview', {
  summary: 'Todas las semanas con su estado y el total de su nómina',
  description:
    'Sprint 4. La más reciente primero. Una semana abierta se calcula al momento; una cerrada se lee ' +
    'de la copia guardada al cierre (BR-09).',
  tags: ['payroll'],
  responses: {
    200: {
      description: 'Las semanas',
      content: { 'application/json': { schema: dataResponse(z.array(weekSummarySchema)) } },
    },
  },
});

payrollRouter.get(
  '/weeks/overview',
  requireAuth,
  asyncHandler(async (_req, res) => {
    ok(res, await listWeekSummaries());
  }),
);

registerOperation('get', '/weeks/{id}/payroll', {
  summary: 'La nómina completa de una semana',
  description:
    'Sprint 4. Por persona, línea de pago y obra: días, sueldo (BR-02), conceptos (BR-10), ajustes ' +
    '(BR-08), sobre redondeado al peso (BR-15), costo por obra y efectivo a retirar (BR-13). Las ' +
    'obras suman exactamente lo que cobra cada persona. Si la semana está cerrada, es la copia ' +
    'guardada al cierre (BR-09).',
  tags: ['payroll'],
  requestParams: { path: weekPath },
  responses: {
    200: {
      description: 'La nómina',
      content: { 'application/json': { schema: dataResponse(payrollSchema) } },
    },
    404: { description: 'No existe la semana', ...errorResponse },
  },
});

payrollRouter.get(
  '/weeks/:id/payroll',
  requireAuth,
  asyncHandler(async (req, res) => {
    const { id } = validate(weekPath, req.params);
    ok(res, await getWeekPayroll(id));
  }),
);

// ------------------------------------------------------------------ closing

registerOperation('get', '/weeks/{id}/close-check', {
  summary: 'Lo que falta antes de cerrar una semana',
  description:
    'Sprint 4. Semana antes del corte (BR-07), entradas sin salida (BR-18), celdas en conflicto, ' +
    'líneas sin sueldo (BR-06), obras sin asistencia, gastos sin revisar, acuerdos sin decidir y ' +
    'sobres negativos. Una semana cerrada no tiene pendientes.',
  tags: ['payroll'],
  requestParams: { path: weekPath },
  responses: {
    200: {
      description: 'Los pendientes',
      content: { 'application/json': { schema: dataResponse(closeCheckSchema) } },
    },
    404: { description: 'No existe la semana', ...errorResponse },
  },
});

payrollRouter.get(
  '/weeks/:id/close-check',
  requireAuth,
  asyncHandler(async (req, res) => {
    const { id } = validate(weekPath, req.params);
    ok(res, await checkWeekClose(id));
  }),
);

registerOperation('post', '/weeks/{id}/close', {
  summary: 'Cerrar una semana',
  description:
    'Sprint 4. Guarda la nómina tal como se paga en `week_closures` y bloquea la semana (BR-09). Si ' +
    'hay pendientes, responde 422 `close_has_pendings` con la lista en `details`, salvo que lleguen ' +
    '`confirm: true` y un motivo; entonces cierra y el motivo queda en el historial (BR-16).',
  tags: ['payroll'],
  requestParams: { path: weekPath },
  requestBody: { content: { 'application/json': { schema: closeWeekSchema } } },
  responses: {
    200: {
      description: 'La semana cerrada',
      content: { 'application/json': { schema: dataResponse(closeResultSchema) } },
    },
    404: { description: 'No existe la semana', ...errorResponse },
    422: { description: 'Ya cerrada, o con pendientes sin confirmar', ...errorResponse },
  },
});

payrollRouter.post(
  '/weeks/:id/close',
  requireAuth,
  asyncHandler(async (req, res) => {
    const { id } = validate(weekPath, req.params);
    const body = validate(closeWeekSchema, req.body ?? {});
    ok(res, await closeWeek(id, body, auditContext(req)));
  }),
);

// ------------------------------------------------------------------ Saturday

registerOperation('get', '/weeks/{id}/saturday', {
  summary: 'La lista del lunes: quién tenía contado el sábado',
  description:
    'Sprint 4. Solo para una semana cerrada (BR-08). Cada línea de pago con el sábado contado, si lo ' +
    'firmó en el celular, cuánto se le descontaría y si su falta ya está confirmada.',
  tags: ['payroll'],
  requestParams: { path: weekPath },
  responses: {
    200: {
      description: 'La lista',
      content: { 'application/json': { schema: dataResponse(saturdayListSchema) } },
    },
    404: { description: 'No existe la semana', ...errorResponse },
    422: { description: 'La semana sigue abierta', ...errorResponse },
  },
});

payrollRouter.get(
  '/weeks/:id/saturday',
  requireAuth,
  asyncHandler(async (req, res) => {
    const { id } = validate(weekPath, req.params);
    ok(res, await getSaturdayList(id));
  }),
);

registerOperation('post', '/weeks/{id}/confirm-saturday', {
  summary: 'Confirmar quién faltó el sábado',
  description:
    'Sprint 4 (BR-08). Las faltas confirmadas quedan exactamente como la lista enviada: a quien entra ' +
    'se le crea un ajuste en la semana siguiente (que se abre si hace falta) por los días del ' +
    'sábado al sueldo de la semana cerrada; a quien sale se le borra. Un sábado firmado no se ' +
    'confirma. No se puede cambiar si la semana siguiente ya cerró.',
  tags: ['payroll'],
  requestParams: { path: weekPath },
  requestBody: { content: { 'application/json': { schema: confirmSaturdaySchema } } },
  responses: {
    200: {
      description: 'La lista actualizada',
      content: { 'application/json': { schema: dataResponse(saturdayListSchema) } },
    },
    404: { description: 'No existe la semana', ...errorResponse },
    409: { description: 'Otra persona confirmó la misma lista al mismo tiempo', ...errorResponse },
    422: {
      description: 'Semana abierta, semana siguiente cerrada o una persona que no aplica',
      ...errorResponse,
    },
  },
});

payrollRouter.post(
  '/weeks/:id/confirm-saturday',
  requireAuth,
  asyncHandler(async (req, res) => {
    const { id } = validate(weekPath, req.params);
    const body = validate(confirmSaturdaySchema, req.body);
    ok(res, await confirmSaturday(id, body.absentPayLineIds, auditContext(req)));
  }),
);

// ------------------------------------------------------------------ reports (sprint 6)

const reportPath = z.object({ id: z.string().uuid(), type: z.enum(REPORT_TYPES) });

registerOperation('get', '/weeks/{id}/reports/{type}', {
  summary: 'Los datos de un reporte impreso de la semana',
  description:
    'Sprint 6. `summary`: resumen por residente (obras numeradas con su costo, acuerdos con su estado ' +
    'y total general; solo los autorizados suman, BR-14) y el total de todos. `site-payroll`: nómina ' +
    'por obra con el valor de cada día. `envelopes`: un sobre por persona redondeado al peso (BR-15) ' +
    'y los reembolsos en sobre aparte; suman el efectivo a retirar (BR-13). `attendance`: asistencia ' +
    'por obra sin sueldos. Si la semana está cerrada, los montos son los guardados al cierre (BR-09).',
  tags: ['payroll'],
  requestParams: { path: reportPath },
  responses: {
    200: {
      description: 'El reporte',
      content: { 'application/json': { schema: dataResponse(reportSchema) } },
    },
    404: { description: 'No existe la semana', ...errorResponse },
  },
});

payrollRouter.get(
  '/weeks/:id/reports/:type',
  requireAuth,
  asyncHandler(async (req, res) => {
    const { id, type } = validate(reportPath, req.params);
    ok(res, await getWeekReport(id, type));
  }),
);

registerOperation('get', '/weeks/{id}/export', {
  summary: 'La semana en Excel',
  description:
    'Sprint 6. Un .xlsx con el resumen general, la hoja Resumen de cada residente (número, obra y ' +
    'total; acuerdos con su estado; total general) y una pestaña por obra con la nómina y los gastos. ' +
    'Mismas cifras que los PDF.',
  tags: ['payroll'],
  requestParams: { path: weekPath },
  responses: {
    200: {
      description: 'El archivo',
      content: {
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': {
          schema: { type: 'string', format: 'binary' },
        },
      },
    },
    404: { description: 'No existe la semana', ...errorResponse },
  },
});

payrollRouter.get(
  '/weeks/:id/export',
  requireAuth,
  asyncHandler(async (req, res) => {
    const { id } = validate(weekPath, req.params);
    const { buffer, fileName } = await buildWeekWorkbook(id);
    res
      .status(200)
      .type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
      .attachment(fileName)
      .send(buffer);
  }),
);
