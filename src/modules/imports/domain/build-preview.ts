import { normalizeText } from './normalize.js';
import { hasBlocking, warn, type ImportWarning } from './warnings.js';
import type { ImportPreview, ImportWorker, ParsedFile, ParsedPayLine } from './types.js';

/**
 * Turns what we read out of the files into the one thing a human reviews before anything is
 * written: every person once (BR-04), every site with its supervisor, and the list of what looks
 * wrong.
 */

interface PositionAccumulator {
  position: string;
  sites: Map<string, number>;
  wages: Map<number, Array<ParsedPayLine['source']>>;
  sources: Array<ParsedPayLine['source']>;
}

interface WorkerAccumulator {
  workerKey: string;
  /// The longest spelling we saw wins: in these files the short ones are abbreviations.
  fullName: string;
  positions: Map<string, PositionAccumulator>;
  sites: Set<string>;
}

export function buildPreview(files: ParsedFile[], expectedWeekStart: string): ImportPreview {
  const warnings: ImportWarning[] = files.flatMap((file) => file.warnings);
  const workers = new Map<string, WorkerAccumulator>();
  const sites = new Map<string, { name: string; supervisorName: string; sheetCount: number }>();
  const supervisors = new Set<string>();

  let sheetsRead = 0;
  let sheetsSkipped = 0;
  let payLineCount = 0;

  for (const file of files) {
    supervisors.add(file.supervisorName);

    for (const sheet of file.sheets) {
      if (sheet.skipped) {
        sheetsSkipped += 1;
        continue;
      }
      sheetsRead += 1;

      if (sheet.payLines.length > 0) {
        const existing = sites.get(sheet.siteName);
        if (existing) existing.sheetCount += 1;
        else sites.set(sheet.siteName, { name: sheet.siteName, supervisorName: file.supervisorName, sheetCount: 1 });
      }

      for (const payLine of sheet.payLines) {
        payLineCount += 1;

        let worker = workers.get(payLine.workerKey);
        if (!worker) {
          worker = { workerKey: payLine.workerKey, fullName: payLine.fullName, positions: new Map(), sites: new Set() };
          workers.set(payLine.workerKey, worker);
        }
        if (payLine.fullName.length > worker.fullName.length) worker.fullName = payLine.fullName;
        worker.sites.add(payLine.siteName);

        const positionKey = normalizeText(payLine.position);
        let position = worker.positions.get(positionKey);
        if (!position) {
          position = { position: payLine.position, sites: new Map(), wages: new Map(), sources: [] };
          worker.positions.set(positionKey, position);
        }
        position.sources.push(payLine.source);
        position.sites.set(payLine.siteName, (position.sites.get(payLine.siteName) ?? 0) + 1);
        // Extras rows carry no weekly wage, so they never take part in deciding one.
        if (!payLine.isExtras && payLine.weeklyWageCents !== null) {
          const sources = position.wages.get(payLine.weeklyWageCents) ?? [];
          sources.push(payLine.source);
          position.wages.set(payLine.weeklyWageCents, sources);
        }
      }
    }
  }

  const previewWorkers: ImportWorker[] = [];

  for (const worker of workers.values()) {
    // BR-05: the same person on several sites is normal — their days are charged to the site
    // where they stood. It is still worth a look, because it is also what a typo looks like.
    if (worker.sites.size > 1) {
      warnings.push(
        warn(
          'worker_in_multiple_sites',
          `${worker.fullName} aparece en ${worker.sites.size} obras: ${[...worker.sites].join(', ')}.`,
          { worker: worker.fullName },
        ),
      );
    }

    // BR-04: several paid positions are allowed, each with its own pay line and its own wage.
    if (worker.positions.size > 1) {
      warnings.push(
        warn(
          'worker_with_multiple_positions',
          `${worker.fullName} tiene ${worker.positions.size} puestos: ` +
            `${[...worker.positions.values()].map((position) => position.position || '(sin puesto)').join(', ')}. ` +
            'Se guarda como una persona con varias líneas de pago.',
          { worker: worker.fullName },
        ),
      );
    }

    const positions = [...worker.positions.values()].map((position) => {
      const wages = [...position.wages.keys()];

      if (wages.length > 1) {
        const detail = [...position.wages.entries()]
          .map(([cents, sources]) => `${(cents / 100).toFixed(2)} en ${sources.map((s) => s.sheet).join(', ')}`)
          .join(' | ');
        warnings.push(
          warn(
            'wage_differs_between_sheets',
            `${worker.fullName} (${position.position || 'sin puesto'}) trae sueldos distintos: ${detail}. ` +
              'Proponemos el que más se repite; corrígelo en la vista previa si no es el correcto.',
            { worker: worker.fullName },
          ),
        );
      }

      // The site a pay line belongs to is the one it appears in most often (BR-05: it can move).
      const homeSite = [...position.sites.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? '';

      // With several candidates we propose the one that appears on most sheets, and say so. The
      // person reviewing the preview has the last word, because what they confirm is what we write.
      const mostFrequentWage =
        [...position.wages.entries()].sort((a, b) => b[1].length - a[1].length)[0]?.[0] ?? null;

      return {
        position: position.position,
        siteName: homeSite,
        weeklyWageCents: mostFrequentWage,
        sources: position.sources,
      };
    });

    // Somebody who only ever appears on an extras tab has no weekly wage anywhere in the files.
    if (positions.every((position) => position.weeklyWageCents === null)) {
      warnings.push(
        warn(
          'missing_wage',
          `${worker.fullName} no trae sueldo semanal en ningún archivo; solo aparece en horas extra.`,
          { worker: worker.fullName },
        ),
      );
    }

    previewWorkers.push({ workerKey: worker.workerKey, fullName: worker.fullName, positions });
  }

  if (payLineCount === 0) {
    warnings.push(warn('no_payroll_found', 'No encontramos ninguna fila de nómina en los archivos.'));
  }

  previewWorkers.sort((a, b) => a.fullName.localeCompare(b.fullName, 'es-MX'));

  return {
    week: { startsOn: expectedWeekStart, label: `Semana del ${expectedWeekStart}` },
    supervisors: [...supervisors].sort((a, b) => a.localeCompare(b, 'es-MX')),
    sites: [...sites.values()].sort((a, b) => a.name.localeCompare(b.name, 'es-MX')),
    workers: previewWorkers,
    counts: {
      files: files.length,
      sheetsRead,
      sheetsSkipped,
      sites: sites.size,
      workers: previewWorkers.length,
      payLines: payLineCount,
    },
    warnings,
    canConfirm: !hasBlocking(warnings),
  };
}
