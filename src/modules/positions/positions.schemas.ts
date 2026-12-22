import { z } from 'zod';

export const positionSchema = z.object({
  id: z.string(),
  name: z.string(),
  people: z.number().int().describe('Personas activas con este puesto'),
  payLines: z
    .number()
    .int()
    .describe('Líneas de pago con este puesto, activas o no; con alguna no se puede eliminar'),
});

export const positionNameSchema = z.object({
  name: z.string().min(1, 'Escribe el nombre del puesto.'),
});

export const positionPathSchema = z.object({ id: z.string().uuid() });
