import type { CatalogIssue } from './catalog';

export interface AutoPriceReduction {
  enabled: boolean;
  strategy?: 'PERCENTAGE' | 'FIXED' | null;
  amount?: number | null;
  min_price?: number | null;
  delay_reposts?: number | null;
  delay_days?: number | null;
  on_update?: boolean | null;
}

export interface AdContact {
  name: string;
  street?: string;
  zipcode: string;
  location: string;
  phone?: string;
}

export type AdType = 'OFFER' | 'WANTED';
export type PriceType = 'FIXED' | 'NEGOTIABLE' | 'GIVE_AWAY' | 'NOT_APPLICABLE';
export type ShippingType = 'PICKUP' | 'SHIPPING' | 'NOT_APPLICABLE';

export interface Ad {
  id?: number;
  active: boolean;
  type: AdType;
  title: string;
  description: string;
  category: string;
  price?: number;
  price_type: PriceType;
  shipping_type: ShippingType;
  shipping_costs?: number;
  shipping_options?: string[];
  sell_directly?: boolean;
  images: string[];
  contact?: AdContact;
  republication_interval?: number;
  description_prefix?: string;
  description_suffix?: string;
  special_attributes?: Record<string, string | number | boolean>;
  auto_price_reduction?: AutoPriceReduction;
  created_on?: string;
  updated_on?: string;
  content_hash?: string;
  images_hash?: string;
  repost_count?: number;
  price_reduction_count?: number;
  online_state?: string;
  expires_on?: string;
  file?: string;
}

/** Note that the bot saved this ad as a draft on Kleinanzeigen (kept per workspace, see `ka-drafts.ts`). */
export interface KaDraftMark {
  /** ISO time of the run that saved it. */
  saved_at: string;
  title: string;
  /** The bot could not confirm the save; the draft may or may not exist. */
  uncertain?: boolean;
}

export interface AdListItem {
  id?: number;
  title: string;
  price?: number;
  price_type?: PriceType;
  active: boolean;
  type: AdType;
  category?: string;
  images: number;
  first_image?: string | null;
  created_on?: string;
  updated_on?: string;
  repost_count: number;
  republication_interval?: number;
  shipping_type?: ShippingType;
  shipping_options?: string[];
  auto_price_reduction?: AutoPriceReduction;
  price_reduction_count: number;
  has_description: boolean;
  is_changed: boolean;
  is_orphaned: boolean;
  /** ID was in the last full download listing (confirmed online); undefined/false = unknown. */
  is_online?: boolean;
  is_archived: boolean;
  /** Bot downloaded it without a predefined shipping option — not yet reviewed. */
  needs_shipping_review?: boolean;
  /** Where the ad no longer fits the category catalog (filled by the ads API; see `catalog-check.ts`). */
  catalog_issues?: CatalogIssue[];
  file: string;
  /** Set while the ad lies as a draft on Kleinanzeigen (saved by `draft`); the ad has no id yet. */
  ka_draft?: KaDraftMark;
  /** State on Kleinanzeigen as of the bot's last `sync-status` run (e.g. active, paused, inactive); written by the bot, read only. */
  online_state?: string;
  /** End date on Kleinanzeigen as of the bot's last `sync-status` run, ISO `YYYY-MM-DD`; written by the bot, read only. */
  expires_on?: string;
  /** The ad waits in the publish queue (filled by the ads API from the queue; files of a running batch do not count). */
  queued?: boolean;
  /** Planned start of the batch the queued ad is in, ISO; absent while the queue is held or no start is planned. */
  queued_start_at?: string;
}

export interface AdCreate {
  title: string;
  description: string;
  category?: string | null;
  price?: number | null;
  price_type?: PriceType;
  shipping_type?: ShippingType;
  shipping_costs?: number | null;
  shipping_options?: string[] | null;
  sell_directly?: boolean | null;
  images?: string[] | null;
  contact_name?: string | null;
  contact_zipcode?: string | null;
  contact_location?: string | null;
  contact_street?: string | null;
  contact_phone?: string | null;
  republication_interval?: number | null;
  active?: boolean | null;
  type?: AdType;
  description_prefix?: string | null;
  description_suffix?: string | null;
  special_attributes?: Record<string, string | number | boolean> | null;
  auto_price_reduction?: AutoPriceReduction | null;
}

export interface AdUpdate extends Partial<AdCreate> {}

/** Online draft imported by `download --ads=drafts`, waiting for takeover. */
export interface AppDraftItem {
  draft_id: string;
  /** Workspace-relative path of the .yaml.draft file (NFC). */
  file: string;
  title: string;
  category: string | null;
  price: number | null;
  images: number;
  first_image: string | null;
}

/** Draft written offline on a device and uploaded by the app (Task 9); `complete: false` while photos are still arriving. */
export interface OfflineDraftItem {
  id: string;
  createdAt: string;
  title: string;
  price: number | null;
  priceType: 'FIXED' | 'NEGOTIABLE' | 'GIVE_AWAY';
  description: string;
  imageCount: number;
  complete: boolean;
  /** Stored photo names by index; '' = not uploaded yet. */
  images: string[];
}
