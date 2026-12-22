import { randomUUID } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { prisma } from '../../db/prisma.js';
import { AppError } from '../../core/errors.js';
import { writeAuditLogs, type AuditEntry } from '../../core/audit.js';
import { logger } from '../../core/logger.js';
import { removeSignature, uploadSignature } from '../../core/storage.js';
import { mondayOf } from '../imports/domain/week.js';
import { siteOnDate } from '../people/domain/site-by-day.js';
import { openWeek } from '../attendance/attendance.service.js';
import { shareWeekLock } from '../attendance/week-lock.js';
import { isLate } from '../attendance/domain/cutoff.js';
import { findDayLimitViolations } from '../attendance/domain/day-limit.js';
import type { AccessLinkContext } from './access-link.middleware.js';
import {
  dayValueFromPunches,
  punchDate,
  punchStatus,
  type PunchStatus,
} from './domain/punch-day.js';
import { decodeSignature, type SignatureProblem } from './domain/signature.js';

/**
 * On-site capture (sprint 3B): the day's list for a site, and the signatures in and out. Every
 * time is the server's; every date is today in central Mexico.
 */

const isoDay = (date: Date) => date.toISOString().slice(0, 10);
const asDate = (isoDate: string) => new Date(`${isoDate}T00:00:00.000Z`);

export interface CheckInPerson {
  payLineId: string;
  workerName: string;
  alias: string | null;
  position: string;
  status: PunchStatus;
  inAt: string | null;
  outAt: string | null;
  /// Not placed at this site today (BR-05): added from the search, for Normis to review.
  addedOnSite: boolean;
}

export interface CheckInToday {
  holderName: string;
  role: 'foreman' | 'supervisor';
  date: string;
  sites: Array<{ id: string; name: string }>;
  /// The site shown, or null when the link opens none.
  site: { id: string; name: string } | null;
  people: CheckInPerson[];
}

function allowedSite(link: AccessLinkContext, siteId: string) {
  const site = link.sites.find((candidate) => candidate.id === siteId);
  if (!site) throw AppError.forbidden('Este link no da acceso a esa obra.');
  return site;
}

async function onSiteList(
  payLine: {
    id: string;
    homeSiteId: string | null;
    transfers: Array<{ fromSiteId: string | null; toSiteId: string; effectiveDate: Date }>;
  },
  siteId: string,
  date: string,
): Promise<boolean> {
  const transfers = payLine.transfers.map((transfer) => ({
    fromSiteId: transfer.fromSiteId,
    toSiteId: transfer.toSiteId,
    effectiveDate: isoDay(transfer.effectiveDate),
  }));
  if (siteOnDate(date, transfers, payLine.homeSiteId) === siteId) return true;
  const signedHere = await prisma.punch.count({
    where: { payLineId: payLine.id, siteId, date: asDate(date) },
  });
  return signedHere > 0;
}

/// Everyone on a site's list for a date: placed there by the transfer history, or with a
/// signature there already. No wages, no other sites (spec: the link shows neither).
async function peopleAt(siteId: string, date: string): Promise<CheckInPerson[]> {
  const [payLines, punches] = await Promise.all([
    prisma.payLine.findMany({
      where: {
        active: true,
        worker: { active: true },
        OR: [
          { homeSiteId: siteId },
          { transfers: { some: { OR: [{ toSiteId: siteId }, { fromSiteId: siteId }] } } },
        ],
      },
      include: {
        worker: { select: { fullName: true, alias: true } },
        transfers: { select: { fromSiteId: true, toSiteId: true, effectiveDate: true } },
      },
    }),
    prisma.punch.findMany({
      where: { siteId, date: asDate(date) },
      include: { payLine: { include: { worker: { select: { fullName: true, alias: true } } } } },
    }),
  ]);

  const people = new Map<string, CheckInPerson>();
  for (const payLine of payLines) {
    const transfers = payLine.transfers.map((transfer) => ({
      fromSiteId: transfer.fromSiteId,
      toSiteId: transfer.toSiteId,
      effectiveDate: isoDay(transfer.effectiveDate),
    }));
    if (siteOnDate(date, transfers, payLine.homeSiteId) !== siteId) continue;
    people.set(payLine.id, {
      payLineId: payLine.id,
      workerName: payLine.worker.fullName,
      alias: payLine.worker.alias,
      position: payLine.position,
      status: 'none',
      inAt: null,
      outAt: null,
      addedOnSite: false,
    });
  }

  for (const punch of punches) {
    const person = people.get(punch.payLineId) ?? {
      payLineId: punch.payLineId,
      workerName: punch.payLine.worker.fullName,
      alias: punch.payLine.worker.alias,
      position: punch.payLine.position,
      status: 'none' as PunchStatus,
      inAt: null,
      outAt: null,
      addedOnSite: true,
    };
    if (punch.type === 'in') person.inAt = punch.serverTime.toISOString();
    else person.outAt = punch.serverTime.toISOString();
    person.status = punchStatus({
      in: person.inAt ? new Date(person.inAt) : null,
      out: person.outAt ? new Date(person.outAt) : null,
    });
    people.set(punch.payLineId, person);
  }

  return [...people.values()].sort(
    (a, b) =>
      a.workerName.localeCompare(b.workerName, 'es') || a.position.localeCompare(b.position, 'es'),
  );
}

export async function getCheckInToday(
  link: AccessLinkContext,
  siteId: string | undefined,
  now: Date = new Date(),
): Promise<CheckInToday> {
  const date = punchDate(now);
  const site = siteId ? allowedSite(link, siteId) : (link.sites[0] ?? null);
  return {
    holderName: link.holderName,
    role: link.role,
    date,
    sites: link.sites,
    site,
    people: site ? await peopleAt(site.id, date) : [],
  };
}

// ------------------------------------------------------------------ signatures

const signatureMessages: Record<SignatureProblem, string> = {
  empty: 'Falta la firma.',
  not_base64: 'La firma llegó dañada. Vuelve a firmar.',
  too_large: 'La firma pesa demasiado. Bórrala y vuelve a firmar.',
  not_png: 'La firma llegó en un formato que no es imagen PNG.',
};

export interface PunchInput {
  siteId: string;
  payLineId: string;
  signature: string;
}

export interface PunchContext {
  device: string | null;
  now?: Date;
}

export interface PunchResult {
  person: CheckInPerson;
  /// BR-17, on the way out: the value the day takes.
  dayValue: number | null;
  /// False when the day could not go into the attendance: it would pass 1 (BR-03) and is left
  /// for Normis to resolve.
  recorded: boolean;
}

async function preparePunch(link: AccessLinkContext, input: PunchInput, now: Date) {
  const site = allowedSite(link, input.siteId);
  const signature = decodeSignature(input.signature);
  if (!signature.ok)
    throw AppError.unprocessable('validation_error', signatureMessages[signature.problem]);

  const payLine = await prisma.payLine.findUnique({
    where: { id: input.payLineId },
    include: {
      worker: { select: { fullName: true, active: true } },
      transfers: { select: { fromSiteId: true, toSiteId: true, effectiveDate: true } },
    },
  });
  if (!payLine || !payLine.active || !payLine.worker.active) {
    throw AppError.notFound('No encontramos a esa persona.');
  }

  const date = punchDate(now);
  // The phone only records the list the administrator set up: who works at this site today,
  // by their home site and transfers. Someone who already signed in here today may sign out.
  if (!(await onSiteList(payLine, site.id, date))) {
    throw AppError.forbidden(
      `${payLine.worker.fullName} no está en la lista de esta obra hoy. Pídele al administrador que la agregue.`,
    );
  }
  // BR-09: a closed week takes no signatures either.
  const week = await prisma.week.findUnique({ where: { startsOn: asDate(mondayOf(date)) } });
  if (week?.status === 'closed') throw AppError.unprocessable('week_closed');

  return { site, png: signature.png, payLine, date };
}

/// The signature goes to storage first, then the row; if the row fails, the file is removed.
async function withUploadedSignature<T>(
  path: string,
  png: Buffer,
  save: () => Promise<T>,
  onDuplicate: () => AppError,
): Promise<T> {
  await uploadSignature(path, png);
  try {
    return await save();
  } catch (error) {
    await removeSignature(path).catch((cleanup: unknown) =>
      logger.warn({ err: cleanup, path }, 'could not remove orphan signature'),
    );
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')
      throw onDuplicate();
    throw error;
  }
}

const signaturePath = (siteId: string, date: string, payLineId: string, type: 'in' | 'out') =>
  `${siteId}/${date}/${payLineId}-${type}-${randomUUID()}.png`;

export async function punchIn(
  link: AccessLinkContext,
  input: PunchInput,
  context: PunchContext,
): Promise<PunchResult> {
  const now = context.now ?? new Date();
  const { site, png, payLine, date } = await preparePunch(link, input, now);

  const already = await prisma.punch.findUnique({
    where: {
      payLineId_date_siteId_type: {
        payLineId: payLine.id,
        date: asDate(date),
        siteId: site.id,
        type: 'in',
      },
    },
  });
  const duplicate = () =>
    AppError.conflict('conflict', `${payLine.worker.fullName} ya firmó su entrada hoy.`);
  if (already) throw duplicate();

  const path = signaturePath(site.id, date, payLine.id, 'in');
  await withUploadedSignature(
    path,
    png,
    () =>
      prisma.$transaction(async (tx) => {
        const punch = await tx.punch.create({
          data: {
            payLineId: payLine.id,
            siteId: site.id,
            date: asDate(date),
            type: 'in',
            serverTime: now,
            signaturePath: path,
            accessLinkId: link.id,
            device: context.device,
          },
        });
        await writeAuditLogs(tx, [
          {
            tableName: 'punches',
            recordId: punch.id,
            action: 'create',
            after: {
              payLineId: payLine.id,
              siteId: site.id,
              date,
              type: 'in',
              serverTime: now.toISOString(),
              accessLinkId: link.id,
            },
            reason: `Firma de entrada desde el link de ${link.holderName}`,
          },
        ]);
      }),
    duplicate,
  );

  const person = (await peopleAt(site.id, date)).find(
    (candidate) => candidate.payLineId === payLine.id,
  )!;
  return { person, dayValue: null, recorded: true };
}

export async function punchOut(
  link: AccessLinkContext,
  input: PunchInput,
  context: PunchContext,
): Promise<PunchResult> {
  const now = context.now ?? new Date();
  const { site, png, payLine, date } = await preparePunch(link, input, now);

  const punches = await prisma.punch.findMany({
    where: { payLineId: payLine.id, date: asDate(date), siteId: site.id },
  });
  const punchedIn = punches.find((punch) => punch.type === 'in');
  if (!punchedIn)
    throw AppError.conflict('conflict', `${payLine.worker.fullName} no ha firmado su entrada hoy.`);
  const duplicate = () =>
    AppError.conflict('conflict', `${payLine.worker.fullName} ya firmó su salida hoy.`);
  if (punches.some((punch) => punch.type === 'out')) throw duplicate();

  const dayValue = dayValueFromPunches(punchedIn.serverTime, now);
  // The day goes into the week's attendance, so the week has to exist: open it as Normis would.
  const { week } = await openWeek(date, {
    userId: null,
    reason: `Semana abierta por una firma desde el link de ${link.holderName}`,
  });
  if (week.status === 'closed') throw AppError.unprocessable('week_closed');

  const path = signaturePath(site.id, date, payLine.id, 'out');
  const recorded = await withUploadedSignature(
    path,
    png,
    () =>
      prisma.$transaction(async (tx) => {
        // BR-09: the week may have closed since it was opened above.
        await shareWeekLock(tx, week.id);
        const current = await tx.week.findUnique({
          where: { id: week.id },
          select: { status: true },
        });
        if (current?.status === 'closed') throw AppError.unprocessable('week_closed');

        // BR-03 under concurrency, as in the matrix: lock the pay line, then read its day.
        await tx.$queryRaw`SELECT "id" FROM "pay_lines" WHERE "id" = ${payLine.id}::uuid FOR UPDATE`;

        const punch = await tx.punch.create({
          data: {
            payLineId: payLine.id,
            siteId: site.id,
            date: asDate(date),
            type: 'out',
            serverTime: now,
            signaturePath: path,
            accessLinkId: link.id,
            device: context.device,
          },
        });
        const audits: AuditEntry[] = [
          {
            tableName: 'punches',
            recordId: punch.id,
            action: 'create',
            after: {
              payLineId: payLine.id,
              siteId: site.id,
              date,
              type: 'out',
              serverTime: now.toISOString(),
              accessLinkId: link.id,
            },
            reason: `Firma de salida desde el link de ${link.holderName}`,
          },
        ];

        const existing = await tx.attendance.findMany({
          where: { payLineId: payLine.id, date: asDate(date) },
        });
        const violations = findDayLimitViolations(
          existing.map((day) => ({
            payLineId: day.payLineId,
            date: isoDay(day.date),
            siteId: day.siteId,
            value: Number(day.value),
          })),
          [{ payLineId: payLine.id, date, siteId: site.id, value: dayValue }],
        );
        // The signatures are evidence and stay; the day is left for Normis (sprint 3B decision).
        if (violations.length > 0) {
          await writeAuditLogs(tx, audits);
          return false;
        }

        const before = existing.find((day) => day.siteId === site.id);
        const late = isLate(new Date(week.cutoffAt), now);
        const row = await tx.attendance.upsert({
          where: {
            payLineId_date_siteId: { payLineId: payLine.id, date: asDate(date), siteId: site.id },
          },
          update: {
            value: dayValue,
            source: 'signature',
            isLate: (before?.isLate ?? false) || late,
          },
          create: {
            weekId: week.id,
            payLineId: payLine.id,
            date: asDate(date),
            siteId: site.id,
            value: dayValue,
            source: 'signature',
            isLate: late,
          },
        });
        audits.push({
          tableName: 'attendance',
          recordId: row.id,
          action: before ? 'update' : 'create',
          before: before ? { value: Number(before.value), source: before.source } : null,
          after: { date, siteId: site.id, value: dayValue, source: 'signature', late },
          reason: `Día calculado con las firmas de entrada y salida (BR-17)`,
        });
        await writeAuditLogs(tx, audits);
        return true;
      }),
    duplicate,
  );

  const person = (await peopleAt(site.id, date)).find(
    (candidate) => candidate.payLineId === payLine.id,
  )!;
  return { person, dayValue, recorded };
}
