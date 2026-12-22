/**
 * Signatures arrive from the phone as base64 PNG (sprint 3B). The API trusts neither the size nor
 * the claim that it is a PNG: it reads the bytes.
 */

/// Sprint 3B: a signature is a few kilobytes; anything over this is refused.
export const MAX_SIGNATURE_BYTES = 50 * 1024;

const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

export type SignatureProblem = 'empty' | 'not_base64' | 'too_large' | 'not_png';

export type SignatureResult = { ok: true; png: Buffer } | { ok: false; problem: SignatureProblem };

/// Accepts the bare base64 or a `data:image/png;base64,` URL, which is what a canvas gives.
export function decodeSignature(input: string): SignatureResult {
  const base64 = input.replace(/^data:image\/png;base64,/, '').trim();
  if (base64.length === 0) return { ok: false, problem: 'empty' };
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) return { ok: false, problem: 'not_base64' };
  // Checked on the encoded length first, so a huge string is never decoded.
  if (Math.floor((base64.length * 3) / 4) > MAX_SIGNATURE_BYTES + 2)
    return { ok: false, problem: 'too_large' };

  const png = Buffer.from(base64, 'base64');
  if (png.length > MAX_SIGNATURE_BYTES) return { ok: false, problem: 'too_large' };
  // Magic number, then the IHDR chunk that every PNG starts with.
  const magicOk = PNG_MAGIC.every((byte, index) => png[index] === byte);
  if (!magicOk || png.length < 33 || png.subarray(12, 16).toString('ascii') !== 'IHDR') {
    return { ok: false, problem: 'not_png' };
  }
  return { ok: true, png };
}
