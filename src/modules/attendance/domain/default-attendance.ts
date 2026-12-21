import { siteByDay, type TransferRecord } from '../../people/domain/site-by-day.js';
import { defaultDayValue, type DayValue } from './day-values.js';

/**
 * The days a week starts with on paper sites (BR-20): Monday to Friday 1, Saturday 0.5, Sunday 0
 * (BR-01), each charged to the site the pay line stood at that day (BR-05).
 *
 * Normis then only marks the exceptions. Sites that capture on a phone get nothing here: their days
 * come from the signatures (sprint 3B), and a default would claim a day nobody signed for.
 */

export interface PayLineForDefaults {
  payLineId: string;
  /// Where the pay line is now; the transfers say where it was before.
  currentSiteId: string | null;
  transfers: TransferRecord[];
}

export interface DefaultDay {
  payLineId: string;
  /// YYYY-MM-DD.
  date: string;
  siteId: string;
  value: DayValue;
}

export function buildDefaultAttendance(
  weekStart: string,
  payLines: PayLineForDefaults[],
  paperSiteIds: ReadonlySet<string>,
): DefaultDay[] {
  const days: DefaultDay[] = [];
  for (const payLine of payLines) {
    for (const day of siteByDay(weekStart, payLine.transfers, payLine.currentSiteId)) {
      // No site that day, or a site that captures by phone: nothing to assume.
      if (!day.siteId || !paperSiteIds.has(day.siteId)) continue;
      days.push({
        payLineId: payLine.payLineId,
        date: day.date,
        siteId: day.siteId,
        value: defaultDayValue(day.dayIndex),
      });
    }
  }
  return days;
}
