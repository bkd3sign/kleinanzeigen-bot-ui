/** HTTP status carried by an API error, or undefined for anything else (network errors, thrown strings). */
export function errorStatus(err: unknown): number | undefined {
  if (err instanceof Error && 'status' in err && typeof err.status === 'number') return err.status;
  return undefined;
}
