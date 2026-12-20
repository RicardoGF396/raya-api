import { z } from 'zod';
import { WARNING_CODES } from './domain/warnings.js';

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Usa el formato AAAA-MM-DD.');

/// Which residente each uploaded file belongs to. The files themselves do not say: the name lives
/// in the folder they came in, which does not survive an upload.
export const importMetaSchema = z.object({
  weekStart: isoDate,
  files: z
    .array(z.object({ fileName: z.string().min(1), supervisorName: z.string().min(1) }))
    .min(1, 'Manda al menos un archivo.'),
});

export const warningSchema = z.object({
  code: z.enum(WARNING_CODES),
  severity: z.enum(['blocking', 'review']),
  message: z.string(),
  file: z.string().optional(),
  sheet: z.string().optional(),
  row: z.number().int().optional(),
  worker: z.string().optional(),
});

const sourceSchema = z.object({ file: z.string(), sheet: z.string(), row: z.number().int() });

export const previewSchema = z.object({
  week: z.object({ startsOn: isoDate, label: z.string() }),
  supervisors: z.array(z.string()),
  sites: z.array(z.object({ name: z.string(), supervisorName: z.string(), sheetCount: z.number().int() })),
  workers: z.array(
    z.object({
      workerKey: z.string().min(1),
      fullName: z.string().min(1),
      positions: z.array(
        z.object({
          position: z.string(),
          siteName: z.string(),
          weeklyWageCents: z.number().int().nonnegative().nullable(),
          sources: z.array(sourceSchema),
        }),
      ),
    }),
  ),
  counts: z.object({
    files: z.number().int(),
    sheetsRead: z.number().int(),
    sheetsSkipped: z.number().int(),
    sites: z.number().int(),
    workers: z.number().int(),
    payLines: z.number().int(),
  }),
  warnings: z.array(warningSchema),
  canConfirm: z.boolean(),
});

/**
 * What confirm receives: the preview as the person reviewing it left it. They may have corrected a
 * wage or dropped a row, and what they send is what gets written — which is the point of a preview.
 */
export const confirmRequestSchema = z.object({
  preview: previewSchema,
  sourceFiles: z.array(z.string().min(1)).min(1),
});

export const confirmResponseSchema = z.object({
  weekId: z.string().uuid(),
  created: z.object({
    supervisors: z.number().int(),
    sites: z.number().int(),
    workers: z.number().int(),
    payLines: z.number().int(),
    weeklyWages: z.number().int(),
  }),
  reused: z.object({
    supervisors: z.number().int(),
    sites: z.number().int(),
    workers: z.number().int(),
    payLines: z.number().int(),
  }),
});

export type ImportMeta = z.infer<typeof importMetaSchema>;
