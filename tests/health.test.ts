import { describe, expect, it, vi, beforeEach } from 'vitest';
import request from 'supertest';

vi.mock('../src/db/prisma.js', () => ({
  prisma: { $queryRaw: vi.fn().mockResolvedValue([{ '?column?': 1 }]), $disconnect: vi.fn() },
}));

const { app } = await import('../src/app.js');
const { prisma } = await import('../src/db/prisma.js');

describe('GET /api/v1/health', () => {
  beforeEach(() => {
    vi.mocked(prisma.$queryRaw).mockResolvedValue([{ '?column?': 1 }]);
  });

  it('answers 200 with no session and no user', async () => {
    const response = await request(app).get('/api/v1/health');

    expect(response.status).toBe(200);
    expect(response.body.data.status).toBe('ok');
    expect(response.body.data.database).toBe('up');
    expect(response.body.data.user).toBeNull();
    // RAYA_ENV is unset in tests: unless told otherwise, the data is treated as real.
    expect(response.body.data.stage).toBe('production');
  });

  it('answers 503 when the database is down', async () => {
    vi.mocked(prisma.$queryRaw).mockRejectedValueOnce(new Error('no connection'));

    const response = await request(app).get('/api/v1/health');

    expect(response.status).toBe(503);
    expect(response.body.data.status).toBe('degraded');
  });
});

describe('error shape', () => {
  it('answers 404 with { error: { code, message } }', async () => {
    const response = await request(app).get('/api/v1/does-not-exist');

    expect(response.status).toBe(404);
    expect(response.body.error.code).toBe('not_found');
    expect(typeof response.body.error.message).toBe('string');
  });
});

describe('GET /', () => {
  it('points at the API, the docs and the health check', async () => {
    const response = await request(app).get('/');

    expect(response.status).toBe(200);
    expect(response.body.data.api).toBe('/api/v1');
    expect(response.body.data.docs).toBe('/api/docs');
  });
});
