import { ensurePosition } from '../positions/positions.service.js';
import { Prisma } from '@prisma/client';
import { prisma, type PrismaTransaction } from '../../db/prisma.js';
import { mondayOf } from './domain/week.js';
import type { ImportPreview } from './domain/types.js';
import { cutoffFor } from '../attendance/domain/cutoff.js';

/**
 * Writing a confirmed preview.
 *
 * Everything lands in one transaction (spec), and every row it creates leaves an audit entry whose
 * reason names the files it came from (BR-16). The import is idempotent: run it twice and the
 * second run adds nothing, because people, sites and pay lines are matched on their natural keys.
 */

export interface ConfirmResult {
  weekId: string;
  created: {
    supervisors: number;
    sites: number;
    workers: number;
    payLines: number;
    weeklyWages: number;
  };
  reused: { supervisors: number; sites: number; workers: number; payLines: number };
}

/// Interactive transactions default to five seconds; this one writes a few thousand rows.
const TRANSACTION_TIMEOUT_MS = 120_000;

async function auditMany(
  tx: PrismaTransaction,
  rows: Array<{ tableName: string; recordId: string; after: unknown }>,
  reason: string,
  userId: string | null,
): Promise<void> {
  if (rows.length === 0) return;
  await tx.auditLog.createMany({
    data: rows.map((row) => ({
      tableName: row.tableName,
      recordId: row.recordId,
      action: 'create' as const,
      before: Prisma.JsonNull,
      after: row.after as Prisma.InputJsonValue,
      reason,
      userId,
    })),
  });
}

export async function confirmImport(
  preview: ImportPreview,
  context: { userId: string | null; sourceFiles: string[] },
): Promise<ConfirmResult> {
  const weekStart = mondayOf(preview.week.startsOn);
  const reason = `Importación del Excel: ${context.sourceFiles.join(', ')}`;

  return prisma.$transaction(
    async (tx) => {
      const created = { supervisors: 0, sites: 0, workers: 0, payLines: 0, weeklyWages: 0 };
      const reused = { supervisors: 0, sites: 0, workers: 0, payLines: 0 };
      const audits: Array<{ tableName: string; recordId: string; after: unknown }> = [];

      const week = await tx.week.upsert({
        where: { startsOn: new Date(`${weekStart}T00:00:00.000Z`) },
        update: {},
        create: {
          startsOn: new Date(`${weekStart}T00:00:00.000Z`),
          cutoffAt: cutoffFor(weekStart),
        },
      });

      // Supervisors, by name: the files identify a residente no other way.
      const supervisorIds = new Map<string, string>();
      for (const name of preview.supervisors) {
        const existing = await tx.supervisor.findUnique({ where: { name } });
        if (existing) {
          supervisorIds.set(name, existing.id);
          reused.supervisors += 1;
          continue;
        }
        const supervisor = await tx.supervisor.create({ data: { name } });
        supervisorIds.set(name, supervisor.id);
        created.supervisors += 1;
        audits.push({ tableName: 'supervisors', recordId: supervisor.id, after: { name } });
      }

      const siteIds = new Map<string, string>();
      for (const site of preview.sites) {
        const existing = await tx.site.findUnique({ where: { name: site.name } });
        if (existing) {
          siteIds.set(site.name, existing.id);
          reused.sites += 1;
          // A site that arrives under a residente it did not have yet gets the new one.
          const supervisorId = supervisorIds.get(site.supervisorName) ?? null;
          if (supervisorId && existing.supervisorId !== supervisorId) {
            await tx.site.update({ where: { id: existing.id }, data: { supervisorId } });
          }
          continue;
        }
        const row = await tx.site.create({
          data: { name: site.name, supervisorId: supervisorIds.get(site.supervisorName) ?? null },
        });
        siteIds.set(site.name, row.id);
        created.sites += 1;
        audits.push({
          tableName: 'sites',
          recordId: row.id,
          after: { name: site.name, supervisor: site.supervisorName },
        });
      }

      for (const worker of preview.workers) {
        let workerId: string;
        const existing = await tx.worker.findUnique({ where: { nameKey: worker.workerKey } });
        if (existing) {
          workerId = existing.id;
          reused.workers += 1;
        } else {
          const row = await tx.worker.create({
            data: { fullName: worker.fullName, nameKey: worker.workerKey },
          });
          workerId = row.id;
          created.workers += 1;
          audits.push({
            tableName: 'workers',
            recordId: row.id,
            after: { fullName: worker.fullName },
          });
        }

        for (const position of worker.positions) {
          // BR-04: one pay line per paid position, each with its own wage.
          const positionName = position.position || 'SIN PUESTO';
          // The picker learns every puesto the file brings. The pay line keeps the file's spelling,
          // which is what the next import of the same file will look it up by.
          await ensurePosition(tx, positionName, context);
          const homeSiteId = siteIds.get(position.siteName) ?? null;

          const existingLine = await tx.payLine.findUnique({
            where: { workerId_position: { workerId, position: positionName } },
          });
          let payLineId: string;
          if (existingLine) {
            payLineId = existingLine.id;
            reused.payLines += 1;
          } else {
            const row = await tx.payLine.create({
              data: { workerId, position: positionName, homeSiteId },
            });
            payLineId = row.id;
            created.payLines += 1;
            audits.push({
              tableName: 'pay_lines',
              recordId: row.id,
              after: { worker: worker.fullName, position: positionName, site: position.siteName },
            });
          }

          if (position.weeklyWageCents === null) continue;

          // BR-06: a wage is never edited, a new one is added, and it records who authorised it,
          // when, and the week it applies from. For an import that is the person who confirmed it.
          // An import never corrects a wage somebody already authorized: it only fills a gap.
          const wage = await tx.weeklyWage.findFirst({
            where: { payLineId, effectiveWeekId: week.id },
            select: { id: true },
          });
          if (wage) continue;

          const row = await tx.weeklyWage.create({
            data: {
              payLineId,
              amountCents: position.weeklyWageCents,
              effectiveWeekId: week.id,
              authorizedBy: context.userId ?? 'import',
              authorizedAt: new Date(),
              reason,
            },
          });
          created.weeklyWages += 1;
          audits.push({
            tableName: 'weekly_wages',
            recordId: row.id,
            after: {
              worker: worker.fullName,
              position: positionName,
              amountCents: position.weeklyWageCents,
            },
          });
        }
      }

      await auditMany(tx, audits, reason, context.userId);

      return { weekId: week.id, created, reused };
    },
    { timeout: TRANSACTION_TIMEOUT_MS, maxWait: 10_000 },
  );
}
