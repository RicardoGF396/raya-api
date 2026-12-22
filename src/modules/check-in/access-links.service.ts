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

/**
 * Capture links, as Normis manages them (sprint 3B). A foreman's link opens one site; a
 * supervisor's, every site of theirs it lists. Only sites that capture on the phone qualify.
 */

export interface AccessLinkView {
  id: string;
  holderName: string;
  role: 'foreman' | 'supervisor';
  active: boolean;
  lastUsedAt: string | null;
  createdAt: string;
  sites: Array<{ id: string; name: string }>;
  /// Whether the link can be shown again. Links made before they were stored encrypted cannot;
  /// regenerating one gives it a new address that can.
  viewable: boolean;
}

type LinkRow = {
  id: string;
  holderName: string;
  role: 'foreman' | 'supervisor';
  active: boolean;
  lastUsedAt: Date | null;
  createdAt: Date;
  tokenCiphertext: string | null;
  sites: Array<{ site: { id: string; name: string } }>;
};

function toView(link: LinkRow): AccessLinkView {
  return {
    id: link.id,
    holderName: link.holderName,
    role: link.role,
    active: link.active,
    lastUsedAt: link.lastUsedAt?.toISOString() ?? null,
    createdAt: link.createdAt.toISOString(),
    sites: link.sites.map((entry) => entry.site).sort((a, b) => a.name.localeCompare(b.name, 'es')),
    viewable: link.active && link.tokenCiphertext !== null,
  };
}

const withSites = { sites: { include: { site: { select: { id: true, name: true } } } } } as const;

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

export async function createAccessLink(
  input: { holderName: string; role: 'foreman' | 'supervisor'; siteIds: string[] },
  context: { userId: string | null },
): Promise<CreatedAccessLink> {
  const siteIds = [...new Set(input.siteIds)];
  if (siteIds.length === 0) throw AppError.badRequest('Elige al menos una obra.');
  if (input.role === 'foreman' && siteIds.length !== 1) {
    throw AppError.badRequest('El link de un encargado da acceso a una sola obra.');
  }

  const sites = await prisma.site.findMany({ where: { id: { in: siteIds } } });
  if (sites.length !== siteIds.length)
    throw AppError.notFound('No encontramos alguna de las obras.');
  const inactive = sites.find((site) => !site.active);
  if (inactive) throw AppError.badRequest(`La obra ${inactive.name} está dada de baja.`);
  const paper = sites.find((site) => !site.signatureCapture);
  if (paper) {
    throw AppError.badRequest(
      `La obra ${paper.name} sigue en papel. Activa la captura en celular en la obra antes de crear su link.`,
    );
  }

  const token = generateAccessToken();
  // The id is chosen here: the encrypted token is bound to it.
  const id = randomUUID();
  const link = await prisma.$transaction(async (tx) => {
    const created = await tx.accessLink.create({
      data: {
        id,
        tokenCiphertext: encryptAccessToken(token, id),
        holderName: input.holderName.trim(),
        role: input.role,
        tokenHash: hashAccessToken(token),
        sites: { create: siteIds.map((siteId) => ({ siteId })) },
      },
      include: withSites,
    });
    // Neither the hash nor the ciphertext is audited: the history is not a second place to look.
    await writeAuditLog(tx, {
      tableName: 'access_links',
      recordId: created.id,
      action: 'create',
      after: { holderName: created.holderName, role: created.role, siteIds },
      reason: 'Link de captura creado',
      userId: context.userId,
    });
    return created;
  });

  return { link: toView(link), token };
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
