import { beforeEach, describe, expect, it, vi } from 'vitest';

/// The Trabajadores table: the roster a page at a time. Fictional people only.

const db = {
  worker: { count: vi.fn(), findMany: vi.fn() },
  $transaction: vi.fn((queries: Array<Promise<unknown>>) => Promise.all(queries)),
  $disconnect: vi.fn(),
};
vi.mock('../src/db/prisma.js', () => ({ prisma: db }));

const { listWorkers } = await import('../src/modules/people/people.service.js');
const { workerListQuerySchema } = await import('../src/modules/people/people.schemas.js');

const SITE = '00000000-0000-4000-8000-0000000000a1';
const SUPERVISOR = '00000000-0000-4000-8000-0000000000a2';

const worker = (id: string, fullName: string, wageCents: number | null) => ({
  id,
  fullName,
  alias: null,
  active: true,
  contractReceived: false,
  payLines: [
    {
      id: `line-${id}`,
      position: 'Oficial',
      homeSite: { name: 'Obra Demo Norte', supervisor: { name: 'Residente Demo Uno' } },
      weeklyWages: wageCents === null ? [] : [{ amountCents: wageCents }],
    },
  ],
});

beforeEach(() => {
  db.worker.count.mockReset();
  db.worker.findMany.mockReset();
});

describe('listing workers', () => {
  it('pages the roster alphabetically and says how many match in all', async () => {
    db.worker.count.mockResolvedValue(120);
    db.worker.findMany.mockResolvedValue([
      worker('w1', 'Ana Ejemplo', 275_000),
      worker('w2', 'Beto Prueba', null),
    ]);

    const result = await listWorkers(workerListQuerySchema.parse({ page: '3', pageSize: '50' }));

    expect(result.total).toBe(120);
    expect(result.page).toBe(3);
    expect(result.items[0]).toMatchObject({
      fullName: 'Ana Ejemplo',
      contractReceived: false,
      payLines: [
        {
          position: 'Oficial',
          weeklyWageCents: 275_000,
          siteName: 'Obra Demo Norte',
          supervisorName: 'Residente Demo Uno',
        },
      ],
    });
    expect(result.items[1]!.payLines[0]!.weeklyWageCents).toBeNull();

    const args = db.worker.findMany.mock.calls[0]![0];
    expect(args.skip).toBe(100);
    expect(args.take).toBe(50);
    expect(args.orderBy[0]).toEqual({ fullName: 'asc' });
    expect(args.where).toEqual({ active: true });
  });

  it('matches the name without accents or case, and combines the filters', async () => {
    db.worker.count.mockResolvedValue(0);
    db.worker.findMany.mockResolvedValue([]);

    await listWorkers(
      workerListQuerySchema.parse({
        q: '  josé  pér ',
        status: 'all',
        siteId: SITE,
        supervisorId: SUPERVISOR,
        missingWage: 'true',
        sort: '-name',
      }),
    );

    const args = db.worker.findMany.mock.calls[0]![0];
    expect(args.where.nameKey).toEqual({ contains: 'JOSE PER' });
    expect(args.where.active).toBeUndefined();
    expect(args.where.AND).toEqual([
      { payLines: { some: { active: true, homeSiteId: SITE } } },
      { payLines: { some: { active: true, homeSite: { supervisorId: SUPERVISOR } } } },
      // BR-06: a line with no wage yet blocks the close.
      { payLines: { some: { active: true, weeklyWages: { none: {} } } } },
    ]);
    expect(args.orderBy[0]).toEqual({ fullName: 'desc' });
    expect(db.worker.count.mock.calls[0]![0].where).toEqual(args.where);
  });

  it('refuses filters it cannot read', () => {
    expect(() => workerListQuerySchema.parse({ pageSize: '500' })).toThrow();
    expect(() => workerListQuerySchema.parse({ status: 'todos' })).toThrow();
    expect(() => workerListQuerySchema.parse({ siteId: 'obra-1' })).toThrow();
  });
});

describe('GET /workers', () => {
  it('needs a session and is in the API document', async () => {
    const { default: request } = await import('supertest');
    const { app } = await import('../src/app.js');
    expect((await request(app).get('/api/v1/workers')).status).toBe(401);

    const { buildOpenApiDocument } = await import('../src/core/openapi.js');
    expect(buildOpenApiDocument().paths?.['/api/v1/workers']?.get).toBeDefined();
  });
});
