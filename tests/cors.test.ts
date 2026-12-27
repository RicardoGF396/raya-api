import { describe, expect, it, vi } from 'vitest';
import request from 'supertest';

vi.mock('../src/db/prisma.js', () => ({ prisma: { $disconnect: vi.fn() } }));

const { app } = await import('../src/app.js');
const { env } = await import('../src/config/env.js');

describe('the CORS preflight', () => {
  it('lets the browser keep its answer for two hours, so a read does not ask first every time', async () => {
    const response = await request(app)
      .options('/api/v1/sites')
      .set('Origin', env.CORS_ORIGINS[0]!)
      .set('Access-Control-Request-Method', 'GET')
      .set('Access-Control-Request-Headers', 'authorization,content-type');

    expect(response.status).toBe(204);
    expect(response.headers['access-control-max-age']).toBe('7200');
  });
});
