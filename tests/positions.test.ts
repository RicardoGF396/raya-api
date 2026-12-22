import { beforeEach, describe, expect, it, vi } from 'vitest';

/// Puestos: the catalog behind the position picker. Fictional data only.

const db = {
  position: { findUnique: vi.fn(), findMany: vi.fn(), create: vi.fn(), update: vi.fn(), delete: vi.fn() },
  payLine: { groupBy: vi.fn(), updateMany: vi.fn() },
  auditLog: { create: vi.fn() },
  $disconnect: vi.fn(),
  $transaction: vi.fn(async (callback: (client: unknown) => unknown) => callback(db)),
};
vi.mock('../src/db/prisma.js', () => ({ prisma: db }));

const { createPosition, deletePosition, ensurePosition, listPositions, renamePosition } = await import(
  '../src/modules/positions/positions.service.js'
);

const context = { userId: 'user-1' };
const ALBANIL = { id: 'p1', name: 'Albañil', nameKey: 'ALBANIL' };
// Two spellings of one puesto, one of them given baja, and another puesto.
const GROUPS = [
  { position: 'Albañil', active: true, _count: { _all: 3 } },
  { position: 'ALBAÑIL ', active: false, _count: { _all: 1 } },
  { position: 'Peón', active: true, _count: { _all: 2 } },
];

beforeEach(() => {
  for (const fn of [
    ...Object.values(db.position),
    db.payLine.groupBy,
    db.payLine.updateMany,
    db.auditLog.create,
  ]) {
    fn.mockReset();
  }
  db.payLine.groupBy.mockResolvedValue(GROUPS);
});

describe('the list of puestos', () => {
  it('counts every spelling of a puesto as one, and its people apart from its history', async () => {
    db.position.findMany.mockResolvedValue([
      { id: 'p2', name: 'Peón', nameKey: 'PEON' },
      ALBANIL,
      { id: 'p3', name: 'Velador', nameKey: 'VELADOR' },
    ]);
    expect(await listPositions()).toEqual([
      { id: 'p1', name: 'Albañil', people: 3, payLines: 4 },
      { id: 'p2', name: 'Peón', people: 2, payLines: 2 },
      { id: 'p3', name: 'Velador', people: 0, payLines: 0 },
    ]);
  });
});

describe('creating a puesto', () => {
  it('refuses one that only differs in accents or case', async () => {
    db.position.findUnique.mockResolvedValue(ALBANIL);
    await expect(createPosition('albanil', context)).rejects.toMatchObject({ status: 409 });
    expect(db.position.create).not.toHaveBeenCalled();
  });

  it('cleans the name and records it (BR-16)', async () => {
    db.position.findUnique.mockResolvedValue(null);
    db.position.create.mockImplementation(async ({ data }) => ({ id: 'p9', ...data }));
    const created = await createPosition('  Oficial   de primera ', context);
    expect(db.position.create.mock.calls[0]![0].data).toEqual({
      name: 'Oficial de primera',
      nameKey: 'OFICIAL DE PRIMERA',
    });
    expect(created).toEqual({ id: 'p9', name: 'Oficial de primera', people: 0, payLines: 0 });
    expect(db.auditLog.create).toHaveBeenCalledOnce();
  });
});

describe('renaming a puesto', () => {
  it('renames it on every pay line, whichever way they spell it', async () => {
    db.position.findUnique.mockResolvedValueOnce(ALBANIL).mockResolvedValueOnce(null);
    db.payLine.updateMany.mockResolvedValue({ count: 4 });
    db.position.update.mockImplementation(async ({ data }) => ({ id: 'p1', ...data }));

    await renamePosition('p1', 'Oficial albañil', context);

    const { where, data } = db.payLine.updateMany.mock.calls[0]![0];
    expect(new Set(where.position.in)).toEqual(new Set(['Albañil', 'ALBAÑIL ']));
    expect(data).toEqual({ position: 'Oficial albañil' });
    expect(db.auditLog.create.mock.calls[0]![0].data).toMatchObject({ tableName: 'positions' });
  });

  it('refuses a name another puesto has', async () => {
    db.position.findUnique
      .mockResolvedValueOnce(ALBANIL)
      .mockResolvedValueOnce({ id: 'p2', name: 'Peón', nameKey: 'PEON' });
    await expect(renamePosition('p1', 'peon', context)).rejects.toMatchObject({ status: 409 });
    expect(db.payLine.updateMany).not.toHaveBeenCalled();
  });
});

describe('deleting a puesto', () => {
  it('refuses while any pay line has it, even one given baja', async () => {
    db.position.findUnique.mockResolvedValue(ALBANIL);
    await expect(deletePosition('p1', context)).rejects.toMatchObject({
      status: 409,
      message: expect.stringContaining('4 personas'),
    });
    expect(db.position.delete).not.toHaveBeenCalled();
  });

  it('deletes one nobody has, and records it', async () => {
    db.position.findUnique.mockResolvedValue({ id: 'p3', name: 'Velador', nameKey: 'VELADOR' });
    await deletePosition('p3', context);
    expect(db.position.delete).toHaveBeenCalledWith({ where: { id: 'p3' } });
    expect(db.auditLog.create.mock.calls[0]![0].data).toMatchObject({ action: 'delete' });
  });
});

describe('a pay line written with a puesto', () => {
  it('takes the catalog’s spelling when it is already there', async () => {
    db.position.findUnique.mockResolvedValue(ALBANIL);
    expect(await ensurePosition(db as never, 'albañil', context)).toBe('Albañil');
    expect(db.position.create).not.toHaveBeenCalled();
  });

  it('adds it to the catalog when it is new', async () => {
    db.position.findUnique.mockResolvedValue(null);
    db.position.create.mockImplementation(async ({ data }) => ({ id: 'p9', ...data }));
    expect(await ensurePosition(db as never, 'Velador', context)).toBe('Velador');
    expect(db.position.create).toHaveBeenCalledOnce();
  });
});
