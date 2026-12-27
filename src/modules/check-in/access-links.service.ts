import { Prisma } from '@prisma/client';
import { prisma } from '../../db/prisma.js';
import { AppError } from '../../core/errors.js';
import { writeAuditLog } from '../../core/audit.js';
import { randomUUID } from 'node:crypto';
import {
  decryptAccessToken,
  encryptAccessToken,
  generateAccessToken,
  hashAccessToken,
} from '../../core/access-token.js';
import { logger } from '../../core/logger.js';
import { captureSites, holderInclude, linkHolder, type LinkHolderRow } from './domain/link-holder.js';

/**
 * Capture links, as Normis manages them (sprint 3B). Each belongs to a person from the catalogs: a
 * foreman is a worker, a supervisor a residente. The sites a link opens are theirs, read each time
 * (see `domain/link-holder.ts`); only sites that capture on the phone qualify.
 */

export interface AccessLinkView {
  id: string;
  holderName: string;
  /// The worker (foreman) or residente (supervisor) the link belongs to.
  holderId: string;
  role: 'foreman' | 'supervisor';
  active: boolean;
  lastUsedAt: string | null;
  createdAt: string;
  sites: Array<{ id: string; name: string }>;
  /// Whether the link can be shown again. Links made before they were stored encrypted cannot;
  /// regenerating one gives it a new address that can.
  viewable: boolean;
}

type LinkRow = LinkHolderRow & {
  id: string;
  active: boolean;
  lastUsedAt: Date | null;
  createdAt: Date;
  tokenCiphertext: string | null;
};

function toView(link: LinkRow): AccessLinkView {
  const holder = linkHolder(link);
  return {
    id: link.id,
    holderName: holder.name,
    holderId: holder.id,
    role: link.role,
    active: link.active,
    lastUsedAt: link.lastUsedAt?.toISOString() ?? null,
    createdAt: link.createdAt.toISOString(),
    sites: holder.sites,
    viewable: link.active && link.tokenCiphertext !== null,
  };
}

const withSites = holderInclude;

export async function listAccessLinks(): Promise<AccessLinkView[]> {
  const links = await prisma.accessLink.findMany({
    include: withSites,
    orderBy: [{ active: 'desc' }, { createdAt: 'desc' }],
  });
  return links.map(toView);
}

export interface CreatedAccessLink {
  link: AccessLinkView;
  /// Also kept encrypted, so it can be shown again (see `getAccessLinkToken`).
  token: string;
}

export type CreateAccessLinkInput =
  | { role: 'foreman'; workerId: string }
  | { role: 'supervisor'; supervisorId: string };

const siteFields = { id: true, name: true, active: true, signatureCapture: true } as const;

/// The person the link is for, checked: they exist, are active, and have a site that captures on
/// the phone — a link that opens nothing would only confuse whoever receives it.
async function holderFor(input: CreateAccessLinkInput) {
  if (input.role === 'foreman') {
    const worker = await prisma.worker.findUnique({
      where: { id: input.workerId },
      select: {
        fullName: true,
        active: true,
        payLines: { where: { active: true }, select: { homeSite: { select: siteFields } } },
      },
    });
    if (!worker) throw AppError.notFound('No encontramos a ese trabajador.');
    if (!worker.active) throw AppError.badRequest(`${worker.fullName} está dado de baja.`);
    if (captureSites(worker.payLines.map((line) => line.homeSite)).length === 0) {
      throw AppError.badRequest(
        `${worker.fullName} no trabaja en ninguna obra con captura en celular. Actívala en la obra o muévelo a una que la tenga.`,
      );
    }
    return { name: worker.fullName, where: { workerId: input.workerId } };
  }
  const supervisor = await prisma.supervisor.findUnique({
    where: { id: input.supervisorId },
    select: { name: true, active: true, sites: { select: siteFields } },
  });
  if (!supervisor) throw AppError.notFound('No encontramos a ese residente.');
  if (!supervisor.active) throw AppError.badRequest(`${supervisor.name} está dado de baja.`);
  if (captureSites(supervisor.sites).length === 0) {
    throw AppError.badRequest(
      `Ninguna obra de ${supervisor.name} tiene captura en celular. Actívala en Obras antes de crear su link.`,
    );
  }
  return { name: supervisor.name, where: { supervisorId: input.supervisorId } };
}

export async function createAccessLink(
  input: CreateAccessLinkInput,
  context: { userId: string | null },
): Promise<CreatedAccessLink> {
  const holder = await holderFor(input);
  const alreadyLinked = () =>
    AppError.conflict(
      'conflict',
      `${holder.name} ya tiene un link activo. Si lo perdió, regenéralo desde la lista.`,
    );
  if (await prisma.accessLink.findFirst({ where: { ...holder.where, active: true } })) {
    throw alreadyLinked();
  }

  const token = generateAccessToken();
  // The id is chosen here: the encrypted token is bound to it.
  const id = randomUUID();
  try {
    const link = await prisma.$transaction(async (tx) => {
      const created = await tx.accessLink.create({
        data: {
          id,
          tokenCiphertext: encryptAccessToken(token, id),
          role: input.role,
          ...holder.where,
          tokenHash: hashAccessToken(token),
        },
        include: withSites,
      });
      // Neither the hash nor the ciphertext is audited: the history is not a second place to look.
      await writeAuditLog(tx, {
        tableName: 'access_links',
        recordId: created.id,
        action: 'create',
        after: { role: created.role, ...holder.where, holderName: holder.name },
        reason: 'Link de captura creado',
        userId: context.userId,
      });
      return created;
    });
    return { link: toView(link), token };
  } catch (error) {
    // Two creates at once: the partial unique index keeps it to one active link per person.
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      throw alreadyLinked();
    }
    throw error;
  }
}

export async function deactivateAccessLink(
  id: string,
  context: { userId: string | null },
): Promise<AccessLinkView> {
  return prisma.$transaction(async (tx) => {
    const before = await tx.accessLink.findUnique({ where: { id } });
    if (!before) throw AppError.notFound('No encontramos ese link.');
    const link = await tx.accessLink.update({
      where: { id },
      data: { active: false },
      include: withSites,
    });
    if (before.active) {
      await writeAuditLog(tx, {
        tableName: 'access_links',
        recordId: id,
        action: 'update',
        before: { active: true },
        after: { active: false },
        reason: 'Link de captura desactivado',
        userId: context.userId,
      });
    }
    return toView(link);
  });
}

/**
 * The link's token, to show it again. Only for an active link stored encrypted; the token is
 * checked against its hash before it leaves, so a damaged value never goes out as a link.
 */
export async function getAccessLinkToken(
  id: string,
  context: { userId: string | null },
): Promise<{ token: string }> {
  const link = await prisma.accessLink.findUnique({ where: { id } });
  if (!link) throw AppError.notFound('No encontramos ese link.');
  if (!link.active) throw AppError.conflict('conflict', 'Ese link está desactivado.');
  if (!link.tokenCiphertext) {
    throw AppError.conflict(
      'conflict',
      'Este link se creó antes de que se pudieran volver a ver. Regenéralo para tener uno que sí.',
    );
  }
  const token = decryptAccessToken(link.tokenCiphertext, link.id);
  if (!token || hashAccessToken(token) !== link.tokenHash) {
    throw AppError.conflict(
      'conflict',
      'No pudimos leer este link. Regenéralo para tener uno nuevo.',
    );
  }
  // Who looked at which link, without the link itself.
  logger.info({ accessLinkId: id, userId: context.userId }, 'access link shown');
  return { token };
}

/**
 * A new address for the same link: same person and sites, new token. The old address stops
 * working at once, which is also the way to cut off a link that was forwarded to the wrong person.
 */
export async function regenerateAccessLink(
  id: string,
  context: { userId: string | null },
): Promise<CreatedAccessLink> {
  const token = generateAccessToken();
  const link = await prisma.$transaction(async (tx) => {
    const before = await tx.accessLink.findUnique({ where: { id } });
    if (!before) throw AppError.notFound('No encontramos ese link.');
    if (!before.active) throw AppError.conflict('conflict', 'Ese link está desactivado.');
    const updated = await tx.accessLink.update({
      where: { id },
      data: { tokenHash: hashAccessToken(token), tokenCiphertext: encryptAccessToken(token, id) },
      include: withSites,
    });
    await writeAuditLog(tx, {
      tableName: 'access_links',
      recordId: id,
      action: 'update',
      before: { token: 'anterior' },
      after: { token: 'nuevo' },
      reason: 'Link de captura regenerado: el anterior dejó de funcionar',
      userId: context.userId,
    });
    return updated;
  });
  return { link: toView(link), token };
}
