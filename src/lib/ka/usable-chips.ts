// Browser-safe (type import only): the form, the toast and the generator ask the same question.
import type { KaSuggestionChips } from './suggestions';

/** The chips that can be clicked (end on a leaf or on a level the picker opens); grey ones are never shown. */
export function usableKaChips<T extends { id: string | null; level: string | null }>(suggestions: readonly T[]): T[] {
  return suggestions.filter((s) => s.id !== null || s.level !== null);
}

/** True when at least one chip can be clicked; grey chips do not count. */
export function hasUsableKaChips(ka: Pick<KaSuggestionChips, 'suggestions'> | null | undefined): boolean {
  return ka ? usableKaChips(ka.suggestions).length > 0 : false;
}
