import { prisma } from '../../db/prisma.js';
import { AppError } from '../../core/errors.js';
import { writeAuditLog } from '../../core/audit.js';
import { generateAccessToken, hashAccessToken } from '../../core/access-token.js';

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
}

type LinkRow = {
  id: string;
  holderName: string;
  role: 'foreman' | 'supervisor';
  active: boolean;
  lastUsedAt: Date | null;
  createdAt: Date;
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
  /// Shown once. Only its hash is stored, so it cannot be shown again.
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
  if (sites.length !== siteIds.length) throw AppError.notFound('No encontramos alguna de las obras.');
  const inactive = sites.find((site) => !site.active);
  if (inactive) throw AppError.badRequest(`La obra ${inactive.name} está dada de baja.`);
  const paper = sites.find((site) => !site.signatureCapture);
  if (paper) {
    throw AppError.badRequest(
      `La obra ${paper.name} sigue en papel. Activa la captura en celular en la obra antes de crear su link.`,
    );
  }

  const token = generateAccessToken();
  const link = await prisma.$transaction(async (tx) => {
    const created = await tx.accessLink.create({
      data: {
        holderName: input.holderName.trim(),
        role: input.role,
        tokenHash: hashAccessToken(token),
        sites: { create: siteIds.map((siteId) => ({ siteId })) },
      },
      include: withSites,
    });
    // The hash is not audited either: the history should not be a second place to look for it.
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

export async function deactivateAccessLink(id: string, context: { userId: string | null }): Promise<AccessLinkView> {
  return prisma.$transaction(async (tx) => {
    const before = await tx.accessLink.findUnique({ where: { id } });
    if (!before) throw AppError.notFound('No encontramos ese link.');
    const link = await tx.accessLink.update({ where: { id }, data: { active: false }, include: withSites });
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
