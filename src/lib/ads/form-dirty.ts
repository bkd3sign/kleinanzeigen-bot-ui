/**
 * Which fields of the ad form hold a real change. react-hook-form's own `isDirty` also counts a field whose
 * default is `undefined` and whose input holds `''` (or a number the user typed as text), so it flags a form
 * nobody touched and makes `dirtyFields` list unrelated fields next to the one that changed.
 */

/** Blank leaves (undefined, null, '', NaN from an empty number input) mean "not set"; objects drop blank members; other leaves compare as text. */
function normalize(value: unknown): unknown {
  if (value === undefined || value === null || value === '' || (typeof value === 'number' && Number.isNaN(value))) return undefined;
  if (Array.isArray(value)) return value.map((v) => normalize(v) ?? '');
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, member] of Object.entries(value as Record<string, unknown>)) {
      const normalized = normalize(member);
      if (normalized !== undefined) out[key] = normalized;
    }
    return Object.keys(out).length > 0 ? out : undefined;
  }
  return String(value);
}

function sameValue(a: unknown, b: unknown): boolean {
  return JSON.stringify(normalize(a)) === JSON.stringify(normalize(b));
}

/** Top-level form fields RHF marks dirty whose current value really differs from the default. */
export function changedFields(
  defaults: Record<string, unknown> | undefined,
  values: Record<string, unknown>,
  dirtyFields: Record<string, unknown>,
): string[] {
  return Object.keys(dirtyFields).filter((key) => !sameValue(defaults?.[key], values[key]));
}
