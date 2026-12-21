import { toHalfDays } from './day-values.js';

/**
 * BR-03: nobody adds up to more than one day on the same date and pay line, however many sites
 * the day is split between. Half a day at one site and half at another is fine; a whole day at
 * each is two days' pay for one day.
 *
 * The check is over the day as it will stand after the change: what is already recorded at every
 * site, with this batch laid on top. Checking only the batch would let two separate saves, one per
 * site, each look innocent.
 */

export interface DayEntry {
  payLineId: string;
  /// YYYY-MM-DD.
  date: string;
  siteId: string;
  value: number;
}

export interface DayLimitViolation {
  payLineId: string;
  date: string;
  /// What the day would add up to.
  total: number;
}

const MAX_HALF_DAYS = 2;

export function findDayLimitViolations(existing: DayEntry[], changes: DayEntry[]): DayLimitViolation[] {
  const cell = (entry: DayEntry) => `${entry.payLineId}|${entry.date}|${entry.siteId}`;

  // Each cell as it will stand: recorded first, then the batch on top (the last change wins).
  const after = new Map<string, DayEntry>();
  for (const entry of existing) after.set(cell(entry), entry);
  for (const entry of changes) after.set(cell(entry), entry);

  const touched = new Set(changes.map((entry) => `${entry.payLineId}|${entry.date}`));
  const halfDays = new Map<string, number>();
  for (const entry of after.values()) {
    const day = `${entry.payLineId}|${entry.date}`;
    if (!touched.has(day)) continue; // Only judge the days this batch changes.
    halfDays.set(day, (halfDays.get(day) ?? 0) + toHalfDays(entry.value));
  }

  const violations: DayLimitViolation[] = [];
  for (const [day, total] of halfDays) {
    if (total <= MAX_HALF_DAYS) continue;
    const [payLineId, date] = day.split('|') as [string, string];
    violations.push({ payLineId, date, total: total / 2 });
  }
  return violations.sort((a, b) => a.date.localeCompare(b.date) || a.payLineId.localeCompare(b.payLineId));
}
