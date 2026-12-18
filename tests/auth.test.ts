import { describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import { requireAuth } from '../src/core/auth.js';
import { errorHandler } from '../src/core/errors.js';

vi.mock('../src/db/prisma.js', () => ({ prisma: { $queryRaw: vi.fn(), $disconnect: vi.fn() } }));

function appWithProtectedRoute() {
  const app = express();
  app.get('/protected', requireAuth, (_req, res) => res.json({ data: 'ok' }));
  app.use(errorHandler);
  return app;
}

describe('requireAuth', () => {
  it('rejects a request with no token', async () => {
    const response = await request(appWithProtectedRoute()).get('/protected');

    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe('unauthorized');
  });

  it('rejects a malformed token', async () => {
    const response = await request(appWithProtectedRoute())
      .get('/protected')
      .set('Authorization', 'Bearer not-a-jwt');

    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe('invalid_token');
  });
});
