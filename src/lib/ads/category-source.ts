// Texts that tell the user where a category came from and that it is being worked out.

import type { ResolveResult } from './resolve-category-attributes';

export const CATEGORY_SPINNER_TEXT = 'Kategorie wird bestimmt …';

const SOURCE_LABELS = {
  ai: 'von KI gewählt',
} as const;

/** „von KI gewählt“; null when the source is unknown. */
export function categorySourceLabel(source: ResolveResult['category_source']): string | null {
  return source ? SOURCE_LABELS[source] : null;
}

/** „Elektronik › Smartphones › Apple – von KI gewählt“; the bare name when the source is unknown, null without a name. */
export function categoryWithSource(name: string | null, source: ResolveResult['category_source']): string | null {
  const label = categorySourceLabel(source);
  return name && label ? `${name} – ${label}` : name;
}
