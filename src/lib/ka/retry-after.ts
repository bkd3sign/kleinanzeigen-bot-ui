/** A Retry-After header (seconds) as a positive number; a missing, zero or unreadable one is null. */
export function parseRetryAfterSeconds(header: string | null): number | null {
  const seconds = Number(header);
  return Number.isFinite(seconds) && seconds > 0 ? seconds : null;
}
