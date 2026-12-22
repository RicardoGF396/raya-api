/// Sprint 3B (supuesto): requests a capture link may make per minute. Ten people in and out with a
/// refresh between each is well under thirty; sixty leaves room for a bad signal and retries.
export const REQUESTS_PER_MINUTE = 60;

const WINDOW_MS = 60_000;

/// The fixed one-minute window an instant falls in.
export function rateWindowStart(now: Date): Date {
  return new Date(Math.floor(now.getTime() / WINDOW_MS) * WINDOW_MS);
}

/// Seconds until the window that `now` falls in ends, for the Retry-After header.
export function secondsToNextWindow(now: Date): number {
  return Math.max(
    1,
    Math.ceil((rateWindowStart(now).getTime() + WINDOW_MS - now.getTime()) / 1000),
  );
}
