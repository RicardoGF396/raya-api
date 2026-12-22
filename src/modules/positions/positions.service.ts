import { Prisma } from '@prisma/client';
import { prisma } from '../../db/prisma.js';
import { AppError } from '../../core/errors.js';
import { writeAuditLog } from '../../core/audit.js';
import { displayName, normalizeText } from '../imports/domain/normalize.js';

/**
 * Puestos. The catalog is what the picker offers; each pay line still keeps its puesto as text, so
 * a pay line belongs to the entry whose key its text normalizes to. That keeps every reader of
 * `pay_lines.position` as it was, and lets "Albañil" and "ALBAÑIL " count as one puesto.
 *
 * Unlike sites or workers, a puesto can be deleted, but only while no pay line has it: once one
 * does, deleting would leave that pay line pointing at nothing the picker knows.
 */

type AuditContext = { userId: string | null };
type Tx = Prisma.TransactionClient;

export interface PositionView {
  id: string;
  name: string;
  /// Active pay lines with this puesto: the people it applies to today.
  people: number;
  /// Every pay line with it, given baja or not. Any at all keeps it from being deleted.
  payLines: number;
}

export const positionKey = (name: string) => normalizeText(name);

/// How many pay lines have each puesto, by key, and how each key is spelled on them.
async function usageByKey(db: Tx | typeof prisma) {
  const groups = await db.payLine.groupBy({ by: ['position', 'active'], _count: { _all: true } });
  const usage = new Map<string, { people: number; payLines: number; spellings: Set<string> }>();
  for (const group of groups) {
    const key = positionKey(group.position);
    const entry = usage.get(key) ?? { people: 0, payLines: 0, spellings: new Set<string>() };
    entry.payLines += group._count._all;
    if (group.active) entry.people += group._count._all;
    entry.spellings.add(group.position);
    usage.set(key, entry);
  }
  return usage;
}

const view = (
  position: { id: string; name: string; nameKey: string },
  usage: Map<string, { people: number; payLines: number }>,
): PositionView => ({
  id: position.id,
  name: position.name,
  people: usage.get(position.nameKey)?.people ?? 0,
  payLines: usage.get(position.nameKey)?.payLines ?? 0,
});

export async function listPositions(): Promise<PositionView[]> {
  const [positions, usage] = await Promise.all([prisma.position.findMany(), usageByKey(prisma)]);
  return positions
    .map((position) => view(position, usage))
    .sort((a, b) => a.name.localeCompare(b.name, 'es'));
}

function cleanName(name: string) {
  const clean = displayName(name);
  if (clean === '') throw AppError.unprocessable('bad_request', 'Escribe el nombre del puesto.');
  return { name: clean, nameKey: positionKey(clean) };
}

export async function createPosition(name: string, context: AuditContext): Promise<PositionView> {
  const clean = cleanName(name);
  return prisma.$transaction(async (tx) => {
    const clash = await tx.position.findUnique({ where: { nameKey: clean.nameKey } });
    if (clash) throw AppError.conflict('conflict', `Ya existe el puesto "${clash.name}".`);
    const created = await tx.position.create({ data: clean });
    await writeAuditLog(tx, {
      tableName: 'positions',
      recordId: created.id,
      action: 'create',
      before: null,
      after: { name: created.name },
      reason: null,
      userId: context.userId,
    });
    return view(created, await usageByKey(tx));
  });
}

/**
 * Renames a puesto here and on every pay line that has it, in one transaction, so the catalog and
 * the payroll never disagree. Old weeks read the pay line, so they show the new name too, as they
 * do when a worker is renamed.
 */
export async function renamePosition(
  id: string,
  name: string,
  context: AuditContext,
): Promise<PositionView> {
  const clean = cleanName(name);
  return prisma.$transaction(async (tx) => {
    const position = await tx.position.findUnique({ where: { id } });
    if (!position) throw AppError.notFound('No encontramos ese puesto.');
    if (clean.nameKey !== position.nameKey) {
      const clash = await tx.position.findUnique({ where: { nameKey: clean.nameKey } });
      if (clash) throw AppError.conflict('conflict', `Ya existe el puesto "${clash.name}".`);
    }

    const usage = await usageByKey(tx);
    const spellings = [...(usage.get(position.nameKey)?.spellings ?? [])];
    let renamed = 0;
    try {
      const result = await tx.payLine.updateMany({
        where: { position: { in: spellings } },
        data: { position: clean.name },
      });
      renamed = result.count;
    } catch (error) {
      // BR-04: one pay line per worker and puesto. Two spellings of it on one worker would become
      // the same puesto twice.
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw AppError.conflict(
          'conflict',
          'Alguien tiene este puesto escrito de dos formas; revisa su ficha antes de renombrarlo.',
        );
      }
      throw error;
    }

    const updated = await tx.position.update({ where: { id }, data: clean });
    await writeAuditLog(tx, {
      tableName: 'positions',
      recordId: id,
      action: 'update',
      before: { name: position.name },
      after: { name: updated.name, payLinesRenamed: renamed },
      reason: null,
      userId: context.userId,
    });
    return view(updated, await usageByKey(tx));
  });
}

export async function deletePosition(id: string, context: AuditContext): Promise<void> {
  await prisma.$transaction(async (tx) => {
    const position = await tx.position.findUnique({ where: { id } });
    if (!position) throw AppError.notFound('No encontramos ese puesto.');
    const usage = (await usageByKey(tx)).get(position.nameKey);
    if (usage && usage.payLines > 0) {
      throw AppError.conflict(
        'conflict',
        usage.payLines === 1
          ? 'Una persona tiene este puesto, así que no se puede eliminar. Puedes renombrarlo.'
          : `${usage.payLines} personas tienen este puesto, así que no se puede eliminar. Puedes renombrarlo.`,
      );
    }
    await tx.position.delete({ where: { id } });
    await writeAuditLog(tx, {
      tableName: 'positions',
      recordId: id,
      action: 'delete',
      before: { name: position.name },
      after: null,
      reason: null,
      userId: context.userId,
    });
  });
}

/**
 * The catalog's spelling of a puesto, adding it first if it is new. Whatever writes a pay line goes
 * through here, so the picker always knows every puesto in use.
 */
export async function ensurePosition(tx: Tx, name: string, context: AuditContext): Promise<string> {
  const clean = cleanName(name);
  const existing = await tx.position.findUnique({ where: { nameKey: clean.nameKey } });
  if (existing) return existing.name;
  const created = await tx.position.create({ data: clean });
  await writeAuditLog(tx, {
    tableName: 'positions',
    recordId: created.id,
    action: 'create',
    before: null,
    after: { name: created.name },
    reason: null,
    userId: context.userId,
  });
  return created.name;
}
