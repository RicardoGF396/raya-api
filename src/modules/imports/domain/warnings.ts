/**
 * Everything the preview can tell a human to look at before anything is written.
 *
 * Five of these come from the spec. The rest were found in Normis' real files, where the shapes
 * the spec assumes do not always hold. The rule throughout: when the file is unclear, warn and
 * carry the row through for review — never guess a wage or drop a person in silence.
 */
export const WARNING_CODES = [
  // From the spec.
  'worker_in_multiple_sites',
  'worker_with_multiple_positions',
  'wage_differs_between_sheets',
  'rows_below_total',
  'week_mismatch',
  // Found in the real files.
  'wage_column_ambiguous',
  'wage_breaks_br02',
  'sheet_skipped_but_looks_like_payroll',
  'sheet_without_header',
  'malformed_header_label',
  'missing_wage',
  'invalid_day_value',
  'day_total_exceeds_week',
  'no_payroll_found',
] as const;

export type WarningCode = (typeof WARNING_CODES)[number];

/**
 * `blocking` is reserved for a file we cannot write at all. Everything else is `review`: the
 * preview is handed back to a person, who corrects it before confirming, so a wage we are unsure
 * about is a question — not a reason to refuse the other three hundred rows.
 */
export type WarningSeverity = 'blocking' | 'review';

export interface ImportWarning {
  code: WarningCode;
  /// `blocking` means the row cannot be written as it stands; `review` means a human should look.
  severity: WarningSeverity;
  /// Spanish, because a person reads this in the preview.
  message: string;
  file?: string;
  sheet?: string;
  /// One-based, so it matches what Excel shows.
  row?: number;
  worker?: string;
}

const SEVERITY: Record<WarningCode, WarningSeverity> = {
  worker_in_multiple_sites: 'review',
  worker_with_multiple_positions: 'review',
  wage_differs_between_sheets: 'review',
  rows_below_total: 'review',
  week_mismatch: 'review',
  wage_column_ambiguous: 'review',
  wage_breaks_br02: 'review',
  sheet_skipped_but_looks_like_payroll: 'review',
  sheet_without_header: 'review',
  malformed_header_label: 'review',
  missing_wage: 'review',
  invalid_day_value: 'review',
  day_total_exceeds_week: 'review',
  no_payroll_found: 'blocking',
};

export function warn(
  code: WarningCode,
  message: string,
  context: Omit<ImportWarning, 'code' | 'severity' | 'message'> = {},
): ImportWarning {
  return { code, severity: SEVERITY[code], message, ...context };
}

export function hasBlocking(warnings: ImportWarning[]): boolean {
  return warnings.some((warning) => warning.severity === 'blocking');
}
