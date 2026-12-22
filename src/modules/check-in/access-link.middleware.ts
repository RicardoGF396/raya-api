import type { NextFunction, Request, Response } from 'express';
import { prisma } from '../../db/prisma.js';
import { AppError } from '../../core/errors.js';
import { hashAccessToken, looksLikeAccessToken } from '../../core/access-token.js';
import { rateWindowStart, REQUESTS_PER_MINUTE, secondsToNextWindow } from './domain/rate-limit.js';

/**
 * The capture routes have no session: the link's token is the credential (sprint 3B). It travels
 * in the `x-access-token` header, never in the API's URL, so it does not end up in request logs.
 */

export interface AccessLinkContext {
  id: string;
  holderName: string;
  role: 'foreman' | 'supervisor';
  /// The active sites with phone capture this link may record at.
  sites: Array<{ id: string; name: string }>;
}

declare module 'express-serve-static-core' {
  interface Request {
    accessLink?: AccessLinkContext;
  }
}

/// `last_used_at` is for Normis to see whether a link is in use: once a minute is plenty.
const LAST_USED_RESOLUTION_MS = 60_000;

/// Counts one request against the link's current minute and returns the count so far. One
/// statement, so two instances counting at once cannot both read the same number.
async function countRequest(accessLinkId: string, now: Date): Promise<number> {
  const windowStart = rateWindowStart(now);
  const [row] = await prisma.$queryRaw<Array<{ requests: number }>>`
    INSERT INTO "access_link_rate_windows" ("access_link_id", "window_start", "requests")
    VALUES (${accessLinkId}::uuid, ${windowStart}, 1)
    ON CONFLICT ("access_link_id", "window_start")
    DO UPDATE SET "requests" = "access_link_rate_windows"."requests" + 1
    RETURNING "requests"`;
  const requests = Number(row?.requests ?? 1);
  // The first request of a minute sweeps the link's old windows, so the table stays small.
  if (requests === 1) {
    await prisma.accessLinkRateWindow.deleteMany({
      where: { accessLinkId, windowStart: { lt: new Date(windowStart.getTime() - 60 * 60_000) } },
    });
  }
  return requests;
}

export async function requireAccessLink(req: Request, res: Response, next: NextFunction) {
  try {
    const token = req.header('x-access-token');
    if (!token || !looksLikeAccessToken(token)) throw new AppError('invalid_token', 401);

    const link = await prisma.accessLink.findUnique({
      where: { tokenHash: hashAccessToken(token) },
      include: {
        sites: {
          include: {
            site: { select: { id: true, name: true, active: true, signatureCapture: true } },
          },
        },
      },
    });
    if (!link) throw new AppError('invalid_token', 401);
    // Deactivating takes effect on the very next request: nothing about a link is cached.
    if (!link.active) throw new AppError('link_inactive', 403);

    const now = new Date();
    if ((await countRequest(link.id, now)) > REQUESTS_PER_MINUTE) {
      res.setHeader('Retry-After', String(secondsToNextWindow(now)));
      throw new AppError('rate_limited', 429);
    }

    if (!link.lastUsedAt || now.getTime() - link.lastUsedAt.getTime() > LAST_USED_RESOLUTION_MS) {
      await prisma.accessLink.update({ where: { id: link.id }, data: { lastUsedAt: now } });
    }

    req.accessLink = {
      id: link.id,
      holderName: link.holderName,
      role: link.role,
      sites: link.sites
        .map((entry) => entry.site)
        .filter((site) => site.active && site.signatureCapture)
        .map((site) => ({ id: site.id, name: site.name }))
        .sort((a, b) => a.name.localeCompare(b.name, 'es')),
    };
    next();
  } catch (error) {
    next(error);
  }
}
