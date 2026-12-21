import { businessClock } from '../../attendance/domain/cutoff.js';
import type { DayValue } from '../../attendance/domain/day-values.js';

/**
 * What a day of signatures means (sprint 3B): the value a finished day takes, the state a person
 * is in, and the alerts Normis should see. Pure functions of the punch times, which are always the
 * server's clock.
 */

/// BR-17 (supuesto): a working day shorter than this many hours is proposed as half a day.
export const HALF_DAY_BELOW_HOURS = 5;

/// Sprint 3B (supuesto): a link used outside this window, in central Mexico time, raises an alert.
export const CAPTURE_HOURS = { from: 6, until: 21 } as const;

/// BR-17: a day counts with a signature in and a signature out. Under five hours it is half a day.
export function dayValueFromPunches(inAt: Date, outAt: Date): DayValue {
  const hours = (outAt.getTime() - inAt.getTime()) / 3_600_000;
  return hours >= HALF_DAY_BELOW_HOURS ? 1 : 0.5;
}

export type PunchStatus = 'none' | 'in' | 'out';

/// Where a person stands today: not yet signed in, inside (BR-18: pending until they sign out), or out.
export function punchStatus(punches: { in?: Date | null; out?: Date | null }): PunchStatus {
  if (punches.out) return 'out';
  if (punches.in) return 'in';
  return 'none';
}

/// The alert for a link used at night: the window runs from 6:00 up to, not including, 21:00.
export function isOutsideCaptureHours(instant: Date): boolean {
  const { hour } = businessClock(instant);
  return hour < CAPTURE_HOURS.from || hour >= CAPTURE_HOURS.until;
}

/// The date a punch belongs to: today in central Mexico, never the phone's idea of today.
export function punchDate(instant: Date): string {
  return businessClock(instant).date;
}
