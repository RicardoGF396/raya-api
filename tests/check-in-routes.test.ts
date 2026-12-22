import { describe, expect, it } from 'vitest';

describe('the capture endpoints', () => {
  it('ask for the link token, not a session', async () => {
    const { default: request } = await import('supertest');
    const { app } = await import('../src/app.js');

    for (const call of [
      request(app).get('/api/v1/check-in/today'),
      request(app).post('/api/v1/check-in/punch-in').send({}),
      request(app).post('/api/v1/check-in/punch-out').send({}),
    ]) {
      const response = await call;
      expect(response.status).toBe(401);
      expect(response.body.error.code).toBe('invalid_token');
    }
  });

  it('keep link administration behind a session', async () => {
    const { default: request } = await import('supertest');
    const { app } = await import('../src/app.js');
    const id = '00000000-0000-4000-8000-000000000001';

    expect((await request(app).get('/api/v1/access-links')).status).toBe(401);
    expect((await request(app).post('/api/v1/access-links').send({})).status).toBe(401);
    expect((await request(app).post(`/api/v1/access-links/${id}/deactivate`)).status).toBe(401);
    expect((await request(app).get(`/api/v1/access-links/${id}/token`)).status).toBe(401);
    expect((await request(app).post(`/api/v1/access-links/${id}/regenerate`)).status).toBe(401);
    expect((await request(app).get(`/api/v1/punches/${id}/signature`)).status).toBe(401);
  });

  it('are in the OpenAPI document, capture under the link token', async () => {
    const { buildOpenApiDocument } = await import('../src/core/openapi.js');
    const paths = buildOpenApiDocument().paths ?? {};

    expect(paths['/api/v1/access-links']?.get).toBeDefined();
    expect(paths['/api/v1/access-links']?.post).toBeDefined();
    expect(paths['/api/v1/access-links/{id}/deactivate']?.post).toBeDefined();
    expect(paths['/api/v1/punches/{id}/signature']?.get).toBeDefined();
    for (const path of ['/api/v1/check-in/punch-in', '/api/v1/check-in/punch-out']) {
      expect(paths[path]?.post?.security).toEqual([{ accessLinkToken: [] }]);
    }
    expect(paths['/api/v1/check-in/today']?.get?.security).toEqual([{ accessLinkToken: [] }]);
  });
});
