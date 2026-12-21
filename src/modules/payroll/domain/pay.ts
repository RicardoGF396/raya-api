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

/**
 * Splits `totalCents` in proportion to `weights` so that the parts add up to exactly the total:
 * each part is its exact share rounded down, and the cents left over go one each to the largest
 * remainders (ties to the earlier part). Used to charge a pay line's wage to the sites it worked
 * at without a site gaining or losing a cent against the envelope.
 */
export function allocateCents(totalCents: number, weights: number[]): number[] {
  const weightSum = weights.reduce((sum, weight) => sum + weight, 0);
  if (weightSum <= 0) return weights.map(() => 0);

  const exact = weights.map((weight) => (totalCents * weight) / weightSum);
  const parts = exact.map((share) => Math.floor(share));
  let leftover = totalCents - parts.reduce((sum, part) => sum + part, 0);
  const byRemainder = exact
    .map((share, index) => ({ index, remainder: share - Math.floor(share) }))
    .sort((a, b) => b.remainder - a.remainder || a.index - b.index);
  for (const { index } of byRemainder) {
    if (leftover <= 0) break;
    parts[index]! += 1;
    leftover -= 1;
  }
  return parts;
}
