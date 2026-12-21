import { describe, expect, it } from 'vitest';
import { cutoffFor, isLate, zonedTime } from '../src/modules/attendance/domain/cutoff.js';

describe('BR-07 cutoff', () => {
  it('is Friday at noon in central Mexico, which is 18:00 UTC', () => {
    // The week of Monday 21 December 2026 closes on Friday the 25th.
    expect(cutoffFor('2026-12-21').toISOString()).toBe('2026-12-25T18:00:00.000Z');
  });

  it('reads as noon on the client’s clock', () => {
    const local = cutoffFor('2026-12-21').toLocaleString('es-MX', {
      timeZone: 'America/Mexico_City',
      weekday: 'long',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    });
    // The comma between weekday and time varies between ICU versions; the day and hour do not.
    expect(local).toMatch(/^viernes,? 12:00$/);
  });

  it('is not noon UTC, the bug this replaces', () => {
    expect(cutoffFor('2026-12-21').toISOString()).not.toBe('2026-12-25T12:00:00.000Z');
  });

  it('stays at noon in summer, since central Mexico dropped daylight saving time in 2022', () => {
    expect(cutoffFor('2027-07-05').toISOString()).toBe('2027-07-09T18:00:00.000Z');
  });

  it('follows the zone database across a change of offset', () => {
    // New York moves to daylight time on 14 March 2027: noon is 17:00 UTC before, 16:00 after.
    expect(zonedTime('2027-03-12', 12, 'America/New_York').toISOString()).toBe('2027-03-12T17:00:00.000Z');
    expect(zonedTime('2027-03-15', 12, 'America/New_York').toISOString()).toBe('2027-03-15T16:00:00.000Z');
  });

  it('marks as late only what arrives after the cutoff', () => {
    const cutoff = cutoffFor('2026-12-21');
    expect(isLate(cutoff, new Date('2026-12-25T17:59:59.000Z'))).toBe(false); // 11:59 in Mexico
    expect(isLate(cutoff, new Date('2026-12-25T18:00:00.000Z'))).toBe(false); // noon exactly
    expect(isLate(cutoff, new Date('2026-12-25T18:00:01.000Z'))).toBe(true);
  });
});
