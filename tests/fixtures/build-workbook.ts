import * as XLSX from 'xlsx';

/**
 * A fictional payroll workbook, built in memory.
 *
 * It reproduces the shapes found in Normis' real files — several columns titled "Sueldo", `(2)`
 * and `EXTRAS` tabs, an expenses block, people typed under the total, a tab left over from an
 * older week, a payroll tab with no header — using invented names and wages. The real files never
 * enter this repo (CLAUDE.md), and a generated fixture also makes each quirk explicit instead of
 * hiding it inside a binary nobody can read in a diff.
 */

type Row = Array<string | number | null>;

const HEADER: Row = [
  '#', 'NOMBRE DEL TRABAJADOR', 'Puesto.', 'Sueldo/Unidad', 'Sueldo Diario.',
  'L', 'M', 'M', 'J', 'V', 'S', 'D',
  'Hrs Extras', '$Hr. Extra', 'Total hrs Extras', 'Dias trabajados', 'Sueldo', 'Total A Pagar',
];

/// Weekly wage over 5.5 (BR-02), which is what the real sheets carry in "Sueldo Diario".
const daily = (weekly: number) => weekly / 5.5;

function payrollRow(index: number, name: string, position: string, weekly: number, days: Row): Row {
  const worked = days.reduce<number>((total, day) => total + (typeof day === 'number' ? day : 0), 0);
  return [
    index, name, position, Math.round(weekly / 8), daily(weekly),
    ...days,
    null, null, null, worked, weekly, Math.round(daily(weekly) * worked),
  ];
}

const FULL_WEEK: Row = [1, 1, 1, 1, 1, 0.5, 0];

function sheet(rows: Row[]): XLSX.WorkSheet {
  return XLSX.utils.aoa_to_sheet(rows);
}

export interface FixtureOptions {
  /// The week the title rows claim. Defaults to the one the tests import.
  weekTitle?: string;
}

export function buildFixtureWorkbook(options: FixtureOptions = {}): Buffer {
  const title = options.weekTitle ?? 'SEMANA DEL 14 DE DICIEMBRE AL 20 DE DICIEMBRE DEL 2026';
  const workbook = XLSX.utils.book_new();

  // A plain site: two people, one of whom holds two positions (BR-04).
  XLSX.utils.book_append_sheet(
    workbook,
    sheet([
      [null, title],
      ['Residente: ', null, 'Tel. '],
      [],
      HEADER,
      payrollRow(1, 'JUAN PÉREZ LÓPEZ', 'AYUDANTE', 2600, FULL_WEEK),
      payrollRow(2, 'JUAN PEREZ  LOPEZ', 'VELADOR', 1200, [0, 0, 1, 1, 1, 0, 0]),
      payrollRow(3, 'MARÍA SOLÍS', 'OFICIAL', 3300, FULL_WEEK),
      ['GASTOS'],
      [null, '1 PIPA DE AGUA', null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, 1500],
      [null, 'MATERIAL ELÉCTRICO', null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, 870],
      [null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, 'TOTAL ', null, 7100],
    ]),
    'LAS PALMAS',
  );

  // The continuation tab of the same site, plus somebody typed in under the total line.
  XLSX.utils.book_append_sheet(
    workbook,
    sheet([
      [null, title],
      [],
      HEADER,
      payrollRow(1, 'PEDRO RAMÍREZ', 'ALBAÑIL', 2900, FULL_WEEK),
      [null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, 'TOTAL ', null, 2900],
      payrollRow(2, 'LUIS TORRES', 'AYUDANTE', 2400, FULL_WEEK),
    ]),
    'LAS PALMAS (2)',
  );

  // An extras tab: hours, no weekly wage column at all.
  XLSX.utils.book_append_sheet(
    workbook,
    sheet([
      [null, title],
      [],
      ['#', 'NOMBRE DEL TRABAJADOR', 'Puesto.', 'Sueldo/Unidad', 'Sueldo Diario.', 'L', 'M', 'M', 'J', 'V', 'S', 'D', '.', 'Total A Pagar'],
      [1, 'JUAN PÉREZ LÓPEZ', 'AYUDANTE', 60, 60, 2, 0, 0, 3, 0, 0, 0, null, 300],
      [2, 'SOFÍA NAVARRO', 'AYUDANTE', 60, 60, 0, 0, 2, 0, 0, 0, 0, null, 120],
    ]),
    'LAS PALMAS EXTRAS',
  );

  // The same person, same position, two different wages on two tabs.
  XLSX.utils.book_append_sheet(
    workbook,
    sheet([
      [null, title],
      [],
      HEADER,
      payrollRow(1, 'MARIA SOLIS', 'OFICIAL', 2800, [1, 1, 0, 0, 0, 0, 0]),
    ]),
    'EL MIRADOR',
  );

  // A tab left over from an older week.
  XLSX.utils.book_append_sheet(
    workbook,
    sheet([
      [null, 'SEMANA DEL 7 DE DICIEMBRE AL 13 DE DICIEMBRE DEL 2026'],
      [],
      HEADER,
      payrollRow(1, 'ROSA GUTIÉRREZ', 'AYUDANTE', 2500, FULL_WEEK),
    ]),
    'Modificada 1',
  );

  // Payroll laid out by hand, with wage and day columns but without the header the whole import
  // keys on. It must be reported, never dropped in silence.
  XLSX.utils.book_append_sheet(
    workbook,
    sheet([
      ['Herreros', title],
      ['Nombre', 'Puesto', 'Sueldo', 'Sueldo Diario', 'L', 'M', 'M', 'J', 'V', 'S', 'D'],
      ['ANA MORALES', 'HERRERO', 3100, daily(3100), 1, 1, 1, 1, 1, 0.5, 0],
      ['JOSÉ CASTRO', 'HERRERO', 3100, daily(3100), 1, 1, 1, 1, 1, 0.5, 0],
    ]),
    'Herreros',
  );

  // Tabs the spec tells us to ignore.
  XLSX.utils.book_append_sheet(workbook, sheet([['RESUMEN'], ['Obra', 'Total'], ['LAS PALMAS', 7100]]), 'RESUMEN');
  XLSX.utils.book_append_sheet(workbook, sheet([['CONTRATOS'], ['Nombre', 'Entregado'], ['JUAN PÉREZ LÓPEZ', 'SÍ']]), 'CONTRATOS');

  return XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
}
