import { beforeEach, describe, expect, it, vi } from 'vitest';

/// Capture links stored encrypted, so Normis can see one again (sprint 3B follow-up).

const db = {
  accessLink: { findUnique: vi.fn(), create: vi.fn(), update: vi.fn() },
  site: { findMany: vi.fn() },
  auditLog: { create: vi.fn() },
  $disconnect: vi.fn(),
  $transaction: vi.fn(async (callback: (client: unknown) => unknown) => callback(db)),
};
vi.mock('../src/db/prisma.js', () => ({ prisma: db }));

const { decryptAccessToken, encryptAccessToken, generateAccessToken, hashAccessToken } =
  await import('../src/core/access-token.js');
const { createAccessLink, getAccessLinkToken, regenerateAccessLink } =
  await import('../src/modules/check-in/access-links.service.js');

const context = { userId: 'user-1' };
const LINK_ID = '00000000-0000-4000-8000-0000000000a1';
const OTHER_ID = '00000000-0000-4000-8000-0000000000a2';
const stored = (token: string, overrides: object = {}) => ({
  id: LINK_ID,
  holderName: 'Encargado Demo',
  role: 'foreman',
  active: true,
  lastUsedAt: null,
  createdAt: new Date('2026-12-22T15:00:00Z'),
  tokenHash: hashAccessToken(token),
  tokenCiphertext: encryptAccessToken(token, LINK_ID),
  sites: [],
  ...overrides,
});

beforeEach(() => {
  for (const fn of [
    db.accessLink.findUnique,
    db.accessLink.create,
    db.accessLink.update,
    db.site.findMany,
    db.auditLog.create,
  ]) {
    fn.mockReset();
  }
});

describe('the encrypted token', () => {
  it('comes back as it went in, and never as plain text in the database', () => {
    const token = generateAccessToken();
    const ciphertext = encryptAccessToken(token, LINK_ID)!;
    expect(ciphertext).not.toContain(token);
    expect(decryptAccessToken(ciphertext, LINK_ID)).toBe(token);
  });

  it('is different every time, even for the same token', () => {
    const token = generateAccessToken();
    expect(encryptAccessToken(token, LINK_ID)).not.toBe(encryptAccessToken(token, LINK_ID));
  });

  it('does not open when copied onto another link, or when tampered with', () => {
    const ciphertext = encryptAccessToken(generateAccessToken(), LINK_ID)!;
    expect(decryptAccessToken(ciphertext, OTHER_ID)).toBeNull();
    const [version, iv, tag, body] = ciphertext.split('.');
    const flipped = `${body!.slice(0, -2)}${body!.endsWith('AA') ? 'BB' : 'AA'}`;
    expect(decryptAccessToken([version, iv, tag, flipped].join('.'), LINK_ID)).toBeNull();
  });
});

describe('a capture link', () => {
  it('is stored encrypted when created, bound to its own id', async () => {
    db.site.findMany.mockResolvedValue([
      { id: 's1', name: 'Obra Demo', active: true, signatureCapture: true },
    ]);
    db.accessLink.create.mockImplementation(async ({ data }) => ({
      ...stored('x'),
      ...data,
      sites: [],
    }));

    const { token, link } = await createAccessLink(
      { holderName: 'Encargado Demo', role: 'foreman', siteIds: ['s1'] },
      context,
    );
    const { data } = db.accessLink.create.mock.calls[0]![0];
    expect(decryptAccessToken(data.tokenCiphertext, data.id)).toBe(token);
    expect(link.viewable).toBe(true);
    // The history is not a second place to find it.
    expect(JSON.stringify(db.auditLog.create.mock.calls)).not.toContain(token);
  });

  it('can be shown again', async () => {
    const token = generateAccessToken();
    db.accessLink.findUnique.mockResolvedValue(stored(token));
    expect(await getAccessLinkToken(LINK_ID, context)).toEqual({ token });
  });

  it('made before links were stored is not shown, and says to regenerate it', async () => {
    db.accessLink.findUnique.mockResolvedValue(
      stored(generateAccessToken(), { tokenCiphertext: null }),
    );
    await expect(getAccessLinkToken(LINK_ID, context)).rejects.toMatchObject({
      status: 409,
      message: expect.stringContaining('Regenéralo'),
    });
  });

  it('is not shown once deactivated', async () => {
    db.accessLink.findUnique.mockResolvedValue(stored(generateAccessToken(), { active: false }));
    await expect(getAccessLinkToken(LINK_ID, context)).rejects.toMatchObject({ status: 409 });
  });

  it('never hands out a stored token that does not match its hash', async () => {
    db.accessLink.findUnique.mockResolvedValue({
      ...stored(generateAccessToken()),
      tokenHash: hashAccessToken('something else'),
    });
    await expect(getAccessLinkToken(LINK_ID, context)).rejects.toMatchObject({ status: 409 });
  });

  it('regenerated gets a new address, stored encrypted, and the change is recorded (BR-16)', async () => {
    const old = generateAccessToken();
    db.accessLink.findUnique.mockResolvedValue(stored(old, { tokenCiphertext: null }));
    db.accessLink.update.mockImplementation(async ({ data }) => ({
      ...stored(old),
      ...data,
      sites: [],
    }));

    const { token, link } = await regenerateAccessLink(LINK_ID, context);
    const { data } = db.accessLink.update.mock.calls[0]![0];
    expect(token).not.toBe(old);
    expect(data.tokenHash).toBe(hashAccessToken(token));
    expect(decryptAccessToken(data.tokenCiphertext, LINK_ID)).toBe(token);
    expect(link.viewable).toBe(true);
    expect(db.auditLog.create).toHaveBeenCalledOnce();
    expect(JSON.stringify(db.auditLog.create.mock.calls)).not.toContain(token);
  });
});
