import { describe, expect, it } from 'vitest';
import { dailyWageCents, payForDaysCents } from '../src/modules/payroll/domain/pay.js';
import { defaultDayValue, isDayValue } from '../src/modules/attendance/domain/day-values.js';
import { buildDefaultAttendance } from '../src/modules/attendance/domain/default-attendance.js';
import { findDayLimitViolations } from '../src/modules/attendance/domain/day-limit.js';

const MONDAY = '2026-12-21';

describe('BR-02 pay for days', () => {
  it('pays a full week as exactly the weekly wage', () => {
    expect(payForDaysCents(100_000, 5.5)).toBe(100_000);
  });

  it('divides once instead of compounding a rounded daily wage', () => {
    // $1,000 a week is $181.8181… a day. Rounding the day first would pay $1,000.01 for 5.5 days.
    expect(dailyWageCents(100_000)).toBe(18_182);
    expect(18_182 * 5.5).toBe(100_001);
    expect(payForDaysCents(100_000, 5.5)).toBe(100_000);
  });

  it('matches the spec’s reference example for Juan', () => {
    // docs/spec.md, "Ejemplo de referencia": $2,400 a week, Monday at site 1, Tuesday to Saturday at site 2.
    expect(dailyWageCents(240_000)).toBe(43_636); // $436.36
    expect(payForDaysCents(240_000, 1)).toBe(43_636); // site 1: $436.36
    expect(payForDaysCents(240_000, 4.5)).toBe(196_364); // site 2: $1,963.64
    expect(payForDaysCents(240_000, 1) + payForDaysCents(240_000, 4.5)).toBe(240_000); // envelope: $2,400.00
    expect(payForDaysCents(240_000, 0.5)).toBe(21_818); // a missed Saturday: $218.18
  });

  it('pays half days', () => {
    expect(payForDaysCents(110_000, 0.5)).toBe(10_000);
    expect(payForDaysCents(110_000, 0)).toBe(0);
  });
});

describe('BR-01 and BR-03 day values', () => {
  it('defaults Monday to Friday to 1, Saturday to 0.5 and Sunday to 0', () => {
    expect([0, 1, 2, 3, 4, 5, 6].map(defaultDayValue)).toEqual([1, 1, 1, 1, 1, 0.5, 0]);
  });

  it('accepts only 1, 0.5 and 0', () => {
    expect([1, 0.5, 0].every(isDayValue)).toBe(true);
    expect([2, 0.25, -1, 1.5].some(isDayValue)).toBe(false);
  });
});

describe('BR-20 default attendance on paper sites', () => {
  const paper = new Set(['paper-site', 'other-paper-site']);

  it('fills the week at the pay line’s site', () => {
    const days = buildDefaultAttendance(
      MONDAY,
      [{ payLineId: 'line', currentSiteId: 'paper-site', transfers: [] }],
      paper,
    );
    expect(days.map((day) => day.value)).toEqual([1, 1, 1, 1, 1, 0.5, 0]);
    expect(new Set(days.map((day) => day.siteId))).toEqual(new Set(['paper-site']));
  });

  it('assumes nothing on a site that captures by phone', () => {
    const days = buildDefaultAttendance(
      MONDAY,
      [{ payLineId: 'line', currentSiteId: 'phone-site', transfers: [] }],
      paper,
    );
    expect(days).toEqual([]);
  });

  it('charges each day to where the person was that day (BR-05)', () => {
    // Moved on Wednesday from one paper site to another.
    const days = buildDefaultAttendance(
      MONDAY,
      [
        {
          payLineId: 'line',
          currentSiteId: 'other-paper-site',
          transfers: [{ fromSiteId: 'paper-site', toSiteId: 'other-paper-site', effectiveDate: '2026-12-23' }],
        },
      ],
      paper,
    );
    expect(days.map((day) => day.siteId)).toEqual([
      'paper-site',
      'paper-site',
      'other-paper-site',
      'other-paper-site',
      'other-paper-site',
      'other-paper-site',
      'other-paper-site',
    ]);
  });

  it('skips the days spent at a phone site after a move', () => {
    const days = buildDefaultAttendance(
      MONDAY,
      [
        {
          payLineId: 'line',
          currentSiteId: 'phone-site',
          transfers: [{ fromSiteId: 'paper-site', toSiteId: 'phone-site', effectiveDate: '2026-12-23' }],
        },
      ],
      paper,
    );
    expect(days.map((day) => day.date)).toEqual(['2026-12-21', '2026-12-22']);
  });

  it('assumes nothing for a pay line with no site', () => {
    expect(buildDefaultAttendance(MONDAY, [{ payLineId: 'line', currentSiteId: null, transfers: [] }], paper)).toEqual([]);
  });
});

describe('BR-03 at most one day between sites', () => {
  const day = { payLineId: 'line', date: '2026-12-22' };

  it('allows half a day at each of two sites', () => {
    expect(
      findDayLimitViolations(
        [{ ...day, siteId: 'a', value: 0.5 }],
        [{ ...day, siteId: 'b', value: 0.5 }],
      ),
    ).toEqual([]);
  });

  it('refuses a whole day at a second site on top of a whole day already recorded', () => {
    // Two separate saves, one per site: each alone looks fine. The check sees the day as a whole.
    expect(
      findDayLimitViolations([{ ...day, siteId: 'a', value: 1 }], [{ ...day, siteId: 'b', value: 1 }]),
    ).toEqual([{ ...day, total: 2 }]);
  });

  it('refuses half at one site and a whole day at another', () => {
    expect(
      findDayLimitViolations([{ ...day, siteId: 'a', value: 0.5 }], [{ ...day, siteId: 'b', value: 1 }]),
    ).toEqual([{ ...day, total: 1.5 }]);
  });

  it('allows moving a day: clearing one site while filling the other in the same batch', () => {
    expect(
      findDayLimitViolations(
        [{ ...day, siteId: 'a', value: 1 }],
        [
          { ...day, siteId: 'a', value: 0 },
          { ...day, siteId: 'b', value: 1 },
        ],
      ),
    ).toEqual([]);
  });

  it('lets the last change to a cell in a batch win', () => {
    expect(
      findDayLimitViolations(
        [{ ...day, siteId: 'a', value: 1 }],
        [
          { ...day, siteId: 'b', value: 1 },
          { ...day, siteId: 'b', value: 0 },
        ],
      ),
    ).toEqual([]);
  });

  it('does not judge days the batch leaves alone', () => {
    // An old inconsistency on another date is not this save's fault and must not block it.
    expect(
      findDayLimitViolations(
        [
          { payLineId: 'line', date: '2026-12-21', siteId: 'a', value: 1 },
          { payLineId: 'line', date: '2026-12-21', siteId: 'b', value: 1 },
        ],
        [{ ...day, siteId: 'a', value: 1 }],
      ),
    ).toEqual([]);
  });

  it('keeps separate pay lines separate (BR-04)', () => {
    expect(
      findDayLimitViolations(
        [{ payLineId: 'albanil', date: day.date, siteId: 'a', value: 1 }],
        [{ payLineId: 'chofer', date: day.date, siteId: 'b', value: 1 }],
      ),
    ).toEqual([]);
  });
});
