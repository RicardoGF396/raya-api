import { describe, expect, it } from 'vitest';
import { siteByDay, siteOnDate, weekDates } from '../src/modules/people/domain/site-by-day.js';

const SITE_1 = 'site-1';
const SITE_2 = 'site-2';
const SITE_3 = 'site-3';

// Monday 2026-12-21 … Sunday 2026-12-27.
const MONDAY = '2026-12-21';

describe('weekDates', () => {
  it('runs Monday to Sunday (BR-01)', () => {
    expect(weekDates(MONDAY)).toEqual([
      '2026-12-21',
      '2026-12-22',
      '2026-12-23',
      '2026-12-24',
      '2026-12-25',
      '2026-12-26',
      '2026-12-27',
    ]);
  });

  it('crosses a month end', () => {
    expect(weekDates('2026-12-28')).toEqual([
      '2026-12-28',
      '2026-12-29',
      '2026-12-30',
      '2026-12-31',
      '2027-01-01',
      '2027-01-02',
      '2027-01-03',
    ]);
  });
});

describe('siteByDay', () => {
  it('leaves every day at the current site when nobody moved', () => {
    const days = siteByDay(MONDAY, [], SITE_1);
    expect(days.map((day) => day.siteId)).toEqual(Array(7).fill(SITE_1));
  });

  // The spec's acceptance case, verbatim: moved on Tuesday, Monday stays at the first site and
  // Tuesday to Saturday belong to the second.
  it('splits the week at the day of the move (BR-05)', () => {
    const days = siteByDay(
      MONDAY,
      [{ fromSiteId: SITE_1, toSiteId: SITE_2, effectiveDate: '2026-12-22' }],
      SITE_2,
    );

    expect(days[0]).toMatchObject({ date: '2026-12-21', siteId: SITE_1 });
    expect(days.slice(1, 6).map((day) => day.siteId)).toEqual(Array(5).fill(SITE_2));
    expect(days[5]).toMatchObject({ date: '2026-12-26', siteId: SITE_2 });
  });

  it('applies the last move when somebody moved twice in one week', () => {
    const days = siteByDay(
      MONDAY,
      [
        { fromSiteId: SITE_1, toSiteId: SITE_2, effectiveDate: '2026-12-22' },
        { fromSiteId: SITE_2, toSiteId: SITE_3, effectiveDate: '2026-12-24' },
      ],
      SITE_3,
    );

    expect(days.map((day) => day.siteId)).toEqual([
      SITE_1,
      SITE_2,
      SITE_2,
      SITE_3,
      SITE_3,
      SITE_3,
      SITE_3,
    ]);
  });

  // A move does not rewrite the past: an earlier week must still read as the old site, even though
  // the pay line now points somewhere else.
  it('keeps an earlier week at the old site', () => {
    const days = siteByDay(
      '2026-12-14',
      [{ fromSiteId: SITE_1, toSiteId: SITE_2, effectiveDate: '2026-12-22' }],
      SITE_2,
    );
    expect(days.map((day) => day.siteId)).toEqual(Array(7).fill(SITE_1));
  });

  it('reads a later week as the new site', () => {
    const days = siteByDay(
      '2026-12-28',
      [{ fromSiteId: SITE_1, toSiteId: SITE_2, effectiveDate: '2026-12-22' }],
      SITE_2,
    );
    expect(days.map((day) => day.siteId)).toEqual(Array(7).fill(SITE_2));
  });

  it('moves from the Monday itself when that is the effective date', () => {
    const days = siteByDay(
      MONDAY,
      [{ fromSiteId: SITE_1, toSiteId: SITE_2, effectiveDate: MONDAY }],
      SITE_2,
    );
    expect(days.map((day) => day.siteId)).toEqual(Array(7).fill(SITE_2));
  });

  it('answers with nothing when there is no site to answer with', () => {
    expect(siteOnDate(MONDAY, [], null)).toBeNull();
  });

  // The first transfer is the only record of where somebody stood before it. When it does not say,
  // the earlier days are genuinely unknown rather than the current site.
  it('falls back to the current site when the first move has no origin', () => {
    expect(
      siteOnDate('2026-12-21', [{ fromSiteId: null, toSiteId: SITE_2, effectiveDate: '2026-12-22' }], SITE_2),
    ).toBe(SITE_2);
  });
});
