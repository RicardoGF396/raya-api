import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Prisma } from '@prisma/client';

/**
 * Sprint 3B, with the database and the bucket stubbed out: what the token middleware lets
 * through, and what a signature in or out writes — or refuses to.
 */

const tx = {
  week: { findUnique: vi.fn() },
  $executeRaw: vi.fn(),
  punch: { create: vi.fn() },
  attendance: { findMany: vi.fn(), upsert: vi.fn() },
  auditLog: { create: vi.fn(), createMany: vi.fn() },
  $queryRaw: vi.fn(),
};

const db = {
  accessLink: { findUnique: vi.fn(), update: vi.fn() },
  accessLinkRateWindow: { deleteMany: vi.fn() },
  payLine: { findUnique: vi.fn(), findMany: vi.fn() },
  week: { findUnique: vi.fn() },
  punch: { findUnique: vi.fn(), findMany: vi.fn(), count: vi.fn(async () => 0) },
  $queryRaw: vi.fn(),
  $disconnect: vi.fn(),
  $transaction: vi.fn(async (callback: (client: typeof tx) => unknown) => callback(tx)),
};

vi.mock('../src/db/prisma.js', () => ({ prisma: db }));

const storage = { uploadSignature: vi.fn(), removeSignature: vi.fn(), signedSignatureUrl: vi.fn() };
vi.mock('../src/core/storage.js', () => storage);

const openWeek = vi.fn();
vi.mock('../src/modules/attendance/attendance.service.js', () => ({ openWeek }));

const { requireAccessLink } = await import('../src/modules/check-in/access-link.middleware.js');
const { punchIn, punchOut } = await import('../src/modules/check-in/check-in.service.js');
const { hashAccessToken, generateAccessToken } = await import('../src/core/access-token.js');
const { AppError } = await import('../src/core/errors.js');

const LINK = '00000000-0000-4000-8000-0000000000c1';
const LINE = '00000000-0000-4000-8000-0000000000a1';
const SITE = '00000000-0000-4000-8000-0000000000b1';
const OTHER_SITE = '00000000-0000-4000-8000-0000000000b2';
const PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

const link = {
  id: LINK,
  holderName: 'Encargado Ficticio',
  role: 'foreman' as const,
  sites: [{ id: SITE, name: 'Obra Uno' }],
};
// Monday 21 December 2026: 8:00 and 17:00 in Mexico.
const MORNING = new Date('2026-12-21T14:00:00.000Z');
const EVENING = new Date('2026-12-21T23:00:00.000Z');
const NOON = new Date('2026-12-21T18:00:00.000Z');
const DAY = new Date('2026-12-21T00:00:00.000Z');

function resetAll() {
  for (const group of [tx, db, storage]) {
    for (const model of Object.values(group)) {
      if (typeof model === 'function') {
        if (model !== db.$transaction) vi.mocked(model).mockReset();
        continue;
      }
      for (const method of Object.values(model as Record<string, ReturnType<typeof vi.fn>>))
        method.mockReset();
    }
  }
  openWeek.mockReset();
}

beforeEach(() => {
  resetAll();
  db.payLine.findUnique.mockResolvedValue({
    id: LINE,
    active: true,
    homeSiteId: SITE,
    transfers: [],
    worker: { fullName: 'Juan Prueba', active: true },
  });
  db.week.findUnique.mockResolvedValue(null);
  db.punch.findUnique.mockResolvedValue(null);
  db.payLine.findMany.mockResolvedValue([
    {
      id: LINE,
      position: 'Albañil',
      homeSiteId: SITE,
      worker: { fullName: 'Juan Prueba', alias: null },
      transfers: [],
    },
  ]);
  tx.punch.create.mockImplementation(async ({ data }: { data: { type: string } }) => ({
    id: `punch-${data.type}`,
    ...data,
  }));
  tx.attendance.upsert.mockResolvedValue({ id: 'att-1' });
  openWeek.mockResolvedValue({
    week: { id: 'week-1', status: 'open', cutoffAt: '2026-12-25T18:00:00.000Z' },
    created: false,
    defaultDays: 0,
  });
});

// ------------------------------------------------------------------ the token

async function runMiddleware(token: string | undefined) {
  const headers: Record<string, string> = {};
  const req = {
    header: (name: string) => (name === 'x-access-token' ? token : undefined),
  } as never;
  const res = { setHeader: (name: string, value: string) => (headers[name] = value) } as never;
  const next = vi.fn();
  await requireAccessLink(req, res, next);
  return { req: req as { accessLink?: unknown }, next, headers };
}

describe('the capture link token', () => {
  const token = generateAccessToken();
  // A foreman is a worker; their link opens the sites of their pay lines, read on each request.
  const activeLink = {
    id: LINK,
    role: 'foreman',
    active: true,
    lastUsedAt: null,
    worker: {
      id: 'worker-foreman',
      fullName: 'Encargado Ficticio',
      payLines: [
        { homeSite: { id: SITE, name: 'Obra Uno', active: true, signatureCapture: true } },
        { homeSite: { id: OTHER_SITE, name: 'Obra en papel', active: true, signatureCapture: false } },
      ],
    },
    supervisor: null,
  };

  it('is refused when missing or malformed, without touching the database', async () => {
    for (const value of [undefined, 'short', `${token}x`]) {
      const { next } = await runMiddleware(value);
      expect(next.mock.calls[0]![0]).toMatchObject({ code: 'invalid_token', status: 401 });
    }
    expect(db.accessLink.findUnique).not.toHaveBeenCalled();
  });

  it('is looked up by its hash, never by the token itself', async () => {
    db.accessLink.findUnique.mockResolvedValue(null);
    await runMiddleware(token);
    expect(db.accessLink.findUnique.mock.calls[0]![0].where).toEqual({
      tokenHash: hashAccessToken(token),
    });
  });

  it('stops working the moment the link is deactivated', async () => {
    db.accessLink.findUnique.mockResolvedValue({ ...activeLink, active: false });
    const { next } = await runMiddleware(token);
    expect(next.mock.calls[0]![0]).toMatchObject({ code: 'link_inactive', status: 403 });
  });

  it('opens only the active sites that capture on the phone', async () => {
    db.accessLink.findUnique.mockResolvedValue(activeLink);
    db.$queryRaw.mockResolvedValue([{ requests: 2 }]);
    const { req, next } = await runMiddleware(token);
    expect(next).toHaveBeenCalledWith();
    expect(req.accessLink).toMatchObject({
      id: LINK,
      holderName: 'Encargado Ficticio',
      sites: [{ id: SITE, name: 'Obra Uno' }],
    });
  });

  it('answers 429 with Retry-After past sixty requests in a minute', async () => {
    db.accessLink.findUnique.mockResolvedValue(activeLink);
    db.$queryRaw.mockResolvedValue([{ requests: 61 }]);
    const { next, headers } = await runMiddleware(token);
    expect(next.mock.calls[0]![0]).toMatchObject({ code: 'rate_limited', status: 429 });
    expect(Number(headers['Retry-After'])).toBeGreaterThan(0);
  });
});

// ------------------------------------------------------------------ signatures

describe('signing in', () => {
  it('refuses someone who is not on the site’s list today: the phone only records it', async () => {
    db.payLine.findUnique.mockResolvedValue({
      id: LINE,
      active: true,
      homeSiteId: OTHER_SITE,
      transfers: [],
      worker: { fullName: 'Juan Prueba', active: true },
    });
    db.punch.count.mockResolvedValue(0);
    await expect(
      punchIn(
        link,
        { siteId: SITE, payLineId: LINE, signature: PNG },
        { device: 'test', now: MORNING },
      ),
    ).rejects.toMatchObject({
      status: 403,
      message: expect.stringContaining('no está en la lista'),
    });
    expect(db.$transaction).not.toHaveBeenCalled();
  });

  it('stores the signature, then the punch at the server time, with its audit entry', async () => {
    db.punch.findMany.mockResolvedValue([
      {
        payLineId: LINE,
        type: 'in',
        serverTime: MORNING,
        payLine: { position: 'Albañil', worker: { fullName: 'Juan Prueba', alias: null } },
      },
    ]);
    const result = await punchIn(
      link,
      { siteId: SITE, payLineId: LINE, signature: PNG },
      { device: 'test', now: MORNING },
    );

    const path = storage.uploadSignature.mock.calls[0]![0] as string;
    expect(path).toMatch(new RegExp(`^${SITE}/2026-12-21/${LINE}-in-[0-9a-f-]{36}\\.png$`));
    expect(tx.punch.create.mock.calls[0]![0].data).toMatchObject({
      type: 'in',
      serverTime: MORNING,
      accessLinkId: LINK,
      date: DAY,
    });
    expect(tx.auditLog.createMany).toHaveBeenCalledOnce();
    expect(result.person.status).toBe('in');
  });

  it('refuses a site outside the link', async () => {
    await expect(
      punchIn(
        link,
        { siteId: OTHER_SITE, payLineId: LINE, signature: PNG },
        { device: null, now: MORNING },
      ),
    ).rejects.toMatchObject({ status: 403 });
    expect(storage.uploadSignature).not.toHaveBeenCalled();
  });

  it('refuses a signature that is not a PNG before storing anything', async () => {
    const jpeg = `data:image/png;base64,${Buffer.from([0xff, 0xd8, 0xff, ...new Array(40).fill(1)]).toString('base64')}`;
    await expect(
      punchIn(
        link,
        { siteId: SITE, payLineId: LINE, signature: jpeg },
        { device: null, now: MORNING },
      ),
    ).rejects.toMatchObject({ status: 422 });
    expect(storage.uploadSignature).not.toHaveBeenCalled();
  });

  it('refuses a second entry the same day', async () => {
    db.punch.findUnique.mockResolvedValue({ id: 'punch-in' });
    await expect(
      punchIn(link, { siteId: SITE, payLineId: LINE, signature: PNG }, { device: null, now: NOON }),
    ).rejects.toMatchObject({ status: 409 });
  });

  it('removes the stored signature when the punch cannot be saved', async () => {
    tx.punch.create.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('dup', { code: 'P2002', clientVersion: 'test' }),
    );
    storage.removeSignature.mockResolvedValue(undefined);
    await expect(
      punchIn(
        link,
        { siteId: SITE, payLineId: LINE, signature: PNG },
        { device: null, now: MORNING },
      ),
    ).rejects.toMatchObject({ status: 409 });
    expect(storage.removeSignature).toHaveBeenCalledWith(storage.uploadSignature.mock.calls[0]![0]);
  });

  it('refuses a closed week (BR-09)', async () => {
    db.week.findUnique.mockResolvedValue({ id: 'week-1', status: 'closed' });
    await expect(
      punchIn(
        link,
        { siteId: SITE, payLineId: LINE, signature: PNG },
        { device: null, now: MORNING },
      ),
    ).rejects.toBeInstanceOf(AppError);
  });
});

describe('signing out', () => {
  const punchedIn = (at: Date) => [{ id: 'punch-in', payLineId: LINE, type: 'in', serverTime: at }];

  beforeEach(() => {
    db.punch.findMany.mockImplementation(async ({ where }: { where: Record<string, unknown> }) =>
      'payLineId' in where ? punchedIn(MORNING) : [],
    );
    tx.attendance.findMany.mockResolvedValue([]);
  });

  it('needs an entry first', async () => {
    db.punch.findMany.mockResolvedValue([]);
    await expect(
      punchOut(
        link,
        { siteId: SITE, payLineId: LINE, signature: PNG },
        { device: null, now: EVENING },
      ),
    ).rejects.toMatchObject({ status: 409 });
  });

  it('writes a full day after nine hours, as a signature, locking the pay line first (BR-17, BR-03)', async () => {
    const order: string[] = [];
    tx.$queryRaw.mockImplementation(async () => order.push('lock'));
    tx.attendance.findMany.mockImplementation(async () => (order.push('read'), []));

    const result = await punchOut(
      link,
      { siteId: SITE, payLineId: LINE, signature: PNG },
      { device: null, now: EVENING },
    );

    expect(result).toMatchObject({ dayValue: 1, recorded: true });
    expect(order).toEqual(['lock', 'read']);
    expect(tx.attendance.upsert.mock.calls[0]![0].create).toMatchObject({
      value: 1,
      source: 'signature',
      isLate: false,
      weekId: 'week-1',
    });
    expect(openWeek).toHaveBeenCalledWith('2026-12-21', expect.objectContaining({ userId: null }));
  });

  it('proposes half a day under five hours (BR-17)', async () => {
    const result = await punchOut(
      link,
      { siteId: SITE, payLineId: LINE, signature: PNG },
      { device: null, now: NOON },
    );
    expect(result.dayValue).toBe(0.5);
    expect(tx.attendance.upsert.mock.calls[0]![0].create.value).toBe(0.5);
  });

  it('keeps the signatures but leaves the day to Normis when it would pass 1 between sites (BR-03)', async () => {
    tx.attendance.findMany.mockResolvedValue([
      {
        payLineId: LINE,
        date: DAY,
        siteId: OTHER_SITE,
        value: new Prisma.Decimal(1),
        isLate: false,
        source: 'paper',
      },
    ]);
    const result = await punchOut(
      link,
      { siteId: SITE, payLineId: LINE, signature: PNG },
      { device: null, now: EVENING },
    );

    expect(result).toMatchObject({ dayValue: 1, recorded: false });
    expect(tx.punch.create).toHaveBeenCalledOnce();
    expect(tx.attendance.upsert).not.toHaveBeenCalled();
    expect(tx.auditLog.createMany).toHaveBeenCalledOnce();
  });

  it('marks the day late after the cutoff (BR-07)', async () => {
    const saturday = new Date('2026-12-26T23:00:00.000Z');
    db.punch.findMany.mockImplementation(async ({ where }: { where: Record<string, unknown> }) =>
      'payLineId' in where ? punchedIn(new Date('2026-12-26T14:00:00.000Z')) : [],
    );
    await punchOut(
      link,
      { siteId: SITE, payLineId: LINE, signature: PNG },
      { device: null, now: saturday },
    );
    expect(tx.attendance.upsert.mock.calls[0]![0].create.isLate).toBe(true);
  });
});
