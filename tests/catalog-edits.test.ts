import { beforeEach, describe, expect, it, vi } from 'vitest';

/// Editing in the cells of the Residentes and Trabajadores tables. Fictional data only.

const db = {
  supervisor: { findUnique: vi.fn(), update: vi.fn() },
  worker: { findUnique: vi.fn(), update: vi.fn() },
  payLine: { updateMany: vi.fn() },
  auditLog: { create: vi.fn() },
  $disconnect: vi.fn(),
  $transaction: vi.fn(async (callback: (client: unknown) => unknown) => callback(db)),
};
vi.mock('../src/db/prisma.js', () => ({ prisma: db }));

const { updateSupervisor, updateWorker } = await import('../src/modules/people/catalog.service.js');
const { updateWorkerSchema } = await import('../src/modules/people/people.schemas.js');

const context = { userId: 'user-1' };

beforeEach(() => {
  for (const model of [db.supervisor, db.worker]) {
    model.findUnique.mockReset();
    model.update.mockReset();
  }
  db.payLine.updateMany.mockReset();
  db.auditLog.create.mockReset();
});

describe('renaming a supervisor', () => {
  it('cleans the name, keeps it unique and records the change (BR-16)', async () => {
    db.supervisor.findUnique
      .mockResolvedValueOnce({ id: 's1', name: 'Residente Demo', active: true })
      .mockResolvedValueOnce(null);
    db.supervisor.update.mockResolvedValue({ id: 's1', name: 'Residente Demo Uno', active: true });

    await updateSupervisor('s1', { name: '  Residente   Demo Uno ' }, context);

    expect(db.supervisor.update.mock.calls[0]![0].data).toEqual({ name: 'Residente Demo Uno' });
    expect(db.auditLog.create).toHaveBeenCalledOnce();
  });

  it('refuses a name another supervisor already has', async () => {
    db.supervisor.findUnique
      .mockResolvedValueOnce({ id: 's1', name: 'Residente Demo', active: true })
      .mockResolvedValueOnce({ id: 's2', name: 'Residente Dos' });

    await expect(updateSupervisor('s1', { name: 'Residente Dos' }, context)).rejects.toMatchObject({
      status: 409,
    });
    expect(db.supervisor.update).not.toHaveBeenCalled();
  });
});

describe('editing a worker', () => {
  const worker = {
    id: 'w1',
    fullName: 'Ana Ejemplo',
    nameKey: 'ANA EJEMPLO',
    active: true,
    contractReceived: false,
  };

  it('renames with a new name key and refuses one somebody else has (BR-04)', async () => {
    db.worker.findUnique
      .mockResolvedValueOnce(worker)
      .mockResolvedValueOnce({ id: 'w2', fullName: 'Ána Ejémplo Dos' });
    await expect(
      updateWorker('w1', { fullName: 'Ana Ejemplo Dos' }, context),
    ).rejects.toMatchObject({ status: 409 });

    db.worker.findUnique.mockResolvedValueOnce(worker).mockResolvedValueOnce(null);
    db.worker.update.mockResolvedValue({ ...worker, fullName: 'Ana María Ejemplo' });
    await updateWorker('w1', { fullName: 'Ana María Ejemplo' }, context);
    expect(db.worker.update.mock.calls[0]![0].data).toEqual({
      fullName: 'Ana María Ejemplo',
      nameKey: 'ANA MARIA EJEMPLO',
    });
  });

  it('marks the contract without touching the pay lines', async () => {
    db.worker.findUnique.mockResolvedValue(worker);
    db.worker.update.mockResolvedValue({ ...worker, contractReceived: true });
    await updateWorker('w1', { contractReceived: true }, context);
    expect(db.worker.update.mock.calls[0]![0].data).toEqual({ contractReceived: true });
    expect(db.payLine.updateMany).not.toHaveBeenCalled();
  });

  it('takes the pay lines along on a baja', async () => {
    db.worker.findUnique.mockResolvedValue(worker);
    db.worker.update.mockResolvedValue({ ...worker, active: false });
    await updateWorker('w1', { active: false }, context);
    expect(db.payLine.updateMany).toHaveBeenCalledWith({
      where: { workerId: 'w1' },
      data: { active: false },
    });
  });

  it('needs something to change, and never the wage or the site', () => {
    expect(() => updateWorkerSchema.parse({})).toThrow();
    expect(updateWorkerSchema.parse({ active: true, weeklyWageCents: 1 })).toEqual({
      active: true,
    });
  });
});
