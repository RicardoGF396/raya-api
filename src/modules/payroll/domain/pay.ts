/**
 * What a run of days is worth (BR-02): the daily wage is the weekly wage divided by 5.5, and the
 * pay for the days is that daily wage times the days worked.
 *
 * The division is done once, at the end, rather than first rounding a daily wage and then
 * multiplying it. Rounding first would compound: a $1,000 weekly wage is $181.8181… a day, and
 * 5.5 rounded days come to $1,000.01. Days only ever come in halves, so `days × 2 / 11` is exact
 * up to the single rounding of the result.
 */

/// BR-02.
export const PAID_DAYS_PER_WEEK = 5.5;

/// The daily wage, rounded to the cent — for showing, never for multiplying.
export function dailyWageCents(weeklyWageCents: number): number {
  return Math.round((weeklyWageCents * 2) / 11);
}

/// What `days` (a multiple of 0.5) are worth at `weeklyWageCents`, rounded once to the cent.
export function payForDaysCents(weeklyWageCents: number, days: number): number {
  const halfDays = Math.round(days * 2);
  return Math.round((weeklyWageCents * halfDays) / 11);
}
