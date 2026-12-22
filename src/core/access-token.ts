import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { env } from '../config/env.js';

/**
 * Capture links (sprint 3B). The token is 32 random bytes. The database finds a link by the token's
 * SHA-256, and keeps the token itself only encrypted with a key that lives in the API's
 * environment, never in the database: a leaked database alone does not hand out working links.
 *
 * SHA-256 without a salt is enough here: the input is 256 bits of randomness, not a password, so
 * there is nothing to guess and no dictionary to precompute.
 */

export const ACCESS_TOKEN_BYTES = 32;

export function generateAccessToken(): string {
  return randomBytes(ACCESS_TOKEN_BYTES).toString('base64url');
}

export function hashAccessToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

/// A token as generated: 43 base64url characters. Anything else is refused before hashing.
export function looksLikeAccessToken(value: string): boolean {
  return /^[A-Za-z0-9_-]{43}$/.test(value);
}

// ------------------------------------------------------------------ stored, encrypted

const CIPHER = 'aes-256-gcm';
const VERSION = 'v1';

function linkKey(): Buffer | null {
  return env.ACCESS_LINK_KEY ? Buffer.from(env.ACCESS_LINK_KEY, 'base64') : null;
}

/// Whether links can be stored to be shown again; without the key they are shown once, as before.
export const canStoreAccessTokens = () => linkKey() !== null;

/**
 * The token, encrypted for the database: AES-256-GCM with a fresh IV, bound to its link's id so a
 * ciphertext copied onto another row does not decrypt. Null when there is no key.
 */
export function encryptAccessToken(token: string, linkId: string): string | null {
  const key = linkKey();
  if (!key) return null;
  const iv = randomBytes(12);
  const cipher = createCipheriv(CIPHER, key, iv);
  cipher.setAAD(Buffer.from(linkId, 'utf8'));
  const ciphertext = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()]);
  return [VERSION, iv, cipher.getAuthTag(), ciphertext]
    .map((part) => (typeof part === 'string' ? part : part.toString('base64url')))
    .join('.');
}

/// The token back, or null if there is no key or the stored value does not check out.
export function decryptAccessToken(stored: string, linkId: string): string | null {
  const key = linkKey();
  const [version, iv, tag, ciphertext] = stored.split('.');
  if (!key || version !== VERSION || !iv || !tag || !ciphertext) return null;
  try {
    const decipher = createDecipheriv(CIPHER, key, Buffer.from(iv, 'base64url'));
    decipher.setAAD(Buffer.from(linkId, 'utf8'));
    decipher.setAuthTag(Buffer.from(tag, 'base64url'));
    return Buffer.concat([
      decipher.update(Buffer.from(ciphertext, 'base64url')),
      decipher.final(),
    ]).toString('utf8');
  } catch {
    return null;
  }
}
