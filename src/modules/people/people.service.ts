import type { Prisma } from '@prisma/client';
import { prisma } from '../../db/prisma.js';
import { workerKey } from '../imports/domain/normalize.js';
import { siteByDay, type TransferRecord } from './domain/site-by-day.js';

/**
 * Finding people, and showing where they are.
 *
 * Search runs on `workers.name_key`, which sprint 1 already stores accent-free and upper case, so
 * "juan per" matches "Juan Pérez" with no work at query time. The trigram index does the rest.
 */

export interface WorkerSearchHit {
  id: string;
  fullName: string;
  alias: string | null;
  active: boolean;
  payLines: Array<{
    id: string;
    position: string;
    weeklyWageCents: number | null;
    siteName: string | null;
    supervisorName: string | null;
  }>;
}

/// Below this the matches are noise rather than near misses.
const SIMILARITY_FLOOR = 0.15;

interface MatchRow {
  id: string;
  similarity: number;
}

/**
 * The ids that match, ranked. Done in SQL because the ranking is the trigram distance, and done
 * separately from loading the rows so the shape of the answer stays Prisma's job.
 */
async function matchingWorkerIds(term: string, limit: number): Promise<MatchRow[]> {
  const needle = workerKey(term);
  if (needle === '') return [];

  // `LIKE` uses the GIN index for the containment test; similarity only orders what it returns.
  return prisma.$queryRaw<MatchRow[]>`
    SELECT id, GREATEST(similarity(name_key, ${needle}), CASE WHEN name_key LIKE ${'%' + needle + '%'} THEN 1 ELSE 0 END) AS similarity
    FROM workers
    WHERE name_key LIKE ${'%' + needle + '%'}
       OR similarity(name_key, ${needle}) > ${SIMILARITY_FLOOR}
    ORDER BY similarity DESC, name_key ASC
    LIMIT ${limit}
  `;
}

export async function searchWorkers(
  term: string,
  options: { limit?: number; includeInactive?: boolean } = {},
): Promise<WorkerSearchHit[]> {
  const limit = options.limit ?? 20;
  const matches = await matchingWorkerIds(term, limit);
  if (matches.length === 0) return [];

  const order = new Map(matches.map((match, index) => [match.id, index]));

  const workers = await prisma.worker.findMany({
    where: {
      id: { in: matches.map((match) => match.id) },
      ...(options.includeInactive ? {} : { active: true }),
    },
    include: {
      payLines: {
        where: options.includeInactive ? {} : { active: true },
        include: {
          homeSite: { include: { supervisor: true } },
          // The wage in force is the latest revision (BR-06), newest week first.
          weeklyWages: {
            orderBy: [{ effectiveWeek: { startsOn: 'desc' } }, { revision: 'desc' }],
            take: 1,
          },
        },
      },
    },
  });

  // The database returned the ranking; `findMany` does not preserve it.
  workers.sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));

  return workers.map((worker) => ({
    id: worker.id,
    fullName: worker.fullName,
    alias: worker.alias,
    active: worker.active,
    payLines: worker.payLines.map((payLine) => ({
      id: payLine.id,
      position: payLine.position,
      weeklyWageCents: payLine.weeklyWages[0]?.amountCents ?? null,
      siteName: payLine.homeSite?.name ?? null,
      supervisorName: payLine.homeSite?.supervisor?.name ?? null,
    })),
  }));
}

export interface WorkerListQuery {
  page: number;
  pageSize: number;
  q: string;
  status: 'active' | 'inactive' | 'all';
  siteId?: string;
  supervisorId?: string;
  missingWage: boolean;
  sort: 'name' | '-name';
}

/**
 * The whole roster, a page at a time, for the Trabajadores table. Paged and filtered here rather
 * than in the browser: six hundred people with their pay lines is more than a page should carry.
 *
 * The name filter is a plain substring on `name_key` (accent-free, upper case), so the order stays
 * alphabetical; ranking by likeness is what `searchWorkers` is for.
 */
export async function listWorkers(query: WorkerListQuery) {
  const needle = workerKey(query.q);
  const where: Prisma.WorkerWhereInput = {
    ...(query.status === 'all' ? {} : { active: query.status === 'active' }),
    ...(needle === '' ? {} : { nameKey: { contains: needle } }),
  };
  const lineFilters: Prisma.PayLineWhereInput[] = [];
  if (query.siteId) lineFilters.push({ active: true, homeSiteId: query.siteId });
  if (query.supervisorId)
    lineFilters.push({ active: true, homeSite: { supervisorId: query.supervisorId } });
  if (query.missingWage) lineFilters.push({ active: true, weeklyWages: { none: {} } });
  if (lineFilters.length > 0)
    where.AND = lineFilters.map((filter) => ({ payLines: { some: filter } }));

  const [total, workers] = await prisma.$transaction([
    prisma.worker.count({ where }),
    prisma.worker.findMany({
      where,
      orderBy: [{ fullName: query.sort === 'name' ? 'asc' : 'desc' }, { id: 'asc' }],
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
      include: {
        payLines: {
          where: query.status === 'active' ? { active: true } : {},
          orderBy: { createdAt: 'asc' },
          include: {
            homeSite: { include: { supervisor: true } },
            // The wage in force is the latest revision (BR-06), newest week first.
            weeklyWages: {
              orderBy: [{ effectiveWeek: { startsOn: 'desc' } }, { revision: 'desc' }],
              take: 1,
            },
          },
        },
      },
    }),
  ]);

  return {
    items: workers.map((worker) => ({
      id: worker.id,
      fullName: worker.fullName,
      alias: worker.alias,
      active: worker.active,
      contractReceived: worker.contractReceived,
      payLines: worker.payLines.map((payLine) => ({
        id: payLine.id,
        position: payLine.position,
        weeklyWageCents: payLine.weeklyWages[0]?.amountCents ?? null,
        siteName: payLine.homeSite?.name ?? null,
        supervisorName: payLine.homeSite?.supervisor?.name ?? null,
      })),
    })),
    total,
    page: query.page,
    pageSize: query.pageSize,
  };
}

/// Names close enough to be the same person typed twice (spec: duplicate alert on creating one).
export async function similarWorkers(fullName: string, threshold = 0.6) {
  const needle = workerKey(fullName);
  if (needle === '') return [];

  return prisma.$queryRaw<Array<{ id: string; fullName: string; similarity: number }>>`
    SELECT id, full_name AS "fullName", similarity(name_key, ${needle}) AS similarity
    FROM workers
    WHERE similarity(name_key, ${needle}) > ${threshold}
    ORDER BY similarity DESC
    LIMIT 5
  `;
}

export interface WorkerCard {
  id: string;
  fullName: string;
  alias: string | null;
  active: boolean;
  contractReceived: boolean;
  payLines: Array<{
    id: string;
    position: string;
    active: boolean;
    currentSite: { id: string; name: string } | null;
    supervisorName: string | null;
    wageHistory: Array<{
      id: string;
      amountCents: number;
      revision: number;
      weekStartsOn: string;
      authorizedBy: string;
      authorizedAt: string;
      reason: string | null;
      /// False once a later revision corrects it (BR-06).
      inForce: boolean;
    }>;
    transfers: Array<{
      id: string;
      fromSiteName: string | null;
      toSiteName: string;
      effectiveDate: string;
      reason: string | null;
    }>;
  }>;
}

const asDate = (value: Date): string => value.toISOString().slice(0, 10);

export async function getWorkerCard(workerId: string): Promise<WorkerCard | null> {
  const worker = await prisma.worker.findUnique({
    where: { id: workerId },
    include: {
      payLines: {
        include: {
          homeSite: { include: { supervisor: true } },
          weeklyWages: {
            include: { effectiveWeek: true },
            orderBy: [{ effectiveWeek: { startsOn: 'desc' } }, { revision: 'desc' }],
          },
          transfers: {
            include: { fromSite: true, toSite: true },
            orderBy: { effectiveDate: 'desc' },
          },
        },
      },
    },
  });

  if (!worker) return null;

  return {
    id: worker.id,
    fullName: worker.fullName,
    alias: worker.alias,
    active: worker.active,
    contractReceived: worker.contractReceived,
    payLines: worker.payLines.map((payLine) => {
      // Within one week only the highest revision is in force; older ones stay on the card so a
      // correction can be read back to who made it.
      const topRevision = new Map<string, number>();
      for (const wage of payLine.weeklyWages) {
        const week = wage.effectiveWeekId;
        topRevision.set(week, Math.max(topRevision.get(week) ?? 0, wage.revision));
      }

      return {
        id: payLine.id,
        position: payLine.position,
        active: payLine.active,
        currentSite: payLine.homeSite ? { id: payLine.homeSite.id, name: payLine.homeSite.name } : null,
        supervisorName: payLine.homeSite?.supervisor?.name ?? null,
        wageHistory: payLine.weeklyWages.map((wage) => ({
          id: wage.id,
          amountCents: wage.amountCents,
          revision: wage.revision,
          weekStartsOn: asDate(wage.effectiveWeek.startsOn),
          authorizedBy: wage.authorizedBy,
          authorizedAt: wage.authorizedAt.toISOString(),
          reason: wage.reason,
          inForce: topRevision.get(wage.effectiveWeekId) === wage.revision,
        })),
        transfers: payLine.transfers.map((transfer) => ({
          id: transfer.id,
          fromSiteName: transfer.fromSite?.name ?? null,
          toSiteName: transfer.toSite.name,
          effectiveDate: asDate(transfer.effectiveDate),
          reason: transfer.reason,
        })),
      };
    }),
  };
}

/// Where each pay line stood on each day of a week (BR-05), for the card's week view.
export async function getPayLineWeek(payLineId: string, weekStart: string) {
  const payLine = await prisma.payLine.findUnique({
    where: { id: payLineId },
    include: { transfers: { include: { toSite: true, fromSite: true } } },
  });
  if (!payLine) return null;

  const transfers: TransferRecord[] = payLine.transfers.map((transfer) => ({
    fromSiteId: transfer.fromSiteId,
    toSiteId: transfer.toSiteId,
    effectiveDate: asDate(transfer.effectiveDate),
  }));

  const siteNames = new Map<string, string>();
  for (const transfer of payLine.transfers) {
    siteNames.set(transfer.toSiteId, transfer.toSite.name);
    if (transfer.fromSite) siteNames.set(transfer.fromSite.id, transfer.fromSite.name);
  }
  if (payLine.homeSiteId) {
    const home = await prisma.site.findUnique({ where: { id: payLine.homeSiteId } });
    if (home) siteNames.set(home.id, home.name);
  }

  return siteByDay(weekStart, transfers, payLine.homeSiteId).map((day) => ({
    ...day,
    siteName: day.siteId ? (siteNames.get(day.siteId) ?? null) : null,
  }));
}
