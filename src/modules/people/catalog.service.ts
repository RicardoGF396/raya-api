import { prisma } from '../../db/prisma.js';
import { AppError } from '../../core/errors.js';
import { writeAuditLog } from '../../core/audit.js';
import { workerKey, displayName } from '../imports/domain/normalize.js';
import { similarWorkers } from './people.service.js';
import { ensurePosition } from '../positions/positions.service.js';

/**
 * Sites, supervisors and workers: the lists everything else hangs off.
 *
 * Nothing here is ever deleted. A site with a year of payroll behind it, or a worker who left in
 * March, still has to be readable when somebody opens an old week (BR-16), so a "baja" sets
 * `active` to false and leaves the history where it is.
 */

type AuditContext = { userId: string | null };

// ------------------------------------------------------------------ supervisors

export async function listSupervisors(includeInactive = false) {
  return prisma.supervisor.findMany({
    where: includeInactive ? {} : { active: true },
    orderBy: { name: 'asc' },
    include: { _count: { select: { sites: true } } },
  });
}

export async function createSupervisor(name: string, context: AuditContext) {
  const clean = displayName(name);
  if (clean === '') throw AppError.unprocessable('bad_request', 'El residente necesita un nombre.');

  const existing = await prisma.supervisor.findUnique({ where: { name: clean } });
  if (existing) {
    throw AppError.conflict('conflict', `Ya hay un residente llamado "${clean}".`);
  }

  return prisma.$transaction(async (tx) => {
    const supervisor = await tx.supervisor.create({ data: { name: clean } });
    await writeAuditLog(tx, {
      tableName: 'supervisors',
      recordId: supervisor.id,
      action: 'create',
      before: null,
      after: { name: supervisor.name },
      reason: null,
      userId: context.userId,
    });
    return supervisor;
  });
}

export async function setSupervisorActive(id: string, active: boolean, context: AuditContext) {
  return updateSupervisor(id, { active }, context);
}

/// Rename a supervisor, or give them alta/baja. Names stay unique, as on creation.
export async function updateSupervisor(
  id: string,
  input: { name?: string; active?: boolean },
  context: AuditContext,
) {
  return prisma.$transaction(async (tx) => {
    const supervisor = await tx.supervisor.findUnique({ where: { id } });
    if (!supervisor) throw AppError.notFound('No encontramos ese residente.');

    const name = input.name === undefined ? undefined : displayName(input.name);
    if (name === '')
      throw AppError.unprocessable('bad_request', 'El residente necesita un nombre.');
    if (name && name !== supervisor.name) {
      const clash = await tx.supervisor.findUnique({ where: { name } });
      if (clash) throw AppError.conflict('conflict', `Ya hay un residente llamado "${name}".`);
    }

    const updated = await tx.supervisor.update({
      where: { id },
      data: {
        ...(name !== undefined ? { name } : {}),
        ...(input.active !== undefined ? { active: input.active } : {}),
      },
    });
    await writeAuditLog(tx, {
      tableName: 'supervisors',
      recordId: id,
      action: 'update',
      before: { name: supervisor.name, active: supervisor.active },
      after: { name: updated.name, active: updated.active },
      reason: null,
      userId: context.userId,
    });
    return updated;
  });
}

// ------------------------------------------------------------------ sites

export async function listSites(includeInactive = false) {
  return prisma.site.findMany({
    where: includeInactive ? {} : { active: true },
    orderBy: { name: 'asc' },
    include: {
      supervisor: { select: { id: true, name: true } },
      _count: { select: { payLines: true } },
    },
  });
}

export async function createSite(
  input: {
    name: string;
    address?: string | null;
    supervisorId?: string | null;
    signatureCapture?: boolean;
  },
  context: AuditContext,
) {
  const clean = displayName(input.name);
  if (clean === '') throw AppError.unprocessable('bad_request', 'La obra necesita un nombre.');

  const existing = await prisma.site.findUnique({ where: { name: clean } });
  if (existing) throw AppError.conflict('conflict', `Ya hay una obra llamada "${clean}".`);

  if (input.supervisorId) {
    const supervisor = await prisma.supervisor.findUnique({ where: { id: input.supervisorId } });
    if (!supervisor) throw AppError.notFound('No encontramos ese residente.');
  }

  return prisma.$transaction(async (tx) => {
    const site = await tx.site.create({
      data: {
        name: clean,
        address: input.address ?? null,
        supervisorId: input.supervisorId ?? null,
        signatureCapture: input.signatureCapture ?? false,
      },
      include: { supervisor: { select: { id: true, name: true } } },
    });
    await writeAuditLog(tx, {
      tableName: 'sites',
      recordId: site.id,
      action: 'create',
      before: null,
      after: { name: site.name, supervisor: site.supervisor?.name ?? null },
      reason: null,
      userId: context.userId,
    });
    return site;
  });
}

export async function updateSite(
  id: string,
  input: {
    name?: string;
    address?: string | null;
    supervisorId?: string | null;
    signatureCapture?: boolean;
    active?: boolean;
  },
  context: AuditContext,
) {
  return prisma.$transaction(async (tx) => {
    const site = await tx.site.findUnique({ where: { id }, include: { supervisor: true } });
    if (!site) throw AppError.notFound('No encontramos esa obra.');

    const name = input.name === undefined ? undefined : displayName(input.name);
    if (name === '') throw AppError.unprocessable('bad_request', 'La obra necesita un nombre.');
    if (name && name !== site.name) {
      const clash = await tx.site.findUnique({ where: { name } });
      if (clash) throw AppError.conflict('conflict', `Ya hay una obra llamada "${name}".`);
    }

    const updated = await tx.site.update({
      where: { id },
      data: {
        ...(name !== undefined ? { name } : {}),
        ...(input.address !== undefined ? { address: input.address } : {}),
        ...(input.supervisorId !== undefined ? { supervisorId: input.supervisorId } : {}),
        ...(input.signatureCapture !== undefined
          ? { signatureCapture: input.signatureCapture }
          : {}),
        ...(input.active !== undefined ? { active: input.active } : {}),
      },
      include: { supervisor: { select: { id: true, name: true } } },
    });

    await writeAuditLog(tx, {
      tableName: 'sites',
      recordId: id,
      action: 'update',
      before: { name: site.name, active: site.active, supervisor: site.supervisor?.name ?? null },
      after: {
        name: updated.name,
        active: updated.active,
        supervisor: updated.supervisor?.name ?? null,
      },
      reason: null,
      userId: context.userId,
    });
    return updated;
  });
}

// ------------------------------------------------------------------ workers

export interface CreateWorkerInput {
  fullName: string;
  alias?: string | null;
  position: string;
  siteId?: string | null;
  /// Set after the caller has seen the near-matches and decided this is a different person.
  ignoreSimilar?: boolean;
}

export interface CreateWorkerResult {
  worker: { id: string; fullName: string } | null;
  /// Names close enough that this is probably the same person typed twice.
  similar: Array<{ id: string; fullName: string; similarity: number }>;
}

export async function createWorker(
  input: CreateWorkerInput,
  context: AuditContext,
): Promise<CreateWorkerResult> {
  const fullName = displayName(input.fullName);
  if (fullName === '')
    throw AppError.unprocessable('bad_request', 'El trabajador necesita un nombre.');

  if (displayName(input.position) === '') {
    throw AppError.unprocessable('bad_request', 'El trabajador necesita un puesto.');
  }

  const key = workerKey(fullName);

  // The same name written twice is the same person (BR-04), and that is settled, not a suggestion.
  const exact = await prisma.worker.findUnique({ where: { nameKey: key } });
  if (exact) {
    throw AppError.conflict('conflict', `${exact.fullName} ya está dado de alta.`);
  }

  // A near-match is a question for a person: homonyms are real on a construction site, so this
  // hands back the candidates and waits instead of refusing.
  if (!input.ignoreSimilar) {
    const similar = await similarWorkers(fullName);
    if (similar.length > 0) return { worker: null, similar };
  }

  if (input.siteId) {
    const site = await prisma.site.findUnique({ where: { id: input.siteId } });
    if (!site) throw AppError.notFound('No encontramos esa obra.');
    if (!site.active) {
      throw AppError.unprocessable('bad_request', `La obra "${site.name}" está dada de baja.`);
    }
  }

  const worker = await prisma.$transaction(async (tx) => {
    const created = await tx.worker.create({
      data: { fullName, nameKey: key, alias: input.alias ?? null },
    });
    // The catalog's spelling, so "albañil" typed by hand joins the existing "Albañil".
    const position = await ensurePosition(tx, input.position, context);
    const payLine = await tx.payLine.create({
      data: { workerId: created.id, position, homeSiteId: input.siteId ?? null },
    });

    await writeAuditLog(tx, {
      tableName: 'workers',
      recordId: created.id,
      action: 'create',
      before: null,
      after: { fullName: created.fullName, position, siteId: input.siteId ?? null },
      reason: null,
      userId: context.userId,
    });
    await writeAuditLog(tx, {
      tableName: 'pay_lines',
      recordId: payLine.id,
      action: 'create',
      before: null,
      after: { worker: created.fullName, position },
      reason: null,
      userId: context.userId,
    });
    return created;
  });

  return { worker: { id: worker.id, fullName: worker.fullName }, similar: [] };
}

export async function setWorkerActive(id: string, active: boolean, context: AuditContext) {
  return updateWorker(id, { active }, context);
}

/**
 * The editable cells of a worker: name, contract and alta/baja. A new name gets a new name key, and
 * two people may not share one (BR-04: one person, one record).
 */
export async function updateWorker(
  id: string,
  input: { fullName?: string; contractReceived?: boolean; active?: boolean },
  context: AuditContext,
) {
  return prisma.$transaction(async (tx) => {
    const worker = await tx.worker.findUnique({ where: { id } });
    if (!worker) throw AppError.notFound('No encontramos a esa persona.');

    const fullName = input.fullName === undefined ? undefined : displayName(input.fullName);
    if (fullName === '') throw AppError.unprocessable('bad_request', 'Escribe el nombre completo.');
    const nameKey = fullName === undefined ? undefined : workerKey(fullName);
    if (nameKey && nameKey !== worker.nameKey) {
      const clash = await tx.worker.findUnique({ where: { nameKey } });
      if (clash)
        throw AppError.conflict('conflict', `Ya hay una persona llamada "${clash.fullName}".`);
    }

    const updated = await tx.worker.update({
      where: { id },
      data: {
        ...(fullName !== undefined ? { fullName, nameKey } : {}),
        ...(input.contractReceived !== undefined
          ? { contractReceived: input.contractReceived }
          : {}),
        ...(input.active !== undefined ? { active: input.active } : {}),
      },
    });
    // A worker going inactive takes their pay lines with them; nothing is removed.
    if (input.active !== undefined) {
      await tx.payLine.updateMany({ where: { workerId: id }, data: { active: input.active } });
    }

    await writeAuditLog(tx, {
      tableName: 'workers',
      recordId: id,
      action: 'update',
      before: {
        fullName: worker.fullName,
        contractReceived: worker.contractReceived,
        active: worker.active,
      },
      after: {
        fullName: updated.fullName,
        contractReceived: updated.contractReceived,
        active: updated.active,
      },
      reason: null,
      userId: context.userId,
    });
    return updated;
  });
}
