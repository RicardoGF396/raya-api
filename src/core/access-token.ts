import { createHash, randomBytes } from 'node:crypto';

/**
 * Capture links (sprint 3B). The token is 32 random bytes, shown once in the link; the database
 * keeps only its SHA-256, so a leaked database does not hand out working links.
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
