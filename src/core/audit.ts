import type { Prisma } from '@prisma/client';
import type { PrismaTransaction } from '../db/prisma.js';

export type AuditAction = 'create' | 'update' | 'delete';

export interface AuditEntry {
  tableName: string;
  recordId: string;
  action: AuditAction;
  before?: unknown;
  after?: unknown;
  reason?: string | null;
  userId?: string | null;
}

/// BR-16: every create, update and delete records who, when, before, after and why.
/// Always called with the same transaction client as the change itself.
export async function writeAuditLog(tx: PrismaTransaction, entry: AuditEntry): Promise<void> {
  await tx.auditLog.create({
    data: {
      tableName: entry.tableName,
      recordId: entry.recordId,
      action: entry.action,
      before: (entry.before ?? null) as Prisma.InputJsonValue,
      after: (entry.after ?? null) as Prisma.InputJsonValue,
      reason: entry.reason ?? null,
      userId: entry.userId ?? null,
    },
  });
}

/// BR-16 for a batch: one entry per row, written in a single statement inside the same transaction.
export async function writeAuditLogs(tx: PrismaTransaction, entries: AuditEntry[]): Promise<void> {
  if (entries.length === 0) return;
  await tx.auditLog.createMany({
    data: entries.map((entry) => ({
      tableName: entry.tableName,
      recordId: entry.recordId,
      action: entry.action,
      before: (entry.before ?? null) as Prisma.InputJsonValue,
      after: (entry.after ?? null) as Prisma.InputJsonValue,
      reason: entry.reason ?? null,
      userId: entry.userId ?? null,
    })),
  });
}
