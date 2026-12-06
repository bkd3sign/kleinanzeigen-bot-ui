// Category catalog (public/data/category_attributes.json), shared by server and browser.
// Fields the older catalog file lacks are optional.

export interface CatalogOption {
  value: string;
  text: string;
  description?: string;
}

export interface CatalogDefinition {
  text?: string;
  options?: CatalogOption[];
  type?: string;
  required?: boolean;
  unit?: string;
  group?: string;
  depends_on?: { key: string; value: string }[];
  options_by?: Record<string, Record<string, CatalogOption[]>>;
  part_of?: string;
  part_of_label?: string;
  attribute_id?: string;
  attribute_type?: string;
  hints?: string[];
}

export interface CatalogAttribute extends CatalogDefinition {
  attribute_key: string;
}

export interface CatalogEntry {
  category_name: string;
  group: string;
  depth: number;
  attributes: CatalogAttribute[];
  /** Absent in older catalog files. */
  shared?: string[];
  order?: string[];
  /** Key into `Catalog.category_rules`. */
  rules?: string;
  /** Key into `Catalog.insertion_fees`; absent where Kleinanzeigen's fee for the category is unknown. */
  insertion_fee?: string;
  /** `recorded`: Kleinanzeigen answered for this very category; `inherited`: taken from its siblings/parent. */
  insertion_fee_source?: 'recorded' | 'inherited';
}

export interface CategoryRules {
  priceConfig: {
    enabled: boolean;
    label: string;
    priceTypeOptions: { value: string; text: string }[];
    readonly: boolean;
  };
  adTypeMap: { value: string; displayValue: string }[];
  adTypeOfferOnly: boolean;
  shippable: boolean;
  eligibleForBuyNow: boolean;
  packageSize: string | null;
  /** Kleinanzeigen's fee cluster of the category (`GENERAL`, `CARS`, `MOTORS`, `REAL_ESTATE_*`, …). */
  categoryCluster?: string;
  /** Real-estate categories: street and zip code are mandatory. */
  eligibleForRealEstateAddress?: boolean;
  [key: string]: unknown;
}

/** One insertion-fee set of the ad form for a private poster. `-1` = unlimited, `0` = none free. */
export interface InsertionFeeSet {
  clusterName: string;
  /** Free new ads within 30 days. */
  newAdsQuota: number;
  /** Free live ads at the same time. */
  liveAdsQuota: number;
  /** Price per extra ad as Kleinanzeigen shows it, e.g. `1,99 €`. */
  price: string;
  posterType: string;
  subscriptionType: string;
  /** Kleinanzeigen's own text; never shown (see `getInsertionFee`). */
  description?: string;
}

/** What the app shows of a category's insertion fee. */
export interface InsertionFee {
  clusterName: string;
  newAdsQuota: number;
  liveAdsQuota: number;
  price: string;
  source: 'recorded' | 'inherited';
}

export interface Catalog {
  meta: Record<string, unknown>;
  shared_attributes: Record<string, CatalogDefinition>;
  category_rules?: Record<string, CategoryRules>;
  /** Each distinct fee set once, keyed by id; absent in older catalog files. */
  insertion_fees?: Record<string, InsertionFeeSet>;
  categories: Record<string, CatalogEntry>;
}

export type CatalogIssueKind = 'category-missing' | 'category-not-leaf' | 'attribute-gone' | 'value-gone' | 'required-missing' | 'shipping-not-offered';

/** Where an ad no longer fits the catalog (see `lib/ads/catalog-check.ts`). */
export interface CatalogIssue {
  kind: CatalogIssueKind;
  /** Short key of the attribute (attribute-gone, value-gone, required-missing). */
  key?: string;
  /** Stored value (value-gone). */
  value?: string;
  /** German field label (attribute-gone, value-gone, required-missing). */
  label?: string;
  /** Complete German sentence (shipping-not-offered). */
  message?: string;
}
