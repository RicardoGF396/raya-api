import { describe, expect, it } from 'vitest';

const WEEK = '00000000-0000-4000-8000-000000000001';

describe('the payroll endpoints (sprint 4)', () => {
  it('are closed without a session', async () => {
    const { default: request } = await import('supertest');
    const { app } = await import('../src/app.js');

    expect((await request(app).get('/api/v1/weeks/overview')).status).toBe(401);
    expect((await request(app).get(`/api/v1/weeks/${WEEK}/payroll`)).status).toBe(401);
    expect((await request(app).get(`/api/v1/weeks/${WEEK}/close-check`)).status).toBe(401);
    expect((await request(app).post(`/api/v1/weeks/${WEEK}/close`).send({})).status).toBe(401);
    expect((await request(app).get(`/api/v1/weeks/${WEEK}/saturday`)).status).toBe(401);
    expect(
      (
        await request(app)
          .post(`/api/v1/weeks/${WEEK}/confirm-saturday`)
          .send({ absentPayLineIds: [] })
      ).status,
    ).toBe(401);
  });

  it('are in the OpenAPI document, so /api/docs stays current', async () => {
    const { buildOpenApiDocument } = await import('../src/core/openapi.js');
    const paths = buildOpenApiDocument().paths ?? {};

    expect(paths['/api/v1/weeks/overview']?.get).toBeDefined();
    expect(paths['/api/v1/weeks/{id}/payroll']?.get).toBeDefined();
    expect(paths['/api/v1/weeks/{id}/close-check']?.get).toBeDefined();
    expect(paths['/api/v1/weeks/{id}/close']?.post).toBeDefined();
    expect(paths['/api/v1/weeks/{id}/saturday']?.get).toBeDefined();
    expect(paths['/api/v1/weeks/{id}/confirm-saturday']?.post).toBeDefined();
  });
});
