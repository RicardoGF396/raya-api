/**
 * The pay envelope (BR-15): what a person is owed is kept in cents, and the cash put in the
 * envelope is rounded to the nearest peso, half a peso going up. $2,127.50 → $2,128; $2,127.49 →
 * $2,127.
 */
export function roundEnvelopeCents(cents: number): number {
  return Math.floor(cents / 100 + 0.5) * 100;
}
