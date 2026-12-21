import { describe, expect, it } from 'vitest';

const WEEK = '00000000-0000-4000-8000-000000000001';
const SITE = '00000000-0000-4000-8000-0000000000b1';

describe('the attendance endpoints', () => {
  it('are closed without a session', async () => {
    const { default: request } = await import('supertest');
    const { app } = await import('../src/app.js');

    expect((await request(app).get('/api/v1/weeks?date=2026-12-21')).status).toBe(401);
    expect((await request(app).post('/api/v1/weeks').send({ date: '2026-12-21' })).status).toBe(401);
    expect((await request(app).get(`/api/v1/weeks/${WEEK}/attendance?siteId=${SITE}`)).status).toBe(401);
    expect((await request(app).post(`/api/v1/weeks/${WEEK}/attendance`).send({ changes: [] })).status).toBe(401);
  });

  it('are in the OpenAPI document, so /api/docs stays current', async () => {
    const { buildOpenApiDocument } = await import('../src/core/openapi.js');
    const paths = buildOpenApiDocument().paths ?? {};

    expect(paths['/api/v1/weeks']?.get).toBeDefined();
    expect(paths['/api/v1/weeks']?.post).toBeDefined();
    expect(paths['/api/v1/weeks/{id}/attendance']?.get).toBeDefined();
    expect(paths['/api/v1/weeks/{id}/attendance']?.post).toBeDefined();
  });
});
