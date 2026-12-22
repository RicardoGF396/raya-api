import { describe, expect, it, vi } from 'vitest';
import ExcelJS from 'exceljs';

/// Sprint 6: the week's workbook. Reports are mocked with fictional data.

const week = {
  id: 'w',
  startsOn: '2026-12-21',
  endsOn: '2026-12-27',
  cutoffAt: '2026-12-25T18:00:00.000Z',
  status: 'open' as const,
  pastCutoff: true,
};
const header = {
  week,
  source: 'live' as const,
  closedAt: null,
  generatedAt: '2026-12-26T18:00:00.000Z',
};

const getWeekReport = vi.fn(async (_weekId: string, type: string) =>
  type === 'summary'
    ? {
        type,
        ...header,
        supervisors: [
          {
            supervisorId: 'sup-a',
            supervisorName: 'Residente A',
            sites: [{ number: 1, siteId: 's1', siteName: 'Obra Uno', costCents: 250_050 }],
            sitesCents: 250_050,
            agreements: [
              {
                agreementId: 'a1',
                supervisorId: 'sup-a',
                supervisorName: 'Residente A',
                description: 'Renta de andamio',
                beneficiary: null,
                amountCents: 80_000,
                status: 'approved',
              },
              {
                agreementId: 'a2',
                supervisorId: 'sup-a',
                supervisorName: 'Residente A',
                description: 'Comida',
                beneficiary: null,
                amountCents: 20_000,
                status: 'rejected',
              },
            ],
            approvedAgreementsCents: 80_000,
            totalCents: 330_050,
          },
        ],
        totalCents: 330_050,
      }
    : {
        type,
        ...header,
        dates: [],
        sites: [
          {
            siteId: 's1',
            siteName: 'Obra Uno: Norte/Sur',
            supervisorName: 'Residente A',
            rows: [
              {
                workerName: 'Juan Prueba',
                alias: null,
                position: 'Albañil',
                days: [1, 1, 1, 1, 1, 0.5],
                totalDays: 5.5,
                weeklyWageCents: 240_000,
                wageCents: 240_000,
                overtimeCents: 0,
                payItemsCents: -5_000,
                adjustmentsCents: 0,
                totalCents: 235_000,
              },
            ],
            expenses: [
              {
                referenceNumber: 'G-0001',
                category: 'fuel',
                description: 'Gasolina',
                amountCents: 15_050,
                paymentMethod: 'cash_reimbursement',
              },
            ],
            payrollCents: 235_000,
            expensesCents: 15_050,
            costCents: 250_050,
          },
        ],
      },
);
vi.mock('../src/modules/payroll/reports.service.js', () => ({ getWeekReport, REPORT_TYPES: [] }));

const { buildWeekWorkbook, sheetName } = await import('../src/modules/payroll/export.service.js');

describe('the week workbook', () => {
  it('has the general summary, a Resumen per supervisor and a tab per site', async () => {
    const { buffer, fileName } = await buildWeekWorkbook('w', new Date('2026-12-26T18:00:00Z'));
    expect(fileName).toBe('raya-semana-2026-12-21.xlsx');

    const book = new ExcelJS.Workbook();
    // exceljs types its load() for ArrayBuffer-backed buffers; Node’s Buffer is the same bytes.
    await book.xlsx.load(buffer as unknown as ExcelJS.Buffer);
    expect(book.worksheets.map((sheet) => sheet.name)).toEqual([
      'Resumen general',
      'Resumen Residente A',
      'Obra Uno Norte Sur',
    ]);

    const values = (name: string) =>
      book
        .getWorksheet(name)!
        .getSheetValues()
        .flatMap((row) =>
          Array.isArray(row) ? row.filter((v) => v !== null && v !== undefined) : [],
        );
    // The rejected agreement is listed but the total adds only the approved one (BR-14).
    expect(values('Resumen Residente A')).toEqual(
      expect.arrayContaining(['Comida', 'Rechazado', 'TOTAL', 3300.5]),
    );
    expect(values('Resumen general')).toEqual(expect.arrayContaining(['Residente A', 3300.5]));
    expect(values('Obra Uno Norte Sur')).toEqual(
      expect.arrayContaining(['Juan Prueba', 'G-0001', 'TOTAL OBRA', 2500.5]),
    );
    expect(String(values('Resumen general')[1])).toContain('Preliminar');
  });

  it('makes sheet names Excel accepts, and unique', () => {
    const taken = new Set<string>();
    expect(sheetName('Obra [Centro]: Fase 1/2', taken)).toBe('Obra Centro Fase 1 2');
    expect(sheetName('obra centro fase 1 2', taken)).toBe('obra centro fase 1 2 (2)');
    expect(sheetName('x'.repeat(40), taken)).toHaveLength(31);
  });
});
