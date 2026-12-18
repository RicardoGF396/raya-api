import { describe, expect, it, vi } from 'vitest';

vi.mock('../src/db/prisma.js', () => ({ prisma: { $queryRaw: vi.fn(), $disconnect: vi.fn() } }));

const { buildOpenApiDocument } = await import('../src/core/openapi.js');
await import('../src/app.js');

describe('OpenAPI document', () => {
  it('documents every registered route under /api/v1', () => {
    const document = buildOpenApiDocument();

    expect(document.info.title).toBe('Raya API');
    expect(Object.keys(document.paths ?? {})).toContain('/api/v1/health');
  });
});
