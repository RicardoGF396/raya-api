import { normalizeText } from './normalize.js';

/**
 * Finding the header row, and deciding what each column holds.
 *
 * The spec says to find the header by looking for "NOMBRE DEL TRABAJADOR" and the wage by a column
 * titled "Sueldo" or "Sueldo semanal". The first rule holds. The second does not: every sheet in
 * the real files carries between two and five columns whose title contains "Sueldo" — typically
 * `Sueldo/Unidad`, `Sueldo Diario` and `Sueldo` side by side. Picking any one of them by substring
 * would load the wrong number on most sheets, so the choice is made by priority and then checked
 * against BR-02.
 */

export const NAME_LABEL = 'NOMBRE DEL TRABAJADOR';

/// Monday to Sunday, in the order the files write them. Two columns share the label `M`.
export const DAY_LABELS = ['L', 'M', 'M', 'J', 'V', 'S', 'D'] as const;

export interface ColumnMap {
  name: number;
  position: number | null;
  /// The weekly wage, which is what BR-02 divides by 5.5.
  weeklyWage: number | null;
  /// How the weekly wage was decided, so the preview can explain itself.
  weeklyWageSource: 'sueldo_semanal' | 'sueldo' | 'derived_from_daily' | null;
  dailyWage: number | null;
  unitWage: number | null;
  /// Seven columns, Monday first (BR-01).
  days: number[];
  daysWorked: number | null;
  totalToPay: number | null;
  transportSupport: number | null;
  /// Every column whose title mentions a wage, for the ambiguity warning.
  wageCandidates: Array<{ column: number; label: string }>;
  /// Header cells holding something that is not a title: a number, a leftover value.
  malformedLabels: Array<{ column: number; label: string }>;
}

export interface HeaderBlock {
  /// Zero-based row index of the header itself.
  row: number;
  columns: ColumnMap;
}

type Row = unknown[];

function labelAt(row: Row, column: number): string {
  return normalizeText(row[column]);
}

function findColumn(row: Row, predicate: (label: string) => boolean): number | null {
  for (let column = 0; column < row.length; column += 1) {
    if (predicate(labelAt(row, column))) return column;
  }
  return null;
}

/**
 * The seven day columns. `L` anchors the run because it appears once, while `M` appears twice and
 * `S` and `D` also start other words. We accept the run only if all seven line up.
 */
function findDayColumns(row: Row): number[] {
  for (let start = 0; start < row.length; start += 1) {
    if (labelAt(row, start) !== 'L') continue;
    const candidate: number[] = [];
    for (let offset = 0; offset < DAY_LABELS.length; offset += 1) {
      const column = start + offset;
      if (labelAt(row, column) !== DAY_LABELS[offset]) break;
      candidate.push(column);
    }
    if (candidate.length === DAY_LABELS.length) return candidate;
  }
  return [];
}

const WAGE_MENTION = /SUELDO|SALARIO/;

function mapColumns(row: Row): ColumnMap {
  const name = findColumn(row, (label) => label.includes(NAME_LABEL));
  if (name === null) throw new Error('mapColumns called on a row without the worker-name header');

  const wageCandidates: Array<{ column: number; label: string }> = [];
  const malformedLabels: Array<{ column: number; label: string }> = [];

  for (let column = 0; column < row.length; column += 1) {
    const label = labelAt(row, column);
    if (!label) continue;
    if (WAGE_MENTION.test(label)) wageCandidates.push({ column, label });
    // A title that is a bare number, or a lone punctuation mark, is a cell someone typed over.
    if (/^-?\d[\d.,]*$/.test(label) || label === '.') malformedLabels.push({ column, label });
  }

  const byLabel = (test: (label: string) => boolean): number | null =>
    findColumn(row, (label) => Boolean(label) && test(label));

  // `Sueldo/Unidad`, `Sueldo /Unidad`, `Sueldo Unidad` and `Salario/Unidad` are the same column.
  const unitWage = byLabel((label) => /^(SUELDO|SALARIO)\s*\/?\s*UNIDAD/.test(label));
  const dailyWage = byLabel((label) => /^SUELDO\s*DIARIO/.test(label));
  const weeklyLabelled = byLabel((label) => /^SUELDO\s*SEMANAL/.test(label));
  // Plain `SUELDO`, which is the weekly amount in these files — but only once the more specific
  // titles above have taken their columns.
  const plainWage = byLabel(
    (label) => /^SUELDO\s*\.?$/.test(label) && label !== 'SUELDO DIARIO' && label !== 'SUELDO SEMANAL',
  );

  let weeklyWage: number | null = null;
  let weeklyWageSource: ColumnMap['weeklyWageSource'] = null;
  if (weeklyLabelled !== null) {
    weeklyWage = weeklyLabelled;
    weeklyWageSource = 'sueldo_semanal';
  } else if (plainWage !== null) {
    weeklyWage = plainWage;
    weeklyWageSource = 'sueldo';
  } else if (dailyWage !== null) {
    // No weekly column at all: BR-02 run backwards, and flagged as derived.
    weeklyWage = dailyWage;
    weeklyWageSource = 'derived_from_daily';
  }

  return {
    name,
    position: byLabel((label) => label.startsWith('PUESTO')),
    weeklyWage,
    weeklyWageSource,
    dailyWage,
    unitWage,
    days: findDayColumns(row),
    daysWorked: byLabel((label) => /^DIAS\s*TRABAJADOS/.test(label)),
    totalToPay: byLabel((label) => /^TOTAL\s*A\s*PAGAR/.test(label)),
    transportSupport: byLabel((label) => /^(APOYO\s*)?PASAJES?/.test(label)),
    wageCandidates,
    malformedLabels,
  };
}

/**
 * Every header on the sheet, not just the first: a few tabs stack two payroll blocks one under the
 * other, and reading only the top one would silently drop the people below it.
 */
export function findHeaderBlocks(rows: Row[], limit = 60): HeaderBlock[] {
  const blocks: HeaderBlock[] = [];
  for (let row = 0; row < Math.min(rows.length, limit); row += 1) {
    const cells = rows[row] ?? [];
    const hasName = cells.some((cell) => normalizeText(cell).includes(NAME_LABEL));
    if (hasName) blocks.push({ row, columns: mapColumns(cells) });
  }
  return blocks;
}
