// Where an ad no longer fits the category catalog: category gone, attribute or value gone, required field empty, Versand in a category without it.
// Templates are partial, so they never get `required-missing` or `shipping-not-offered`.
// Pure and catalog-based (server list/templates routes, browser forms and run dialog); never changes the ad.

import type { Catalog, CatalogIssue } from '@/types/catalog';
import {
  DERIVED_ATTRIBUTES,
  getLabel,
  optionMatches,
  resolveAttributes,
  shortKey,
  visibleAttributes,
  type ResolvedAttribute,
} from './category-attributes';
import { requiredMissing, valuesByShortKey, type CheckedAd } from './attribute-checks';
import { leafIds } from './category-steps';
import { getCategoryRules, hiddenShippingNotice } from './category-rules';

const leafSets = new WeakMap<Catalog, Set<string>>();

function leavesOf(catalog: Catalog): Set<string> {
  let leaves = leafSets.get(catalog);
  if (!leaves) {
    leaves = new Set(leafIds(catalog.categories));
    leafSets.set(catalog, leaves);
  }
  return leaves;
}

// IDs start with a digit (`210/216/bmw/3er`) and may hold spaces or plus signs (`210/216/nissan/qashqai+2`).
// Anything else is a category NAME the bot resolves itself from its built-in list and the config's `categories:`;
// the app has no such list, so names are never judged. An exact catalog key is always an ID.
const ID_SHAPED = /^\d+(?:\/[^/]+)*$/;

/** Whether a stored category value looks like an ID (not a name the bot resolves itself). */
export function isCategoryId(value: string): boolean {
  return ID_SHAPED.test(value);
}

function valueIssues(attrs: ResolvedAttribute[], values: Record<string, string>): CatalogIssue[] {
  const issues: CatalogIssue[] = [];
  const check = (key: string, options: { value: string; text: string }[] | undefined, label: string) => {
    const value = values[shortKey(key)];
    if (value === undefined || !options?.length) return;
    if (!optionMatches(key, options, value)) issues.push({ kind: 'value-gone', key: shortKey(key), value, label });
  };
  for (const attr of visibleAttributes(attrs, values)) {
    if (attr.type === 'select') check(attr.key, attr.options, attr.label);
    if (attr.type === 'month-year') {
      check(attr.key, attr.options, attr.partLabels?.month ?? attr.label);
      if (attr.yearKey) check(attr.yearKey, attr.yearOptions, attr.partLabels?.year ?? attr.label);
    }
  }
  return issues;
}

/**
 * Everything about the ad the catalog no longer knows or still wants. An unknown ID is the only issue reported; a category that needs
 * one more level is flagged and its attributes are still checked. Category names (not ID-shaped) are skipped.
 * `template`: templates are partial, so they never get `required-missing` or `shipping-not-offered`.
 */
export function catalogIssues(ad: CheckedAd, catalog: Catalog, options: { template?: boolean } = {}): CatalogIssue[] {
  const category = typeof ad.category === 'string' ? ad.category.trim() : '';
  if (!category || (!catalog.categories[category] && !isCategoryId(category))) return [];
  const entry = catalog.categories[category];
  if (!entry) return [{ kind: 'category-missing' }];

  const issues: CatalogIssue[] = leavesOf(catalog).has(category) ? [] : [{ kind: 'category-not-leaf' }];
  const attrs = resolveAttributes(entry, catalog.shared_attributes, category);
  const values = valuesByShortKey(ad.special_attributes);
  const known = new Set<string>();
  for (const a of attrs) {
    known.add(shortKey(a.key));
    if (a.yearKey) known.add(shortKey(a.yearKey));
  }
  for (const key of Object.keys(values)) {
    if (!known.has(key) && !(key in DERIVED_ATTRIBUTES)) issues.push({ kind: 'attribute-gone', key, label: getLabel(key) });
  }
  issues.push(...valueIssues(attrs, values));
  if (!options.template) {
    for (const attr of requiredMissing(ad, catalog)) {
      if (shortKey(attr.key) in DERIVED_ATTRIBUTES) continue;
      issues.push({ kind: 'required-missing', key: shortKey(attr.key), label: attr.label });
    }
  }
  const shipping = options.template ? null : hiddenShippingNotice(getCategoryRules(catalog, category), ad.shipping_type, ad.shipping_options);
  if (shipping) issues.push({ kind: 'shipping-not-offered', message: shipping });
  return issues;
}

/** Issues that make Kleinanzeigen likely to reject the ad because it no longer fits the catalog (not an empty required field, not Versand in a category without it). */
export const isOutdatedIssue = (issue: CatalogIssue): boolean => issue.kind !== 'required-missing' && issue.kind !== 'shipping-not-offered';

interface WithIssues {
  catalog_issues?: CatalogIssue[];
}

/** Status "Veraltet": category, attribute or value gone. */
export function isOutdated(ad: WithIssues): boolean {
  return !!ad.catalog_issues?.some(isOutdatedIssue);
}

/** Status "Unvollständig": a required field is empty or Versand is set in a category without it, and nothing is outdated (outdated wins). */
export function isIncomplete(ad: WithIssues): boolean {
  return !isOutdated(ad) && !!ad.catalog_issues?.some((i) => !isOutdatedIssue(i));
}

/** One line per issue, as the run dialog lists them. */
export function issueReason(issue: CatalogIssue): string {
  switch (issue.kind) {
    case 'category-missing': return 'Kategorie gibt es nicht mehr – bitte neu wählen';
    case 'category-not-leaf': return 'Kategorie braucht noch eine Ebene – bitte neu wählen';
    case 'attribute-gone': return `Feld ‚${issue.label ?? issue.key}‘ gibt es nicht mehr`;
    case 'value-gone': return `Wert ‚${issue.value}‘ wird nicht mehr angeboten`;
    case 'required-missing': return `Pflichtfeld ‚${issue.label ?? issue.key}‘ fehlt`;
    case 'shipping-not-offered': return issue.message ?? 'In dieser Kategorie gibt es bei Kleinanzeigen keinen Versand';
  }
}

/** Notice at the category field of the form; null when the category is fine. */
export function categoryNotice(issues: CatalogIssue[]): string | null {
  if (issues.some((i) => i.kind === 'category-missing')) return 'Diese Kategorie gibt es bei Kleinanzeigen nicht mehr. Bitte neu wählen.';
  if (issues.some((i) => i.kind === 'category-not-leaf')) return 'Diese Kategorie braucht bei Kleinanzeigen noch eine weitere Ebene. Bitte neu wählen.';
  return null;
}

/** Notices of the form: attributes gone from the category (listed) and values gone from a field (by short key). */
export function attributeNotices(issues: CatalogIssue[]): { gone: string[]; values: Record<string, string> } {
  const gone: string[] = [];
  const values: Record<string, string> = {};
  for (const issue of issues) {
    if (issue.kind === 'attribute-gone') gone.push(`‚${issue.label ?? issue.key}‘ gibt es in dieser Kategorie nicht mehr und wird beim Speichern entfernt.`);
    if (issue.kind === 'value-gone' && issue.key) values[issue.key] = `‚${issue.value}‘ wird nicht mehr angeboten.`;
  }
  return { gone, values };
}
