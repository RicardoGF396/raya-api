import type { ImportWarning } from './warnings.js';

/// One payroll row: a person, in a position, on a site, for the week.
export interface ParsedPayLine {
  /// The grouping key (accents and double spaces removed, upper case).
  workerKey: string;
  /// The spelling the file carries, which is what we store.
  fullName: string;
  position: string;
  siteName: string;
  /// Rows from an `EXTRAS` tab pay overtime, not a weekly wage (BR-02: wage + extras).
  isExtras: boolean;
  weeklyWageCents: number | null;
  dailyWageCents: number | null;
  /// Monday to Sunday (BR-01). `null` where the cell held something we could not read.
  days: Array<1 | 0.5 | 0 | null>;
  daysWorked: number | null;
  totalToPayCents: number | null;
  transportSupportCents: number | null;
  /// Where it came from, so a human can open the file and find the row.
  source: { file: string; sheet: string; row: number };
}

export interface ParsedSheet {
  sheetName: string;
  siteName: string;
  isExtras: boolean;
  skipped: boolean;
  skippedReason?: string;
  payLines: ParsedPayLine[];
}

export interface ParsedFile {
  fileName: string;
  supervisorName: string;
  sheets: ParsedSheet[];
  warnings: ImportWarning[];
}

/// One person across every file, which is how they are stored (BR-04).
export interface ImportWorker {
  workerKey: string;
  fullName: string;
  positions: Array<{
    position: string;
    siteName: string;
    weeklyWageCents: number | null;
    sources: Array<{ file: string; sheet: string; row: number }>;
  }>;
}

export interface ImportPreview {
  week: { startsOn: string; label: string };
  supervisors: string[];
  sites: Array<{ name: string; supervisorName: string; sheetCount: number }>;
  workers: ImportWorker[];
  counts: {
    files: number;
    sheetsRead: number;
    sheetsSkipped: number;
    sites: number;
    workers: number;
    payLines: number;
  };
  warnings: ImportWarning[];
  /// False when something must be fixed in the file before it can be written.
  canConfirm: boolean;
}
