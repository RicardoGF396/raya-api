import { describe, expect, it, vi } from 'vitest';

/// The space meter: what the database and the stored files take, against the plan's limits.

const db = { $queryRaw: vi.fn(), $disconnect: vi.fn() };
vi.mock('../src/db/prisma.js', () => ({ prisma: db }));

const { getUsage, PLAN_LIMITS } = await import('../src/modules/usage/usage.service.js');

describe('the space used', () => {
  it('measures the database and every stored file against the free plan', async () => {
    db.$queryRaw
      .mockResolvedValueOnce([{ bytes: 13_000_000n }])
      .mockResolvedValueOnce([{ files: 42n, bytes: 2_500_000n }]);

    const usage = await getUsage();
    expect(usage.plan).toBe('free');
    expect(usage.database).toEqual({
      usedBytes: 13_000_000,
      limitBytes: PLAN_LIMITS.free.databaseBytes,
    });
    expect(usage.storage).toEqual({
      usedBytes: 2_500_000,
      limitBytes: PLAN_LIMITS.free.storageBytes,
      files: 42,
    });
  });

  it('counts an empty storage as zero', async () => {
    db.$queryRaw
      .mockResolvedValueOnce([{ bytes: 1n }])
      .mockResolvedValueOnce([{ files: 0n, bytes: null }]);
    expect((await getUsage()).storage).toMatchObject({ usedBytes: 0, files: 0 });
  });

  it('is behind a session', async () => {
    const { default: request } = await import('supertest');
    const { app } = await import('../src/app.js');
    expect((await request(app).get('/api/v1/usage')).status).toBe(401);
  });
});
