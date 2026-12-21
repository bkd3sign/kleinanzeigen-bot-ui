/** Shown (as a toast) when a save lost against a change made on another device. */
export const STALE_REVISION_TEXT = 'Wurde auf einem anderen Gerät geändert';

/** Whether an API error is the answer to a save carrying an outdated revision. */
export function isStaleRevision(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'status' in error && error.status === 409;
}
