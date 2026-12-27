import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { assertDisposable, assertEnvFileHolds, stageFrom } from '../src/config/stage.js';

describe('which data a process touches', () => {
  it('is production unless RAYA_ENV says otherwise', () => {
    expect(stageFrom(undefined)).toBe('production');
    expect(stageFrom('')).toBe('production');
    expect(stageFrom('staging')).toBe('staging');
    expect(stageFrom('development')).toBe('development');
    expect(() => stageFrom('prod')).toThrow(/RAYA_ENV must be one of/);
  });

  it('never lets a script wipe or seed production', () => {
    expect(() => assertDisposable('production', 'seed the database')).toThrow(/Refusing to seed/);
    expect(() => assertDisposable('staging', 'seed the database')).not.toThrow();
    expect(() => assertDisposable('development', 'empty the database')).not.toThrow();
  });
});

describe('a staging env file', () => {
  const dir = mkdtempSync(join(tmpdir(), 'raya-stage-'));
  const file = (name: string, body: string) => {
    const path = join(dir, name);
    writeFileSync(path, body);
    return path;
  };

  it('must exist when a script names it', () => {
    expect(() => assertEnvFileHolds(['DATABASE_URL'], join(dir, '.env.staging'))).toThrow(
      /does not exist/,
    );
  });

  it('must hold every connection setting, or Prisma would take the missing one from .env', () => {
    const partial = file('partial', 'RAYA_ENV=staging\nDATABASE_URL=postgresql://staging\n');
    expect(() => assertEnvFileHolds(['RAYA_ENV', 'DATABASE_URL', 'DIRECT_URL'], partial)).toThrow(
      /missing DIRECT_URL/,
    );
    const empty = file('empty-value', 'RAYA_ENV=staging\nDATABASE_URL=\nDIRECT_URL=x\n');
    expect(() => assertEnvFileHolds(['DATABASE_URL'], empty)).toThrow(/missing DATABASE_URL/);
  });

  it('passes when complete, and is not checked for the default .env', () => {
    const full = file('full', 'RAYA_ENV=staging\nDATABASE_URL=a\nDIRECT_URL=b\n');
    expect(() => assertEnvFileHolds(['RAYA_ENV', 'DATABASE_URL', 'DIRECT_URL'], full)).not.toThrow();
    expect(() => assertEnvFileHolds(['DATABASE_URL'], undefined)).not.toThrow();
    expect(() => assertEnvFileHolds(['DATABASE_URL'], '.env')).not.toThrow();
  });
});
