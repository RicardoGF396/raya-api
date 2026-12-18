import { createDocument, type ZodOpenApiOperationObject, type ZodOpenApiPathsObject } from 'zod-openapi';
import { z } from 'zod';

export const API_PREFIX = '/api/v1';

/// Routes register themselves here so the document never drifts from the code.
const operations: Array<{ path: string; method: 'get' | 'post' | 'patch' | 'delete'; operation: ZodOpenApiOperationObject }> = [];

export function registerOperation(
  method: 'get' | 'post' | 'patch' | 'delete',
  path: string,
  operation: ZodOpenApiOperationObject,
) {
  operations.push({ path: `${API_PREFIX}${path}`, method, operation });
}

export const errorResponseSchema = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
    details: z.unknown().optional(),
  }),
});

export function dataResponse<T extends z.ZodTypeAny>(schema: T) {
  return z.object({ data: schema });
}

export function buildOpenApiDocument() {
  const paths: ZodOpenApiPathsObject = {};
  for (const { path, method, operation } of operations) {
    paths[path] = { ...paths[path], [method]: operation };
  }

  return createDocument({
    openapi: '3.1.0',
    info: {
      title: 'Raya API',
      version: '0.1.0',
      description:
        'Backend de Raya: nómina semanal de obra. Única fuente de verdad; el frontend nunca lee la base directamente. Reglas de negocio en docs/spec.md.',
    },
    servers: [{ url: '/', description: 'Current deployment' }],
    components: {
      securitySchemes: {
        supabaseAuth: {
          type: 'http',
          scheme: 'bearer',
          bearerFormat: 'JWT',
          description: 'JWT de Supabase Auth (administración).',
        },
        accessLinkToken: {
          type: 'apiKey',
          in: 'header',
          name: 'x-access-token',
          description: 'Token del link de captura en obra (sprint 3B).',
        },
      },
    },
    security: [{ supabaseAuth: [] }],
    paths,
  });
}
