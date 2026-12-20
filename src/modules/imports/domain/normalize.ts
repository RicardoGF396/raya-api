/**
 * Text handling for the Excel import.
 *
 * Normis' files were written by hand over years, so the same thing is spelled many ways: trailing
 * spaces, double spaces, accents that come and go, upper and lower case. Everything we compare —
 * sheet names, column titles, people — goes through here first.
 */

/// Accents dropped, whitespace collapsed, upper case. The spec's grouping rule.
export function normalizeText(value: unknown): string {
  if (value === null || value === undefined) return '';
  return String(value)
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toUpperCase();
}

/**
 * The key that decides whether two rows are the same person (spec: same person written in
 * different ways). Deliberately not reversible: it is for grouping, never for display. The name we
 * store is the one the file carries, cleaned of double spaces only.
 */
export function workerKey(fullName: unknown): string {
  return normalizeText(fullName).replace(/[.,]/g, '').replace(/\s+/g, ' ').trim();
}

/// What we store and show: the original spelling, minus the accidental whitespace.
export function displayName(fullName: unknown): string {
  return String(fullName ?? '').replace(/\s+/g, ' ').trim();
}

/**
 * Money as an integer number of cents (BR-15). Accepts what Excel hands us: a number, or a string
 * someone typed with a currency sign, thousands separators or a stray space.
 */
export function toCents(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return null;
    return Math.round(value * 100);
  }
  const cleaned = String(value).replace(/[$\s,]/g, '').replace(/[^\d.-]/g, '');
  if (cleaned === '' || cleaned === '-' || cleaned === '.') return null;
  const parsed = Number(cleaned);
  return Number.isFinite(parsed) ? Math.round(parsed * 100) : null;
}

/**
 * A day is 1, 0.5 or 0 (BR-03). Anything else in the cell is reported rather than rounded: in a
 * payroll file a number we do not understand is a question for a human, not a value to guess.
 */
export function toDayValue(value: unknown): 1 | 0.5 | 0 | null {
  if (value === null || value === undefined || value === '') return 0;
  const parsed = typeof value === 'number' ? value : Number(String(value).replace(/[\s]/g, ''));
  if (!Number.isFinite(parsed)) return null;
  if (parsed === 1) return 1;
  if (parsed === 0.5) return 0.5;
  if (parsed === 0) return 0;
  return null;
}
