/**
 * Where one site's week stands, from the same matrix its grid shows, so the list of sites and the
 * grid never disagree. Pure: the service feeds it the matrix rows and the review.
 */

export type SiteProgressStatus = 'reviewed' | 'issues' | 'unreviewed';

export interface ProgressCell {
  punchIn: unknown;
  punchOut: unknown;
  conflict: boolean;
}

export interface ProgressRow {
  active: boolean;
  weeklyWageCents: number | null;
  cells: ProgressCell[];
}

export interface SiteIssues {
  people: number;
  /// Signed in, not out yet (BR-18).
  openPunches: number;
  /// Signed in and out where the day would pass 1 between sites (BR-03).
  conflicts: number;
  /// Active people with no wage in force: they block the close (BR-06).
  missingWage: number;
}

export function siteIssues(rows: readonly ProgressRow[]): SiteIssues {
  const cells = rows.flatMap((row) => row.cells);
  return {
    people: rows.length,
    openPunches: cells.filter((cell) => cell.punchIn !== null && cell.punchOut === null).length,
    conflicts: cells.filter((cell) => cell.conflict).length,
    missingWage: rows.filter((row) => row.active && row.weeklyWageCents === null).length,
  };
}

/**
 * A review counts only while nothing in the site's week changed after it: a day saved or a
 * signature taken later puts the site back on the list. Open issues come first, reviewed or not,
 * because they are what still has to be done.
 */
export function siteStatus(
  issues: SiteIssues,
  reviewedAt: Date | null,
  lastChangeAt: Date | null,
): { status: SiteProgressStatus; reviewCurrent: boolean } {
  const reviewCurrent =
    reviewedAt !== null &&
    (lastChangeAt === null || lastChangeAt.getTime() <= reviewedAt.getTime());
  const open = issues.openPunches + issues.conflicts + issues.missingWage;
  if (open > 0) return { status: 'issues', reviewCurrent };
  return { status: reviewCurrent ? 'reviewed' : 'unreviewed', reviewCurrent };
}
