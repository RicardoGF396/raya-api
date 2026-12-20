import { normalizeText } from './normalize.js';

/// Months as the files spell them, accents already stripped by normalizeText.
const MONTHS: Record<string, number> = {
  ENERO: 0, FEBRERO: 1, MARZO: 2, ABRIL: 3, MAYO: 4, JUNIO: 5,
  JULIO: 6, AGOSTO: 7, SEPTIEMBRE: 8, OCTUBRE: 9, NOVIEMBRE: 10, DICIEMBRE: 11,
};

/**
 * The week a sheet says it covers, read from its title row: "SEMANA DEL 14 DE DICIEMBRE AL 20 DE
 * DICIEMBRE DEL 2026". Returns the Monday as an ISO date (BR-01), or null when the title is
 * missing or shaped differently — a missing title is not an error, it is simply no evidence.
 */
export function readWeekFromTitle(text: unknown, fallbackYear: number): string | null {
  const normalized = normalizeText(text);
  // Both spellings appear in the real files:
  //   "SEMANA DEL 14 DE DICIEMBRE AL 20 DE DICIEMBRE DEL 2026"
  //   "SEMANA DEL 14 AL 20 DE DICIEMBRE DEL 2026"
  const match =
    /SEMANA\s+DEL\s+(\d{1,2})\s+DE\s+([A-Z]+)/.exec(normalized) ??
    /SEMANA\s+DEL\s+(\d{1,2})\s+AL\s+\d{1,2}\s+DE\s+([A-Z]+)/.exec(normalized);
  if (!match) return null;

  const day = Number(match[1]);
  const month = MONTHS[match[2] ?? ''];
  if (month === undefined || !Number.isInteger(day)) return null;

  const yearMatch = /\b(20\d{2})\b/.exec(normalized);
  const year = yearMatch ? Number(yearMatch[1]) : fallbackYear;

  const date = new Date(Date.UTC(year, month, day));
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString().slice(0, 10);
}

/// The Monday of the week a date falls in (BR-01: Monday to Sunday).
export function mondayOf(isoDate: string): string {
  const date = new Date(`${isoDate}T00:00:00.000Z`);
  const weekday = date.getUTCDay();
  const shift = weekday === 0 ? -6 : 1 - weekday;
  date.setUTCDate(date.getUTCDate() + shift);
  return date.toISOString().slice(0, 10);
}
