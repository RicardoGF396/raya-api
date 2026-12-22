import ExcelJS from 'exceljs';
import { BUSINESS_TIME_ZONE } from '../attendance/domain/cutoff.js';
import { getWeekReport } from './reports.service.js';

/**
 * The week as an Excel workbook (sprint 6): the general summary, the Resumen sheet of each
 * supervisor as Normis prints it today, and one tab per site. Every figure comes from the same
 * reports as the PDFs. Cents become pesos only here, at the edge, formatted as currency.
 */

const MONEY = '"$"#,##0.00';
const DAYS = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];
const AGREEMENT_STATUS = {
  pending: 'Pendiente',
  approved: 'Autorizado',
  rejected: 'Rechazado',
} as const;

const pesos = (cents: number) => cents / 100;

/// When the file was made, on Normis' clock.
const generatedAt = new Intl.DateTimeFormat('es-MX', {
  timeZone: BUSINESS_TIME_ZONE,
  dateStyle: 'long',
  timeStyle: 'short',
});

/// Excel allows 31 characters and forbids []:*?/\ in a sheet name; names must also be unique.
export function sheetName(name: string, taken: Set<string>): string {
  const clean =
    name
      .replace(/[[\]:*?/\\]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 31) || 'Hoja';
  let candidate = clean;
  for (let n = 2; taken.has(candidate.toLowerCase()); n += 1) {
    const suffix = ` (${n})`;
    candidate = clean.slice(0, 31 - suffix.length) + suffix;
  }
  taken.add(candidate.toLowerCase());
  return candidate;
}

function title(sheet: ExcelJS.Worksheet, text: string, subtitle: string) {
  sheet.addRow([text]).font = { bold: true, size: 14 };
  sheet.addRow([subtitle]).font = { italic: true, color: { argb: 'FF666666' } };
  sheet.addRow([]);
}

function headerRow(sheet: ExcelJS.Worksheet, values: string[]) {
  const row = sheet.addRow(values);
  row.font = { bold: true };
  row.eachCell((cell) => {
    cell.border = { bottom: { style: 'thin' } };
  });
  return row;
}

function totalRow(sheet: ExcelJS.Worksheet, values: Array<string | number | null>) {
  const row = sheet.addRow(values);
  row.font = { bold: true };
  row.eachCell((cell) => {
    cell.border = { top: { style: 'thin' } };
  });
  return row;
}

export async function buildWeekWorkbook(weekId: string, now = new Date()) {
  const summary = await getWeekReport(weekId, 'summary', now);
  const payroll = await getWeekReport(weekId, 'site-payroll', now);
  if (summary.type !== 'summary' || payroll.type !== 'site-payroll') throw new Error('unreachable');

  const stamp = `${summary.source === 'closure' ? 'Cerrada' : 'Preliminar'} · generado el ${generatedAt.format(now)}`;

  const weekLabel = `Semana del ${summary.week.startsOn} al ${summary.week.endsOn}`;
  const book = new ExcelJS.Workbook();
  book.creator = 'Raya';
  book.created = now;
  const taken = new Set<string>();

  // ---------------------------------------------------------------- general summary
  const general = book.addWorksheet(sheetName('Resumen general', taken));
  title(general, `Resumen general · ${weekLabel}`, stamp);
  headerRow(general, ['Residente', 'Total']);
  for (const group of summary.supervisors) {
    general.addRow([group.supervisorName ?? 'Sin residente', pesos(group.totalCents)]);
  }
  totalRow(general, ['Total', pesos(summary.totalCents)]);
  general.getColumn(1).width = 32;
  general.getColumn(2).width = 16;
  general.getColumn(2).numFmt = MONEY;

  // ---------------------------------------------------------------- one Resumen per supervisor
  for (const group of summary.supervisors) {
    const name = group.supervisorName ?? 'Sin residente';
    const sheet = book.addWorksheet(sheetName(`Resumen ${name}`, taken));
    title(sheet, `Resumen · ${name} · ${weekLabel}`, stamp);
    headerRow(sheet, ['Número', 'Obra', 'Total']);
    for (const site of group.sites)
      sheet.addRow([site.number, site.siteName ?? 'Ajustes sin obra', pesos(site.costCents)]);
    totalRow(sheet, [null, 'Total obras', pesos(group.sitesCents)]);

    if (group.agreements.length > 0) {
      sheet.addRow([]);
      headerRow(sheet, ['', 'Acuerdo', 'Monto', 'Estado', 'Para quién']);
      for (const agreement of group.agreements) {
        sheet.addRow([
          null,
          agreement.description,
          pesos(agreement.amountCents),
          AGREEMENT_STATUS[agreement.status],
          agreement.beneficiary ?? '',
        ]);
      }
      totalRow(sheet, [null, 'Acuerdos autorizados', pesos(group.approvedAgreementsCents)]);
    }
    sheet.addRow([]);
    totalRow(sheet, [null, 'TOTAL', pesos(group.totalCents)]).font = { bold: true, size: 12 };

    sheet.getColumn(1).width = 9;
    sheet.getColumn(2).width = 40;
    sheet.getColumn(3).width = 16;
    sheet.getColumn(3).numFmt = MONEY;
    sheet.getColumn(4).width = 12;
    sheet.getColumn(5).width = 24;
  }

  // ---------------------------------------------------------------- one tab per site
  for (const site of payroll.sites) {
    const name = site.siteName ?? 'Ajustes sin obra';
    const sheet = book.addWorksheet(sheetName(name, taken));
    title(
      sheet,
      `${name}${site.supervisorName ? ` · ${site.supervisorName}` : ''} · ${weekLabel}`,
      stamp,
    );
    headerRow(sheet, [
      'Persona',
      'Puesto',
      ...DAYS,
      'Días',
      'Sueldo semanal',
      'Sueldo',
      'Horas extra',
      'Conceptos',
      'Ajustes',
      'Total',
    ]);
    for (const row of site.rows) {
      sheet.addRow([
        row.workerName,
        row.position,
        ...row.days.map((value) => value ?? null),
        row.totalDays,
        row.weeklyWageCents === null ? 'Sin sueldo' : pesos(row.weeklyWageCents),
        pesos(row.wageCents),
        pesos(row.overtimeCents),
        pesos(row.payItemsCents),
        pesos(row.adjustmentsCents),
        pesos(row.totalCents),
      ]);
    }
    totalRow(sheet, [
      'Nómina',
      null,
      ...DAYS.map(() => null),
      null,
      null,
      null,
      null,
      null,
      null,
      pesos(site.payrollCents),
    ]);

    if (site.expenses.length > 0) {
      sheet.addRow([]);
      headerRow(sheet, ['Folio', 'Gasto', ...DAYS.map(() => ''), '', '', '', '', '', '', 'Monto']);
      for (const expense of site.expenses) {
        sheet.addRow([
          expense.referenceNumber,
          expense.description ?? expense.category,
          ...DAYS.map(() => null),
          null,
          null,
          null,
          null,
          null,
          null,
          pesos(expense.amountCents),
        ]);
      }
      totalRow(sheet, [
        'Gastos',
        null,
        ...DAYS.map(() => null),
        null,
        null,
        null,
        null,
        null,
        null,
        pesos(site.expensesCents),
      ]);
    }
    sheet.addRow([]);
    totalRow(sheet, [
      'TOTAL OBRA',
      null,
      ...DAYS.map(() => null),
      null,
      null,
      null,
      null,
      null,
      null,
      pesos(site.costCents),
    ]);

    sheet.getColumn(1).width = 30;
    sheet.getColumn(2).width = 16;
    for (let column = 3; column <= 9; column += 1) sheet.getColumn(column).width = 6;
    for (let column = 10; column <= 15; column += 1) {
      sheet.getColumn(column).width = 14;
      sheet.getColumn(column).numFmt = MONEY;
    }
  }

  const buffer = await book.xlsx.writeBuffer();
  return { buffer: Buffer.from(buffer), fileName: `raya-semana-${summary.week.startsOn}.xlsx` };
}
