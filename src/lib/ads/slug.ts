const GERMAN_TRANSLITERATION: Record<string, string> = { 'ä': 'ae', 'ö': 'oe', 'ü': 'ue', 'ß': 'ss' };

/**
 * File-system slug of an ad title: lower case, German umlauts spelled out, other accents dropped,
 * spaces as underscores. Titles without any Latin letter or digit (e.g. Cyrillic) give 'anzeige'.
 */
export function adSlug(title: string): string {
  const slug = title
    .toLowerCase()
    .replace(/[äöüß]/g, (c) => GERMAN_TRANSLITERATION[c])
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 60)
    .replace(/_+$/, '');
  return slug || 'anzeige';
}
