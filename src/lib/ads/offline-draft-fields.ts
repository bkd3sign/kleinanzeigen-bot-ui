import { z } from 'zod';
import { isPricelessType } from '@/lib/ads/category-rules';
import { autoPriceReductionSchema, type AdFormValues } from '@/validation/schemas';

/**
 * The ad fields of an offline draft: the same shape on the device (IndexedDB), in the upload (`draft.json`) and in the
 * hand-over to the new-ad form. Optional fields are only present when the user set them, so adopting a draft never
 * overwrites the config defaults (contact, prefix, interval) with values nobody typed.
 */
export const DRAFT_PRICE_TYPES = ['FIXED', 'NEGOTIABLE', 'GIVE_AWAY', 'NOT_APPLICABLE'] as const;
export const DRAFT_SHIPPING_TYPES = ['PICKUP', 'SHIPPING', 'NOT_APPLICABLE'] as const;

/** Free-text fields that are copied as they are; the limits are generous because the draft never blocks saving. */
const TEXT_FIELDS = ['contact_name', 'contact_zipcode', 'contact_location', 'contact_street', 'contact_phone'] as const;
const AFFIX_FIELDS = ['description_prefix', 'description_suffix'] as const;
const MAX_ATTRIBUTES = 50;
const MAX_PRICE = 99_999_999;

export const offlineDraftFieldsSchema = z.object({
  type: z.enum(['OFFER', 'WANTED']).optional(),
  title: z.string().max(200),
  price: z.number().int().min(0).max(MAX_PRICE).nullable(),
  priceType: z.enum(DRAFT_PRICE_TYPES),
  description: z.string().max(10_000),
  /** Catalog id of the category chosen before the device went offline; optional for drafts without one. */
  category: z.string().max(200).optional(),
  special_attributes: z.record(z.string().max(200), z.string().max(500))
    .refine((attrs) => Object.keys(attrs).length <= MAX_ATTRIBUTES, 'Zu viele Merkmale')
    .optional(),
  shipping_type: z.enum(DRAFT_SHIPPING_TYPES).optional(),
  shipping_options: z.array(z.string().max(60)).max(20).optional(),
  sell_directly: z.boolean().optional(),
  republication_interval: z.number().int().min(1).max(3650).optional(),
  auto_price_reduction: autoPriceReductionSchema.optional(),
  contact_name: z.string().max(200).optional(),
  contact_zipcode: z.string().max(20).optional(),
  contact_location: z.string().max(200).optional(),
  contact_street: z.string().max(200).optional(),
  contact_phone: z.string().max(100).optional(),
  description_prefix: z.string().max(2000).optional(),
  description_suffix: z.string().max(2000).optional(),
});

export type OfflineDraftFields = z.input<typeof offlineDraftFieldsSchema>;
export type DraftPriceType = (typeof DRAFT_PRICE_TYPES)[number];

const trimmed = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');

function finite(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function wholeEuros(value: unknown): number | null {
  const n = finite(value);
  return n === null ? null : Math.min(MAX_PRICE, Math.max(0, Math.round(n)));
}

function attributesOf(value: unknown): Record<string, string> | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const entries = Object.entries(value as Record<string, unknown>)
    .map(([key, v]) => [key, v === null || v === undefined ? '' : String(v)] as const)
    .filter(([, v]) => v !== '');
  return entries.length > 0 ? Object.fromEntries(entries) : undefined;
}

function reductionOf(value: AdFormValues['auto_price_reduction']): OfflineDraftFields['auto_price_reduction'] {
  if (!value?.enabled) return undefined;
  return {
    enabled: true,
    strategy: value.strategy === 'FIXED' || value.strategy === 'PERCENTAGE' ? value.strategy : null,
    amount: finite(value.amount),
    min_price: finite(value.min_price),
    delay_reposts: Math.max(0, Math.round(finite(value.delay_reposts) ?? 0)),
    delay_days: Math.max(0, Math.round(finite(value.delay_days) ?? 0)),
    on_update: !!value.on_update,
  };
}

/**
 * The draft fields of ad-form values (the offline form and the no-connection rescue of the new-ad form map through the
 * same function). Values the form keeps in other shapes (NaN price, empty strings, a price for GIVE_AWAY) are normalized.
 */
export function draftFieldsFromForm(values: Partial<AdFormValues>): OfflineDraftFields {
  const priceType: DraftPriceType = DRAFT_PRICE_TYPES.find((t) => t === values.price_type) ?? 'NEGOTIABLE';
  const shippingType = DRAFT_SHIPPING_TYPES.find((t) => t === values.shipping_type);
  const wanted = values.type === 'WANTED';
  // Package options and direct buy only exist for an offer that ships; the form clears them otherwise on save.
  const ships = shippingType === 'SHIPPING' && !wanted;
  const category = trimmed(values.category);
  const attributes = attributesOf(values.special_attributes);
  const options = ships && Array.isArray(values.shipping_options) ? values.shipping_options.filter((o) => typeof o === 'string' && o !== '') : [];
  const interval = finite(values.republication_interval);
  const reduction = reductionOf(values.auto_price_reduction);
  const fields: OfflineDraftFields = {
    type: wanted ? 'WANTED' : 'OFFER',
    title: trimmed(values.title),
    price: isPricelessType(priceType) ? null : wholeEuros(values.price),
    priceType,
    description: trimmed(values.description),
    ...(category ? { category } : {}),
    ...(attributes ? { special_attributes: attributes } : {}),
    ...(shippingType ? { shipping_type: shippingType } : {}),
    ...(options.length > 0 ? { shipping_options: options } : {}),
    ...(ships && values.sell_directly ? { sell_directly: true } : {}),
    ...(interval !== null && interval >= 1 ? { republication_interval: Math.round(interval) } : {}),
    ...(reduction ? { auto_price_reduction: reduction } : {}),
  };
  for (const key of TEXT_FIELDS) {
    const text = trimmed(values[key]);
    if (text) fields[key] = text;
  }
  for (const key of AFFIX_FIELDS) {
    const text = values[key];
    if (typeof text === 'string' && text.trim() !== '') fields[key] = text;
  }
  return fields;
}

/** Prefill of the new-ad form from stored draft fields: only what the draft carries, price only when it has one. */
export function adDataFromDraftFields(fields: z.output<typeof offlineDraftFieldsSchema>): Record<string, unknown> {
  const data: Record<string, unknown> = {
    title: fields.title,
    description: fields.description,
    price_type: fields.priceType,
  };
  if (fields.price !== null && fields.price !== undefined) data.price = fields.price;
  if (fields.type) data.type = fields.type;
  if (fields.category) data.category = fields.category;
  if (fields.special_attributes && Object.keys(fields.special_attributes).length > 0) data.special_attributes = fields.special_attributes;
  if (fields.shipping_type) data.shipping_type = fields.shipping_type;
  if (fields.shipping_options && fields.shipping_options.length > 0) data.shipping_options = fields.shipping_options;
  if (fields.sell_directly) data.sell_directly = true;
  if (fields.republication_interval) data.republication_interval = fields.republication_interval;
  if (fields.auto_price_reduction?.enabled) data.auto_price_reduction = fields.auto_price_reduction;
  for (const key of [...TEXT_FIELDS, ...AFFIX_FIELDS]) if (fields[key]) data[key] = fields[key];
  return data;
}
