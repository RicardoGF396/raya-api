/**
 * The weekly wage in force for a week (BR-06): among the wages authorized from a week on or before
 * it, the one from the latest week, and within that week the highest revision. A correction is a
 * new revision, so it wins without erasing what it replaced.
 */

export interface AuthorizedWage {
  amountCents: number;
  /// Monday of the week the wage applies from.
  effectiveWeekStart: string;
  revision: number;
}

export function wageInForce(wages: AuthorizedWage[], weekStart: string): number | null {
  let best: AuthorizedWage | null = null;
  for (const wage of wages) {
    if (wage.effectiveWeekStart > weekStart) continue;
    if (
      best === null ||
      wage.effectiveWeekStart > best.effectiveWeekStart ||
      (wage.effectiveWeekStart === best.effectiveWeekStart && wage.revision > best.revision)
    ) {
      best = wage;
    }
  }
  return best?.amountCents ?? null;
}
