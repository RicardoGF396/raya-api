import { payForDaysCents } from './pay.js';

/**
 * BR-08: at closing, Saturday is taken as worked. When Monday confirms the person did not come,
 * the next week carries the Saturday back as a discount: the same days, negative, at the wage of
 * the week the Saturday belongs to.
 */
export function saturdayAbsenceAdjustment(
  weeklyWageCents: number,
  saturdayDays: number,
): { days: number; amountCents: number } {
  return { days: -saturdayDays, amountCents: -payForDaysCents(weeklyWageCents, saturdayDays) };
}
