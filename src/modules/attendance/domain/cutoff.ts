/**
 * When a week stops taking captures on time (BR-07): Friday at noon, in central Mexico.
 *
 * "Noon" is the client's noon. Taking it as noon UTC — which the first version did — puts the
 * cutoff at 6:00 in the morning in Mexico, so everything captured on Friday morning would come out
 * marked as late.
 *
 * The offset is asked of the zone database rather than written down. Central Mexico has had no
 * daylight saving time since October 2022, so today it is always UTC−6, but the rule is "noon
 * there", not "eighteen hundred here", and the zone database is what keeps track of the difference.
 */

export const BUSINESS_TIME_ZONE = 'America/Mexico_City';

const CUTOFF_DAY_OFFSET = 4; // Monday + 4 = Friday (BR-01)
const CUTOFF_HOUR = 12;

/// The zone's offset from UTC at a given instant, in minutes (UTC−6 is −360).
function offsetMinutes(instant: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(instant);
  const field = (type: string) => Number(parts.find((part) => part.type === type)?.value);
  const wallClockAsUtc = Date.UTC(
    field('year'),
    field('month') - 1,
    field('day'),
    field('hour'),
    field('minute'),
    field('second'),
  );
  return Math.round((wallClockAsUtc - instant.getTime()) / 60_000);
}

/// The instant at which the wall clock in `timeZone` reads `isoDate` at `hour`:00.
export function zonedTime(isoDate: string, hour: number, timeZone = BUSINESS_TIME_ZONE): Date {
  const asIfUtc = new Date(`${isoDate}T${String(hour).padStart(2, '0')}:00:00.000Z`);
  // Two passes: the offset at the guess, then at the corrected instant, so a day on which the
  // offset changes still lands on the right side of the change.
  const first = new Date(asIfUtc.getTime() - offsetMinutes(asIfUtc, timeZone) * 60_000);
  return new Date(asIfUtc.getTime() - offsetMinutes(first, timeZone) * 60_000);
}

/// BR-07: the cutoff of the week that starts on `weekStart` (a Monday, as YYYY-MM-DD).
export function cutoffFor(weekStart: string): Date {
  const friday = new Date(`${weekStart}T00:00:00.000Z`);
  friday.setUTCDate(friday.getUTCDate() + CUTOFF_DAY_OFFSET);
  return zonedTime(friday.toISOString().slice(0, 10), CUTOFF_HOUR);
}

/// BR-07: whether something arriving at `now` comes in after the week's cutoff.
export function isLate(cutoffAt: Date, now: Date = new Date()): boolean {
  return now.getTime() > cutoffAt.getTime();
}

/// The calendar date and hour the wall clock in central Mexico reads at an instant. A punch at
/// 19:30 on a Monday in Mexico is already Tuesday in UTC; the day it belongs to is Monday.
export function businessClock(instant: Date, timeZone = BUSINESS_TIME_ZONE): { date: string; hour: number } {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
  }).formatToParts(instant);
  const field = (type: string) => parts.find((part) => part.type === type)?.value ?? '';
  return { date: `${field('year')}-${field('month')}-${field('day')}`, hour: Number(field('hour')) };
}

/**
 * BR-07: the week something recorded at `now` belongs to. Until Friday's noon cutoff it is this
 * week; after it, the next one, marked as late. Saturday and Sunday are already past the cutoff.
 */
export function landingWeek(now: Date): { weekStart: string; isLate: boolean } {
  const today = new Date(`${businessClock(now).date}T00:00:00.000Z`);
  today.setUTCDate(today.getUTCDate() - ((today.getUTCDay() + 6) % 7));
  const monday = today.toISOString().slice(0, 10);
  if (!isLate(cutoffFor(monday), now)) return { weekStart: monday, isLate: false };
  today.setUTCDate(today.getUTCDate() + 7);
  return { weekStart: today.toISOString().slice(0, 10), isLate: true };
}
