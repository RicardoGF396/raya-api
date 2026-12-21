/**
 * Which site a pay line belonged to on each day of a week (BR-05).
 *
 * A move does not rewrite the past: the days before it stay charged to the old site, and the days
 * from the effective date onward go to the new one. The spec's acceptance case is exactly this —
 * moved on Tuesday, the card shows Monday at the first site and Tuesday to Saturday at the second.
 *
 * The answer is derived from the transfer history rather than read off the pay line, because
 * `homeSiteId` only ever holds where the person is *now*. The earliest transfer's `fromSiteId`
 * records where they stood before any move, which is what makes the earlier days answerable.
 */

export interface TransferRecord {
  fromSiteId: string | null;
  toSiteId: string;
  /// The day the move takes effect, as YYYY-MM-DD.
  effectiveDate: string;
}

export interface DayAssignment {
  /// YYYY-MM-DD.
  date: string;
  /// Monday 0 … Sunday 6 (BR-01).
  dayIndex: number;
  siteId: string | null;
}

/// The seven dates of the week that starts on `weekStart` (a Monday, BR-01).
export function weekDates(weekStart: string): string[] {
  const dates: string[] = [];
  for (let offset = 0; offset < 7; offset += 1) {
    const date = new Date(`${weekStart}T00:00:00.000Z`);
    date.setUTCDate(date.getUTCDate() + offset);
    dates.push(date.toISOString().slice(0, 10));
  }
  return dates;
}

export function siteOnDate(
  date: string,
  transfers: TransferRecord[],
  currentSiteId: string | null,
): string | null {
  if (transfers.length === 0) return currentSiteId;

  const ordered = [...transfers].sort((a, b) => a.effectiveDate.localeCompare(b.effectiveDate));
  const applied = ordered.filter((transfer) => transfer.effectiveDate <= date);

  // Already moved by this day: the latest move wins.
  if (applied.length > 0) return applied[applied.length - 1]!.toSiteId;

  // Before every move we know of: the first one says where they came from.
  return ordered[0]!.fromSiteId ?? currentSiteId;
}

export function siteByDay(
  weekStart: string,
  transfers: TransferRecord[],
  currentSiteId: string | null,
): DayAssignment[] {
  return weekDates(weekStart).map((date, dayIndex) => ({
    date,
    dayIndex,
    siteId: siteOnDate(date, transfers, currentSiteId),
  }));
}
