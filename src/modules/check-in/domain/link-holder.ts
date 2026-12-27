/**
 * Who a capture link belongs to and which sites it opens, worked out from the catalogs on every
 * read (sprint 3B). A foreman is a worker: their link opens the site of each of their active pay
 * lines. A supervisor is a residente: theirs opens the sites assigned to them. Either way only
 * active sites that capture on the phone count, so turning capture off or moving a person takes
 * effect on the very next request.
 */

export interface HolderSite {
  id: string;
  name: string;
  active: boolean;
  signatureCapture: boolean;
}

export interface LinkHolderRow {
  role: 'foreman' | 'supervisor';
  worker: {
    id: string;
    fullName: string;
    payLines: Array<{ homeSite: HolderSite | null }>;
  } | null;
  supervisor: { id: string; name: string; sites: HolderSite[] } | null;
}

export interface LinkHolder {
  /// The worker's id for a foreman, the residente's for a supervisor.
  id: string;
  name: string;
  sites: Array<{ id: string; name: string }>;
}

export function captureSites(candidates: ReadonlyArray<HolderSite | null>) {
  const byId = new Map<string, { id: string; name: string }>();
  for (const site of candidates) {
    if (site?.active && site.signatureCapture) byId.set(site.id, { id: site.id, name: site.name });
  }
  return [...byId.values()].sort((a, b) => a.name.localeCompare(b.name, 'es'));
}

export function linkHolder(link: LinkHolderRow): LinkHolder {
  if (link.role === 'foreman') {
    // The database keeps the person in step with the role (access_links_holder_matches_role).
    const worker = link.worker!;
    return {
      id: worker.id,
      name: worker.fullName,
      sites: captureSites(worker.payLines.map((line) => line.homeSite)),
    };
  }
  const supervisor = link.supervisor!;
  return { id: supervisor.id, name: supervisor.name, sites: captureSites(supervisor.sites) };
}

const siteFields = { id: true, name: true, active: true, signatureCapture: true } as const;

/// The Prisma `include` every read of a link uses, so `linkHolder` always has what it needs.
export const holderInclude = {
  worker: {
    select: {
      id: true,
      fullName: true,
      payLines: { where: { active: true }, select: { homeSite: { select: siteFields } } },
    },
  },
  supervisor: { select: { id: true, name: true, sites: { select: siteFields } } },
} as const;
