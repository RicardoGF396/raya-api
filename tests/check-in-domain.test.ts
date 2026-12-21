import { describe, expect, it } from 'vitest';
import { generateAccessToken, hashAccessToken, looksLikeAccessToken } from '../src/core/access-token.js';
import { businessClock } from '../src/modules/attendance/domain/cutoff.js';
import {
  dayValueFromPunches,
  isOutsideCaptureHours,
  punchDate,
  punchStatus,
} from '../src/modules/check-in/domain/punch-day.js';
import { decodeSignature, MAX_SIGNATURE_BYTES } from '../src/modules/check-in/domain/signature.js';

// Mexico is UTC−6: 14:00Z is 8:00 on site.
const at = (iso: string) => new Date(iso);

describe('BR-17 day value from signatures', () => {
  it('is a full day at five hours or more', () => {
    expect(dayValueFromPunches(at('2026-12-21T14:00:00Z'), at('2026-12-21T23:00:00Z'))).toBe(1);
    expect(dayValueFromPunches(at('2026-12-21T14:00:00Z'), at('2026-12-21T19:00:00Z'))).toBe(1);
  });

  it('proposes half a day under five hours', () => {
    expect(dayValueFromPunches(at('2026-12-21T14:00:00Z'), at('2026-12-21T18:59:00Z'))).toBe(0.5);
    expect(dayValueFromPunches(at('2026-12-21T14:00:00Z'), at('2026-12-21T14:10:00Z'))).toBe(0.5);
  });

  it('counts a full Saturday as a full day, like any other (supuesto)', () => {
    // 26 December 2026 is a Saturday.
    expect(dayValueFromPunches(at('2026-12-26T14:00:00Z'), at('2026-12-26T22:00:00Z'))).toBe(1);
  });
});

describe('BR-18 status of a person today', () => {
  it('is pending while there is an entry and no exit', () => {
    expect(punchStatus({})).toBe('none');
    expect(punchStatus({ in: at('2026-12-21T14:00:00Z') })).toBe('in');
    expect(punchStatus({ in: at('2026-12-21T14:00:00Z'), out: at('2026-12-21T23:00:00Z') })).toBe('out');
  });
});

describe('capture hours and dates in central Mexico', () => {
  it('flags a link used before 6:00 or from 21:00 on', () => {
    expect(isOutsideCaptureHours(at('2026-12-21T11:59:00Z'))).toBe(true); // 5:59
    expect(isOutsideCaptureHours(at('2026-12-21T12:00:00Z'))).toBe(false); // 6:00
    expect(isOutsideCaptureHours(at('2026-12-22T02:59:00Z'))).toBe(false); // 20:59
    expect(isOutsideCaptureHours(at('2026-12-22T03:00:00Z'))).toBe(true); // 21:00
  });

  it('puts an evening punch on the day it is in Mexico, not in UTC', () => {
    // 19:30 on Monday 21 December in Mexico is already Tuesday in UTC.
    expect(punchDate(at('2026-12-22T01:30:00Z'))).toBe('2026-12-21');
    expect(businessClock(at('2026-12-22T01:30:00Z'))).toEqual({ date: '2026-12-21', hour: 19 });
  });
});

describe('signature PNG', () => {
  // A real 1×1 PNG.
  const tinyPng =
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

  it('accepts a PNG, bare or as a data URL', () => {
    expect(decodeSignature(tinyPng).ok).toBe(true);
    expect(decodeSignature(`data:image/png;base64,${tinyPng}`).ok).toBe(true);
  });

  it('refuses what is not a PNG, whatever it claims', () => {
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, ...new Array(40).fill(0)]).toString('base64');
    expect(decodeSignature(`data:image/png;base64,${jpeg}`)).toEqual({ ok: false, problem: 'not_png' });
    expect(decodeSignature('')).toEqual({ ok: false, problem: 'empty' });
    expect(decodeSignature('no es base64!')).toEqual({ ok: false, problem: 'not_base64' });
  });

  it('refuses anything over 50 KB before decoding it', () => {
    const big = Buffer.alloc(MAX_SIGNATURE_BYTES + 1, 0).toString('base64');
    expect(decodeSignature(big)).toEqual({ ok: false, problem: 'too_large' });
  });
});

describe('access tokens', () => {
  it('are 32 random bytes in base64url and hash to a stable SHA-256', () => {
    const token = generateAccessToken();
    expect(looksLikeAccessToken(token)).toBe(true);
    expect(Buffer.from(token, 'base64url')).toHaveLength(32);
    expect(generateAccessToken()).not.toBe(token);
    expect(hashAccessToken(token)).toMatch(/^[0-9a-f]{64}$/);
    expect(hashAccessToken(token)).toBe(hashAccessToken(token));
  });

  it('refuses shapes a generated token never has', () => {
    expect(looksLikeAccessToken('short')).toBe(false);
    expect(looksLikeAccessToken(`${generateAccessToken()}x`)).toBe(false);
  });
});
