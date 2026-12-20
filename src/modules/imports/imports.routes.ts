import { Router } from 'express';
import multer from 'multer';
import { requireAuth } from '../../core/auth.js';
import { AppError } from '../../core/errors.js';
import { asyncHandler } from '../../core/http.js';
import { dataResponse, errorResponseSchema, registerOperation } from '../../core/openapi.js';
import { buildPreview } from './domain/build-preview.js';
import { parseWorkbook } from './domain/parse-workbook.js';
import { mondayOf } from './domain/week.js';
import type { ParsedFile } from './domain/types.js';
import { confirmImport } from './imports.service.js';
import {
  confirmRequestSchema,
  confirmResponseSchema,
  importMetaSchema,
  previewSchema,
} from './imports.schemas.js';

/// Five weekly files, a few hundred kilobytes each. Held in memory: nothing touches the disk,
/// which matters on a serverless function and matters more with real payroll inside.
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024, files: 10 },
  fileFilter: (_req, file, callback) => {
    if (/\.xls[xm]$/i.test(file.originalname)) {
      callback(null, true);
      return;
    }
    callback(new Error(`"${file.originalname}" no es un archivo .xlsx ni .xlsm.`));
  },
});

export const importsRouter = Router();

registerOperation('post', '/imports/excel', {
  summary: 'Vista previa de la importación del Excel',
  description:
    'Sprint 1. Lee los archivos de la semana y devuelve lo que se guardaría, con advertencias. ' +
    'No escribe nada. Los .xlsm se leen como datos: las macros nunca se ejecutan.',
  tags: ['imports'],
  requestBody: {
    content: {
      'multipart/form-data': {
        schema: {
          type: 'object',
          properties: {
            files: { type: 'array', items: { type: 'string', format: 'binary' } },
            meta: {
              type: 'string',
              description: 'JSON con weekStart y el residente de cada archivo.',
            },
          },
          required: ['files', 'meta'],
        },
      },
    },
  },
  responses: {
    200: {
      description: 'Vista previa con advertencias',
      content: { 'application/json': { schema: dataResponse(previewSchema) } },
    },
    422: {
      description: 'Los archivos o el acompañamiento no son válidos',
      content: { 'application/json': { schema: errorResponseSchema } },
    },
  },
});

importsRouter.post(
  '/imports/excel',
  requireAuth,
  upload.array('files'),
  asyncHandler(async (req, res) => {
    const files = (req.files as Express.Multer.File[] | undefined) ?? [];
    if (files.length === 0) throw AppError.badRequest('No llegó ningún archivo.');

    const rawMeta: unknown =
      typeof req.body?.meta === 'string' ? JSON.parse(req.body.meta as string) : req.body?.meta;
    const meta = importMetaSchema.parse(rawMeta);
    const weekStart = mondayOf(meta.weekStart);

    const supervisorByFile = new Map(meta.files.map((file) => [file.fileName, file.supervisorName]));

    const parsed: ParsedFile[] = files.map((file) => {
      const supervisorName = supervisorByFile.get(file.originalname);
      if (!supervisorName) {
        throw AppError.badRequest(`Falta decir de qué residente es "${file.originalname}".`);
      }
      return parseWorkbook(file.buffer, {
        fileName: file.originalname,
        supervisorName,
        expectedWeekStart: weekStart,
      });
    });

    res.json({ data: buildPreview(parsed, weekStart) });
  }),
);

registerOperation('post', '/imports/confirm', {
  summary: 'Guarda la importación ya revisada',
  description:
    'Sprint 1. Escribe en una sola transacción lo que la vista previa dejó, y deja el origen en el ' +
    'historial (BR-16). Es idempotente: repetirla no duplica personas, obras ni líneas de pago.',
  tags: ['imports'],
  requestBody: {
    content: { 'application/json': { schema: confirmRequestSchema } },
  },
  responses: {
    200: {
      description: 'Lo que se creó y lo que ya existía',
      content: { 'application/json': { schema: dataResponse(confirmResponseSchema) } },
    },
    422: {
      description: 'La vista previa trae advertencias que impiden guardar',
      content: { 'application/json': { schema: errorResponseSchema } },
    },
  },
});

importsRouter.post(
  '/imports/confirm',
  requireAuth,
  asyncHandler(async (req, res) => {
    const body = confirmRequestSchema.parse(req.body);

    const blocking = body.preview.warnings.filter((warning) => warning.severity === 'blocking');
    if (blocking.length > 0) {
      throw AppError.unprocessable(
        'bad_request',
        'La vista previa trae problemas que hay que corregir antes de guardar.',
        blocking,
      );
    }

    const result = await confirmImport(body.preview, {
      userId: req.user?.id ?? null,
      sourceFiles: body.sourceFiles,
    });

    res.json({ data: result });
  }),
);
