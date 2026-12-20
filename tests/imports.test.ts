import { describe, expect, it } from 'vitest';
import { buildFixtureWorkbook } from './fixtures/build-workbook.js';
import { parseWorkbook } from '../src/modules/imports/domain/parse-workbook.js';
import { buildPreview } from '../src/modules/imports/domain/build-preview.js';
import { normalizeText, toCents, toDayValue, workerKey } from '../src/modules/imports/domain/normalize.js';
import { classifySheet } from '../src/modules/imports/domain/sheet-classifier.js';
import { mondayOf, readWeekFromTitle } from '../src/modules/imports/domain/week.js';
import type { ImportPreview } from '../src/modules/imports/domain/types.js';

const WEEK = '2026-12-14';

function preview(): ImportPreview {
  const parsed = parseWorkbook(buildFixtureWorkbook(), {
    fileName: 'nomina-ficticia.xlsx',
    supervisorName: 'RESIDENTE DE PRUEBA',
    expectedWeekStart: WEEK,
  });
  return buildPreview([parsed], WEEK);
}

function codes(result: ImportPreview): string[] {
  return result.warnings.map((warning) => warning.code);
}

describe('normalize', () => {
  it('groups the same person written in different ways', () => {
    // The spec's rule: accents dropped, double spaces collapsed, upper case.
    expect(workerKey('Juan  Pérez López')).toBe(workerKey('JUAN PEREZ  LOPEZ'));
    expect(workerKey('José Castro.')).toBe('JOSE CASTRO');
  });

  it('keeps different people apart', () => {
    expect(workerKey('Juan Pérez López')).not.toBe(workerKey('Juan Pérez Loera'));
  });

  it('reads money as whole cents (BR-15)', () => {
    expect(toCents(2600)).toBe(260000);
    expect(toCents('$2,600.50')).toBe(260050);
    expect(toCents(472.7272727272727)).toBe(47273);
    expect(toCents('')).toBeNull();
  });

  it('accepts only 1, 0.5 and 0 as a day (BR-03)', () => {
    expect(toDayValue(1)).toBe(1);
    expect(toDayValue(0.5)).toBe(0.5);
    expect(toDayValue(null)).toBe(0);
    // Anything else is a question for a human, not a number to round.
    expect(toDayValue(2)).toBeNull();
    expect(toDayValue('x')).toBeNull();
  });

  it('strips accents and collapses spaces', () => {
    expect(normalizeText('  Plaza   Lagos ')).toBe('PLAZA LAGOS');
  });
});

describe('sheet classification', () => {
  it('ignores the summary and the contract lists', () => {
    expect(classifySheet('RESUMEN ').kind).toBe('summary');
    expect(classifySheet('RESUMEN--').kind).toBe('summary');
    expect(classifySheet('CONTRATOS').kind).toBe('contracts');
    expect(classifySheet('Hoja2').kind).toBe('list');
    expect(classifySheet('LISTA1').kind).toBe('list');
  });

  it('treats (2) and EXTRAS as the same site, not new ones', () => {
    expect(classifySheet('LAS PALMAS (2)').siteName).toBe('LAS PALMAS');
    expect(classifySheet('LAS PALMAS EXTRAS').siteName).toBe('LAS PALMAS');
    expect(classifySheet('LAS PALMAS EXTRAS').isExtras).toBe(true);
    expect(classifySheet('LAS PALMAS').isExtras).toBe(false);
  });
});

describe('week', () => {
  it('reads the week from the title row', () => {
    expect(readWeekFromTitle('SEMANA DEL 14 DE DICIEMBRE AL 20 DE DICIEMBRE DEL 2026', 2026)).toBe('2026-12-14');
  });

  it('says nothing when there is no title to read', () => {
    expect(readWeekFromTitle('Dirección.', 2026)).toBeNull();
  });

  it('gives the Monday of the week (BR-01)', () => {
    expect(mondayOf('2026-12-17')).toBe('2026-12-14');
    expect(mondayOf('2026-12-20')).toBe('2026-12-14'); // Sunday still belongs to its Monday.
    expect(mondayOf('2026-12-14')).toBe('2026-12-14');
  });
});

describe('parsing a workbook', () => {
  it('reads the people and leaves the ignored tabs alone', () => {
    const result = preview();
    expect(result.counts.sheetsSkipped).toBeGreaterThanOrEqual(2);
    expect(result.workers.map((worker) => worker.fullName)).toContain('JUAN PÉREZ LÓPEZ');
  });

  it('stores a person once even when the file spells them differently (BR-04)', () => {
    const result = preview();
    const juan = result.workers.filter((worker) => worker.workerKey === workerKey('JUAN PEREZ LOPEZ'));
    expect(juan).toHaveLength(1);
    expect(juan[0]!.positions.map((position) => position.position).sort()).toEqual(['AYUDANTE', 'VELADOR']);
    expect(codes(result)).toContain('worker_with_multiple_positions');
  });

  it('picks the weekly wage, not one of the other columns titled "Sueldo"', () => {
    const result = preview();
    const juan = result.workers.find((worker) => worker.workerKey === workerKey('JUAN PEREZ LOPEZ'));
    const helper = juan!.positions.find((position) => position.position === 'AYUDANTE');
    // 2600 pesos a week, beside a Sueldo/Unidad of 325 and a Sueldo Diario of 472.73.
    expect(helper!.weeklyWageCents).toBe(260000);
  });

  it('does not read expense rows as people', () => {
    const result = preview();
    const names = result.workers.map((worker) => worker.fullName);
    expect(names).not.toContain('1 PIPA DE AGUA');
    expect(names).not.toContain('MATERIAL ELÉCTRICO');
  });

  it('warns about people typed in below the total', () => {
    const result = preview();
    const warning = result.warnings.find((item) => item.code === 'rows_below_total');
    expect(warning?.message).toContain('LUIS TORRES');
  });

  it('warns when a tab claims another week', () => {
    const result = preview();
    const warning = result.warnings.find((item) => item.code === 'week_mismatch');
    expect(warning?.sheet).toBe('Modificada 1');
    expect(warning?.message).toContain('2026-12-07');
  });

  it('reports a payroll tab with no header instead of dropping it', () => {
    const result = preview();
    const warning = result.warnings.find((item) => item.code === 'sheet_without_header');
    expect(warning?.sheet).toBe('Herreros');
    expect(warning?.message).toContain('No se importó');
  });

  it('takes no wage from an extras tab, and says who is left without one', () => {
    const result = preview();
    const sofia = result.workers.find((worker) => worker.fullName === 'SOFÍA NAVARRO');
    expect(sofia?.positions[0]?.weeklyWageCents).toBeNull();
    expect(codes(result)).toContain('missing_wage');
  });

  it('flags a wage that differs between tabs and proposes the commonest', () => {
    const result = preview();
    const warning = result.warnings.find((item) => item.code === 'wage_differs_between_sheets');
    expect(warning?.message).toContain('MAR');
    expect(warning?.severity).toBe('review');
  });

  it('notices somebody working on more than one site (BR-05)', () => {
    const result = preview();
    expect(codes(result)).toContain('worker_in_multiple_sites');
  });

  it('can still be confirmed: these warnings are for review, not refusal', () => {
    expect(preview().canConfirm).toBe(true);
  });

  it('refuses a workbook with no payroll at all', () => {
    const parsed = parseWorkbook(buildFixtureWorkbook(), {
      fileName: 'vacio.xlsx',
      supervisorName: 'X',
      expectedWeekStart: WEEK,
    });
    const empty = buildPreview([{ ...parsed, sheets: [] }], WEEK);
    expect(empty.canConfirm).toBe(false);
    expect(codes(empty)).toContain('no_payroll_found');
  });
});

describe('the import endpoints', () => {
  it('are closed without a session', async () => {
    const { default: request } = await import('supertest');
    const { app } = await import('../src/app.js');

    const preview = await request(app).post('/api/v1/imports/excel');
    expect(preview.status).toBe(401);

    const confirm = await request(app).post('/api/v1/imports/confirm').send({});
    expect(confirm.status).toBe(401);
  });

  it('are in the OpenAPI document, so /api/docs stays current', async () => {
    const { buildOpenApiDocument } = await import('../src/core/openapi.js');
    const document = buildOpenApiDocument();

    expect(document.paths?.['/api/v1/imports/excel']?.post).toBeDefined();
    expect(document.paths?.['/api/v1/imports/confirm']?.post).toBeDefined();
  });
});
