import { normalizeText } from './normalize.js';

/**
 * What a tab in one of Normis' files is.
 *
 * The spec says to ignore the summary tab and the contract lists. The real files carry more than
 * that: default names Excel left behind (`Hoja2`), stray lists, and the same site split across
 * `NAME`, `NAME (2)` and `NAME EXTRAS`.
 */
export type SheetKind = 'payroll' | 'summary' | 'contracts' | 'list' | 'unknown';

export interface SheetClassification {
  kind: SheetKind;
  /// The site these rows belong to, with the continuation and extras suffixes removed.
  siteName: string;
  /// `NAME (2)` and `NAME EXTRAS` continue the site named before them; they are not new sites.
  isContinuation: boolean;
  isExtras: boolean;
}

const SUMMARY = /^RESUMEN\b|^RESUMEN[\s.:-]*$/;
const CONTRACTS = /^CONTRATOS?\b/;
const LIST = /^LISTA\s*\d*$|^HOJA\s*\d+$|^SHEET\s*\d+$/;

/// `(2)`, `(3)`, … at the end: Excel's own name for "the same thing, continued".
const CONTINUATION = /\s*\(\s*\d+\s*\)\s*$/;
/// A tab of overtime and extras for the site named before it.
const EXTRAS = /\s+EXTRAS?\s*$/;

export function classifySheet(rawName: string): SheetClassification {
  const name = normalizeText(rawName);

  const isContinuation = CONTINUATION.test(name);
  const withoutContinuation = name.replace(CONTINUATION, '').trim();
  const isExtras = EXTRAS.test(withoutContinuation);
  const siteName = withoutContinuation.replace(EXTRAS, '').trim();

  let kind: SheetKind = 'payroll';
  if (SUMMARY.test(name)) kind = 'summary';
  else if (CONTRACTS.test(name)) kind = 'contracts';
  else if (LIST.test(name)) kind = 'list';

  return { kind, siteName, isContinuation, isExtras };
}

/// True for the tabs the spec tells us to leave alone.
export function isIgnoredByName(classification: SheetClassification): boolean {
  return (
    classification.kind === 'summary' ||
    classification.kind === 'contracts' ||
    classification.kind === 'list'
  );
}
