/** Readable label of a category value the bot reports (nintendo_switch_1 → Nintendo Switch 1). */
export function humanizeCategoryValue(id: string): string {
  return id.split('_').filter(Boolean).map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
}

/**
 * Display text of a category path. Paths the catalog does not know yet (a level Kleinanzeigen added
 * later) show their longest known parent plus the readable rest; `null` when no parent is known.
 */
export function categoryLabel(path: string, nameOf: (id: string) => string | undefined): string | null {
  const known = nameOf(path);
  if (known) return known;
  const parts = path.split('/');
  for (let i = parts.length - 1; i > 0; i--) {
    const parent = nameOf(parts.slice(0, i).join('/'));
    if (parent) return [parent, ...parts.slice(i).map(humanizeCategoryValue)].join(' > ');
  }
  return null;
}
