// react-hook-form `setValueAs` parsers for optional number inputs: an empty input yields
// NaN with `valueAsNumber`, which the schema rejects instead of treating it as "not set".

/** Empty or non-numeric input → null (field cleared, the bot default applies). */
export function optionalNumber(value: unknown): number | null {
  if (value === null || value === undefined || (typeof value === 'string' && value.trim() === '')) return null;
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isNaN(n) ? null : n;
}

/** Empty or non-numeric input → 0, for counters whose empty state means "no delay". */
export function numberOrZero(value: unknown): number {
  return optionalNumber(value) ?? 0;
}
