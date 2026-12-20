import * as XLSX from 'xlsx';
import { classifySheet, isIgnoredByName } from './sheet-classifier.js';
import { findHeaderBlocks, NAME_LABEL, type ColumnMap } from './header.js';
import { displayName, normalizeText, toCents, toDayValue, workerKey } from './normalize.js';
import { readWeekFromTitle } from './week.js';
import { warn, type ImportWarning } from './warnings.js';
import type { ParsedFile, ParsedPayLine, ParsedSheet } from './types.js';

/// BR-02: the daily wage is the weekly wage over 5.5.
const DAYS_PER_WEEK = 5.5;
/// Rounding in the files is theirs, not ours; a few cents apart is the same number.
const BR02_TOLERANCE_CENTS = 5;

type Row = unknown[];

interface ParseOptions {
  fileName: string;
  supervisorName: string;
  /// The Monday the import is for; sheets claiming another week are reported, not rejected.
  expectedWeekStart: string;
}

/// The expenses block. Everything below it on the sheet is a cost, not a person (spec: ignore
/// the expense rows), so it ends the payroll reading outright.
function startsExpenses(row: Row): boolean {
  return row.some((cell) => normalizeText(cell) === 'GASTOS');
}

/// The sheet's own sum. Rows with people below it are what the spec asks us to warn about.
function isTotalRow(row: Row): boolean {
  return row.some((cell) => /^TOTAL\b/.test(normalizeText(cell)));
}

/// Cells that hold a label rather than a person.
function isLabelRatherThanName(name: string): boolean {
  return (
    name === '' ||
    /^TOTAL\b/.test(name) ||
    name === 'GASTOS' ||
    name.includes(NAME_LABEL) ||
    /^\d+$/.test(name)
  );
}

function readPayLine(
  row: Row,
  columns: ColumnMap,
  rowIndex: number,
  options: ParseOptions,
  sheetName: string,
  siteName: string,
  isExtras: boolean,
  warnings: ImportWarning[],
): ParsedPayLine | null {
  const rawName = row[columns.name];
  const key = workerKey(rawName);
  if (isLabelRatherThanName(key)) return null;

  // An expense description lives in the same column as the names, so a row only counts as
  // payroll when it carries payroll evidence: a wage, a day, or an amount to pay.
  const hasWage = columns.weeklyWage !== null && (toCents(row[columns.weeklyWage]) ?? 0) > 0;
  const hasDays = columns.days.some((column) => {
    const value = toDayValue(row[column]);
    return value !== null && value > 0;
  });
  const hasTotal = columns.totalToPay !== null && (toCents(row[columns.totalToPay]) ?? 0) > 0;
  if (!hasWage && !hasDays && !hasTotal) return null;

  const source = { file: options.fileName, sheet: sheetName, row: rowIndex + 1 };
  const context = { file: options.fileName, sheet: sheetName, row: rowIndex + 1, worker: displayName(rawName) };

  const dailyWageCents = columns.dailyWage === null ? null : toCents(row[columns.dailyWage]);

  let weeklyWageCents: number | null = null;
  if (columns.weeklyWage !== null) {
    const raw = toCents(row[columns.weeklyWage]);
    weeklyWageCents =
      columns.weeklyWageSource === 'derived_from_daily' && raw !== null
        ? Math.round(raw * DAYS_PER_WEEK)
        : raw;
  }

  // An extras tab has no weekly-wage column at all, and the amounts on it are overtime. Reading a
  // wage out of one would be inventing it, so these rows carry the person and the position only.
  if (isExtras) {
    weeklyWageCents = null;
  } else if (weeklyWageCents === null || weeklyWageCents <= 0) {
    warnings.push(
      warn('missing_wage', `No encontramos el sueldo semanal de ${displayName(rawName)}.`, context),
    );
  } else if (dailyWageCents !== null && dailyWageCents > 0) {
    // BR-02 as a cross-check: if the file's own two numbers disagree, we picked the wrong column
    // or somebody typed over one of them. Either way a human has to look.
    const expectedDaily = Math.round(weeklyWageCents / DAYS_PER_WEEK);
    if (Math.abs(expectedDaily - dailyWageCents) > BR02_TOLERANCE_CENTS) {
      warnings.push(
        warn(
          'wage_breaks_br02',
          `El sueldo diario de ${displayName(rawName)} no es el semanal entre ${DAYS_PER_WEEK}: ` +
            `el archivo dice ${(dailyWageCents / 100).toFixed(2)} y la cuenta da ${(expectedDaily / 100).toFixed(2)}.`,
          context,
        ),
      );
    }
  }

  const days = columns.days.map((column) => {
    const value = toDayValue(row[column]);
    if (value === null) {
      warnings.push(
        warn(
          'invalid_day_value',
          `Un día de ${displayName(rawName)} trae "${String(row[column])}"; esperamos 1, 0.5 o 0 (BR-03).`,
          context,
        ),
      );
    }
    return value;
  });

  const daysSum = days.reduce<number>((total, day) => total + (day ?? 0), 0);
  if (daysSum > DAYS_PER_WEEK) {
    warnings.push(
      warn(
        'day_total_exceeds_week',
        `${displayName(rawName)} suma ${daysSum} días en esta hoja; la semana vale ${DAYS_PER_WEEK} (BR-01).`,
        context,
      ),
    );
  }

  return {
    workerKey: key,
    fullName: displayName(rawName),
    isExtras,
    position: columns.position === null ? '' : displayName(row[columns.position]),
    siteName,
    weeklyWageCents,
    dailyWageCents,
    days,
    daysWorked: columns.daysWorked === null ? null : Number(row[columns.daysWorked] ?? 0) || null,
    totalToPayCents: columns.totalToPay === null ? null : toCents(row[columns.totalToPay]),
    transportSupportCents:
      columns.transportSupport === null ? null : toCents(row[columns.transportSupport]),
    source,
  };
}

/**
 * A tab we are about to skip by name may still hold payroll. `PEPE Y MARCO / Herreros BUENOS` is
 * exactly that case, and the spec's rule would drop it without a word. Anything that smells like
 * payroll is reported instead.
 */
function looksLikePayroll(rows: Row[]): boolean {
  const flat = rows.slice(0, 40).flat();
  if (flat.some((cell) => normalizeText(cell).includes(NAME_LABEL))) return true;
  const wageMentions = flat.filter((cell) => /SUELDO|SALARIO/.test(normalizeText(cell))).length;
  const dayMentions = flat.filter((cell) => ['L', 'J', 'V'].includes(normalizeText(cell))).length;
  return wageMentions >= 2 && dayMentions >= 3;
}

export function parseWorkbook(buffer: Buffer, options: ParseOptions): ParsedFile {
  // `bookVBA: false` keeps macros out: an .xlsm is read as data, never run.
  const workbook = XLSX.read(buffer, { type: 'buffer', bookVBA: false, cellDates: true });
  const warnings: ImportWarning[] = [];
  const sheets: ParsedSheet[] = [];
  const expectedYear = Number(options.expectedWeekStart.slice(0, 4));

  for (const sheetName of workbook.SheetNames) {
    const worksheet = workbook.Sheets[sheetName];
    const classification = classifySheet(sheetName);
    const base = { file: options.fileName, sheet: sheetName };

    if (!worksheet || !worksheet['!ref']) {
      sheets.push({ sheetName, siteName: classification.siteName, isExtras: classification.isExtras, skipped: true, skippedReason: 'vacía', payLines: [] });
      continue;
    }

    const rows = XLSX.utils.sheet_to_json<Row>(worksheet, { header: 1, blankrows: true, defval: null });

    if (isIgnoredByName(classification)) {
      if (looksLikePayroll(rows)) {
        warnings.push(
          warn(
            'sheet_skipped_but_looks_like_payroll',
            `La hoja "${sheetName}" se ignora por su nombre, pero parece traer nómina. Revísala a mano.`,
            base,
          ),
        );
      }
      sheets.push({
        sheetName,
        siteName: classification.siteName,
        isExtras: classification.isExtras,
        skipped: true,
        skippedReason: classification.kind,
        payLines: [],
      });
      continue;
    }

    const blocks = findHeaderBlocks(rows);
    if (blocks.length === 0) {
      warnings.push(
        warn(
          'sheet_without_header',
          looksLikePayroll(rows)
            ? `La hoja "${sheetName}" trae nómina pero no tiene el encabezado "${NAME_LABEL}". No se importó.`
            : `La hoja "${sheetName}" no tiene encabezado de nómina y se dejó fuera.`,
          base,
        ),
      );
      sheets.push({
        sheetName,
        siteName: classification.siteName,
        isExtras: classification.isExtras,
        skipped: true,
        skippedReason: 'sin encabezado',
        payLines: [],
      });
      continue;
    }

    // The week the sheet says it covers, read from whatever sits above the header. Naming the tab
    // matters: in these files a stale copy sits beside the current one.
    for (let row = 0; row < blocks[0]!.row; row += 1) {
      for (const cell of rows[row] ?? []) {
        const week = readWeekFromTitle(cell, expectedYear);
        if (!week) continue;
        if (week !== options.expectedWeekStart) {
          warnings.push(
            warn(
              'week_mismatch',
              `La hoja "${sheetName}" dice ser de la semana del ${week}, no del ${options.expectedWeekStart}. ` +
                'Puede ser una copia vieja.',
              { ...base, row: row + 1 },
            ),
          );
        }
      }
    }

    const payLines: ParsedPayLine[] = [];
    for (const [index, block] of blocks.entries()) {
      const { columns, row: headerRow } = block;

      // `Sueldo/Unidad + Sueldo Diario + Sueldo` is the normal layout and is understood, so it is
      // not worth a warning. Two columns that could each be the weekly one, or no weekly column at
      // all, are.
      const twoWeeklyCandidates = columns.wageCandidates.filter((candidate) =>
        /^SUELDO\s*(SEMANAL)?\s*\.?$/.test(candidate.label),
      ).length;
      if (!classification.isExtras && (columns.weeklyWageSource === 'derived_from_daily' || twoWeeklyCandidates > 1)) {
        warnings.push(
          warn(
            'wage_column_ambiguous',
            `"${sheetName}" tiene ${columns.wageCandidates.length} columnas de sueldo ` +
              `(${columns.wageCandidates.map((candidate) => candidate.label).join(', ')}). ` +
              `Tomamos "${columns.wageCandidates.find((c) => c.column === columns.weeklyWage)?.label ?? '—'}" como el semanal.`,
            { ...base, row: headerRow + 1 },
          ),
        );
      }
      for (const malformed of columns.malformedLabels) {
        warnings.push(
          warn(
            'malformed_header_label',
            `El encabezado de "${sheetName}" trae "${malformed.label}" donde debería ir un título de columna.`,
            { ...base, row: headerRow + 1 },
          ),
        );
      }

      const nextHeaderRow = blocks[index + 1]?.row ?? rows.length;
      let reachedTotal = false;

      for (let rowIndex = headerRow + 1; rowIndex < nextHeaderRow; rowIndex += 1) {
        const row = rows[rowIndex] ?? [];

        if (startsExpenses(row)) break;
        if (isTotalRow(row)) {
          reachedTotal = true;
          continue;
        }

        const payLine = readPayLine(row, columns, rowIndex, options, sheetName, classification.siteName, classification.isExtras, warnings);
        if (!payLine) continue;

        if (reachedTotal) {
          // The spec calls these out by name: people typed in under the total line, where the
          // sheet's own sum does not reach them.
          warnings.push(
            warn(
              'rows_below_total',
              `${payLine.fullName} aparece debajo del total de "${sheetName}", así que la suma de la hoja no lo incluye.`,
              { ...base, row: rowIndex + 1, worker: payLine.fullName },
            ),
          );
        }
        payLines.push(payLine);
      }
    }

    sheets.push({ sheetName, siteName: classification.siteName, isExtras: classification.isExtras, skipped: false, payLines });
  }

  return { fileName: options.fileName, supervisorName: options.supervisorName, sheets, warnings };
}
