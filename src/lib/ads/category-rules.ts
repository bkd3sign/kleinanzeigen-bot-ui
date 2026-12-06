import type { Catalog, CategoryRules } from '@/types/catalog';
import type { ShippingSizeId } from '@/lib/shipping';

// What a category's rule set (catalog `category_rules`) changes in the ad form. A category without rules
// (null: top level, unknown id, older catalog file) behaves as before: price shown, both ad types,
// all price types, all package sizes.

const PACKAGE_SIZE_GROUPS: Record<string, ShippingSizeId> = { SMALL: 'S', MEDIUM: 'M', LARGE: 'L' };

/** Rule set of the category, or of its nearest ancestor that links one. */
export function getCategoryRules(catalog: Catalog, categoryId: string): CategoryRules | null {
  let id = categoryId;
  while (id) {
    const key = catalog.categories[id]?.rules;
    if (key) return catalog.category_rules?.[key] ?? null;
    const cut = id.lastIndexOf('/');
    id = cut < 0 ? '' : id.slice(0, cut);
  }
  return null;
}

export function isPriceShown(rules: CategoryRules | null): boolean {
  return rules?.priceConfig.enabled ?? true;
}

export function priceLabel(rules: CategoryRules | null): string {
  return `${rules?.priceConfig.label || 'Preis'} (EUR)`;
}

/** The price types the rule set allows, in the order of `all`, named as the rule set names them („VB“). */
export function priceTypeOptions<T extends { value: string; label?: string }>(rules: CategoryRules | null, all: T[]): (T & { label: string })[] {
  const allowed = rules?.priceConfig.priceTypeOptions;
  const withLabel = (o: T, label: string | undefined) => ({ ...o, label: label ?? o.label ?? o.value });
  if (!allowed?.length) return all.map((o) => withLabel(o, undefined));
  return all.flatMap((o) => {
    const hit = allowed.find((a) => a.value === o.value);
    return hit ? [withLabel(o, hit.text)] : [];
  });
}

export function isWantedAllowed(rules: CategoryRules | null): boolean {
  return !rules?.adTypeOfferOnly;
}

/** Size group a new ad in this category starts with, null without a suggestion. */
export function packageSizeGroup(rules: CategoryRules | null): ShippingSizeId | null {
  return (rules?.packageSize && PACKAGE_SIZE_GROUPS[rules.packageSize]) || null;
}

/** A wanted ad only has a shipping type: no package sizes and no direct buy. */
export function showsPackageSizes(type: 'OFFER' | 'WANTED' | null | undefined): boolean {
  return type !== 'WANTED';
}

/** Kleinanzeigen offers no Versand in this category: the form has no shipping field at all. */
export function isShippingShown(rules: CategoryRules | null): boolean {
  return rules?.shippable !== false;
}

/** Kleinanzeigen offers no „Direkt kaufen“ in this category: the form has no direct-buy switch. */
export function isBuyNowShown(rules: CategoryRules | null): boolean {
  return rules?.eligibleForBuyNow !== false;
}

/** What an ad stores in a category without „Direkt kaufen“. Null when it is offered or already off. */
export function hiddenBuyNowFields(rules: CategoryRules | null, sellDirectly: unknown): { sell_directly: false } | null {
  return !isBuyNowShown(rules) && sellDirectly === true ? { sell_directly: false } : null;
}

/** Notice for an ad with „Direkt verkaufen“ on in a category without it: saving switches it off. */
export function hiddenBuyNowNotice(rules: CategoryRules | null, sellDirectly: unknown): string | null {
  return hiddenBuyNowFields(rules, sellDirectly)
    ? 'In dieser Kategorie gibt es bei Kleinanzeigen kein „Direkt kaufen“. Beim Speichern wird „Direkt verkaufen“ ausgeschaltet.'
    : null;
}

/** What a wanted ad becomes in an offer-only category. Null when the ad fits. */
export function hiddenWantedFields(rules: CategoryRules | null, type: unknown): { type: 'OFFER' } | null {
  return !isWantedAllowed(rules) && type === 'WANTED' ? { type: 'OFFER' } : null;
}

/** Notice for a wanted ad in an offer-only category: saving makes it an offer. */
export function hiddenWantedNotice(rules: CategoryRules | null, type: unknown): string | null {
  return hiddenWantedFields(rules, type)
    ? 'In dieser Kategorie sind bei Kleinanzeigen nur Angebote möglich. Beim Speichern wird aus „Ich suche“ „Ich biete“.'
    : null;
}

export interface RuleError {
  field: 'contact_street' | 'contact_zipcode';
  message: string;
}

/** Real-estate categories need the full address; the config defaults count, the bot merges them. */
export function categoryRuleErrors(
  rules: CategoryRules | null,
  contact: { contact_street?: string | null; contact_zipcode?: string | null },
  defaults: { street?: string | null; zipcode?: string | null } = {},
): RuleError[] {
  if (!rules?.eligibleForRealEstateAddress) return [];
  const errors: RuleError[] = [];
  if (!(contact.contact_street || defaults.street)?.trim()) {
    errors.push({ field: 'contact_street', message: 'Straße und Hausnummer sind bei Immobilien Pflicht' });
  }
  if (!(contact.contact_zipcode || defaults.zipcode)?.trim()) {
    errors.push({ field: 'contact_zipcode', message: 'PLZ ist bei Immobilien Pflicht' });
  }
  return errors;
}

/**
 * What an ad stores when its category hides the price: the bot skips the price section only for
 * NOT_APPLICABLE. Null when the price is shown.
 */
export function hiddenPriceFields(rules: CategoryRules | null): { price_type: 'NOT_APPLICABLE'; price: undefined } | null {
  return isPriceShown(rules) ? null : { price_type: 'NOT_APPLICABLE', price: undefined };
}

/** Price types an ad is stored without a price for (the bot rejects one). */
export function isPricelessType(priceType: unknown): boolean {
  return priceType === 'GIVE_AWAY' || priceType === 'NOT_APPLICABLE';
}

/**
 * A price type with a price but no price: what the rules leave of a generated ad that was GIVE_AWAY (they drop
 * the price and pick a priced type). The API refuses it, so the form has to ask for the price.
 */
export function isPriceMissing(ad: { price_type?: unknown; price?: unknown }): boolean {
  return !isPricelessType(ad.price_type ?? 'NEGOTIABLE') && (ad.price === undefined || ad.price === null);
}

/**
 * The shipping types the form offers. „Nicht zutreffend“ (what the bot writes where there is no Versand) is
 * offered when the ad already has it stored, so the required select is never empty for such an ad.
 */
export function shippingTypeOptions(stored: unknown): { value: string; label: string }[] {
  const options = [
    { value: 'PICKUP', label: 'Nur Abholung' },
    { value: 'SHIPPING', label: 'Versand' },
  ];
  return stored === 'NOT_APPLICABLE' ? [...options, { value: 'NOT_APPLICABLE', label: 'Nicht zutreffend' }] : options;
}

/** What an ad stores when its category has no Versand: the bot skips the shipping section only for NOT_APPLICABLE. Null when Versand is shown or already NOT_APPLICABLE. */
export function hiddenShippingFields(rules: CategoryRules | null, shippingType: unknown): { shipping_type: 'NOT_APPLICABLE' } | null {
  return isShippingShown(rules) || shippingType === 'NOT_APPLICABLE' ? null : { shipping_type: 'NOT_APPLICABLE' };
}

/**
 * Notice for an ad that holds Versand in a category without it: saving removes it (see `checkedFormValues`).
 * Only when the user loses something (Versand or package options); a stored pickup becomes NOT_APPLICABLE silently.
 */
export function hiddenShippingNotice(rules: CategoryRules | null, shippingType: unknown, shippingOptions?: readonly string[] | null): string | null {
  if (isShippingShown(rules)) return null;
  const name = shippingType === 'SHIPPING' ? 'Versand' : shippingOptions?.length ? 'Versandoptionen' : null;
  return name
    ? `In dieser Kategorie gibt es bei Kleinanzeigen keinen Versand. Beim Speichern wird die Versandart (${name}) entfernt.`
    : null;
}

// The price types an ad can choose from (NOT_APPLICABLE is only ever stored, never chosen).
const SELECTABLE_PRICE_TYPES = ['FIXED', 'NEGOTIABLE', 'GIVE_AWAY'].map((value) => ({ value }));

export interface RuleBoundFields {
  type?: string | null;
  price_type?: string | null;
  price?: number | null;
  shipping_type?: string | null;
  sell_directly?: boolean | null;
}

export interface RulePatch {
  type?: 'OFFER';
  price_type?: string;
  /** The price has to go: the category hides it or the new price type has none. */
  clearPrice?: true;
  /** The category has no Versand: the Versandart becomes NOT_APPLICABLE (package sizes go with it, see `cleanupAdData`). */
  shipping_type?: 'NOT_APPLICABLE';
  /** The category has no „Direkt kaufen“. */
  sell_directly?: false;
}

/**
 * What a new ad must change to fit its category: a hidden price becomes NOT_APPLICABLE without price,
 * a price type the category lacks becomes NEGOTIABLE (or the first allowed one), an offer-only
 * category makes a wanted ad an offer. One source for the form and the generator; empty when the ad fits.
 */
export function categoryRulePatch(rules: CategoryRules | null, current: RuleBoundFields): RulePatch {
  const patch: RulePatch = {
    ...(current.shipping_type ? hiddenShippingFields(rules, current.shipping_type) : null),
    ...hiddenBuyNowFields(rules, current.sell_directly),
    ...(current.type ? hiddenWantedFields(rules, current.type) : null),
  };
  const hidden = hiddenPriceFields(rules);
  if (hidden) {
    if (current.price_type !== hidden.price_type) patch.price_type = hidden.price_type;
    if (current.price != null && !Number.isNaN(current.price)) patch.clearPrice = true;
    return patch;
  }
  const allowed = priceTypeOptions(rules, SELECTABLE_PRICE_TYPES);
  if (allowed.length === 0 || !current.price_type || allowed.some((o) => o.value === current.price_type)) return patch;
  patch.price_type = (allowed.find((o) => o.value === 'NEGOTIABLE') ?? allowed[0]).value;
  if (isPricelessType(current.price_type)) patch.clearPrice = true;
  return patch;
}

/** The ad with the category's rules applied (see `categoryRulePatch`). */
export function applyCategoryRules<T extends Record<string, unknown>>(ad: T, rules: CategoryRules | null): T {
  const { clearPrice, ...fields } = categoryRulePatch(rules, ad as RuleBoundFields);
  const fitted: Record<string, unknown> = { ...ad, ...fields };
  if (clearPrice) delete fitted.price;
  if (fields.shipping_type) delete fitted.shipping_options;
  return fitted as T;
}

/** The category's own name of a price type („VB“ for NEGOTIABLE), the app's name without one. */
export function priceTypeName(rules: CategoryRules | null, priceType: string): string {
  return rules?.priceConfig.priceTypeOptions?.find((o) => o.value === priceType)?.text ?? PRICE_TYPE_NAMES[priceType] ?? priceType;
}

const PRICE_TYPE_NAMES: Record<string, string> = {
  FIXED: 'Festpreis',
  NEGOTIABLE: 'Verhandlungsbasis',
  GIVE_AWAY: 'Zu verschenken',
};

/**
 * Notice for an ad whose stored price the category no longer has: saving drops it (see `checkedFormValues`).
 * Only when the user loses something: a stored price or „Zu verschenken“; a priced type without a price is dropped silently.
 */
export function hiddenPriceNotice(rules: CategoryRules | null, priceType: string | null | undefined, price: number | null | undefined): string | null {
  if (isPriceShown(rules) || !priceType || priceType === 'NOT_APPLICABLE') return null;
  const hasPrice = price != null && Number.isFinite(price);
  if (priceType !== 'GIVE_AWAY' && !hasPrice) return null;
  const intro = 'In dieser Kategorie gibt es bei Kleinanzeigen keinen Preis.';
  const typeName = priceTypeName(rules, priceType);
  if (priceType === 'GIVE_AWAY' || !hasPrice) {
    return `${intro} Beim Speichern wird der Preistyp (${typeName}) entfernt.`;
  }
  return `${intro} Beim Speichern werden Preistyp (${typeName}) und Preis (${price} €) entfernt.`;
}

interface CheckedFields {
  type?: string | null;
  price_type?: string | null;
  shipping_type?: string | null;
  sell_directly?: boolean | null;
  auto_price_reduction?: { enabled: boolean } | null;
}

/**
 * The values that are validated and saved: a price-less category stores NOT_APPLICABLE without price, one without Versand stores
 * NOT_APPLICABLE as Versandart, one without „Direkt kaufen“ stores sell_directly false, an offer-only category stores an offer, and a
 * price reduction is switched off without a price. Opening the editor writes nothing; only a save applies this.
 */
export function checkedFormValues<T extends CheckedFields>(values: T, rules: CategoryRules | null): T {
  const merged = {
    ...values,
    ...hiddenPriceFields(rules),
    ...hiddenShippingFields(rules, values.shipping_type),
    ...hiddenBuyNowFields(rules, values.sell_directly),
    ...hiddenWantedFields(rules, values.type),
  };
  const apr = merged.auto_price_reduction;
  return isPricelessType(merged.price_type) && apr?.enabled ? { ...merged, auto_price_reduction: { ...apr, enabled: false } } : merged;
}

export interface PreselectState {
  isEdit: boolean;
  type: 'OFFER' | 'WANTED' | null | undefined;
  shippingType: string | null | undefined;
  optionCount: number;
  /** Group already preselected for this form, so a later manual clear is respected. */
  applied: ShippingSizeId | null;
}

/** The size group to preselect now, or null: only a new offer with Versand and no chosen options. */
export function packagePreselect(group: ShippingSizeId | null, s: PreselectState): ShippingSizeId | null {
  if (!group || group === s.applied || s.isEdit || s.type === 'WANTED') return null;
  return s.shippingType === 'SHIPPING' && s.optionCount === 0 ? group : null;
}
