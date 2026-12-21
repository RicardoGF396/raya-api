/**
 * BR-03: a day is marked 1, 0.5 or 0. BR-01: by default Monday to Friday are 1, Saturday is 0.5
 * and Sunday is 0.
 *
 * Values are compared and summed in half-days, as integers, so that 0.5 + 0.5 is exactly 1 rather
 * than whatever floating point makes of it.
 */

export const DAY_VALUES = [1, 0.5, 0] as const;
export type DayValue = (typeof DAY_VALUES)[number];

export function isDayValue(value: number): value is DayValue {
  return (DAY_VALUES as readonly number[]).includes(value);
}

export function toHalfDays(value: number): number {
  return Math.round(value * 2);
}

/// BR-01, with Monday as 0 and Sunday as 6.
export function defaultDayValue(dayIndex: number): DayValue {
  if (dayIndex === 5) return 0.5;
  if (dayIndex === 6) return 0;
  return 1;
}
