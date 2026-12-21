import { z } from 'zod';
import { MAX_AI_IMAGES, MAX_AD_IMAGES } from '@/lib/images/formats';
import { checkSellDirectly } from '@/lib/ads/sellDirectly';
import { isPricelessType } from '@/lib/ads/category-rules';
import { isSafeImagePattern } from '@/lib/images/pattern';
import { isValidCategoryArg } from '@/lib/bot/category-arg';
import { unknownShippingReason } from '@/lib/shipping';
import { SCOPE_VALUES } from '@/lib/publish-throttle/limits';

const imagePatternSchema = z.string().refine(isSafeImagePattern, {
  message: 'Bildpfad muss relativ zum Anzeigenordner sein (kein „..“, kein absoluter Pfad)',
});

// Auth schemas
export const loginSchema = z.object({
  email: z.string().email('Ungültige E-Mail-Adresse'),
  password: z.string().min(1, 'Passwort erforderlich'),
  rememberMe: z.boolean().optional().default(false),
});

export const registerSchema = z.object({
  email: z.string().email('Ungültige E-Mail-Adresse'),
  password: z.string().min(8, 'Passwort muss mindestens 8 Zeichen haben'),
  display_name: z.string().optional(),
  invite_token: z.string().min(1, 'Einladungscode erforderlich'),
});

export const adminUserUpdateSchema = z.object({
  role: z.enum(['admin', 'user']).optional(),
  display_name: z.string().optional(),
});

// Ad schemas
export const autoPriceReductionSchema = z.object({
  enabled: z.boolean(),
  strategy: z.enum(['PERCENTAGE', 'FIXED']).nullable().optional(),
  amount: z.number({ error: 'Betrag muss eine Zahl sein' }).nullable().optional(),
  min_price: z.number({ error: 'Mindestpreis muss eine Zahl sein' }).nullable().optional(),
  delay_reposts: z.number().int('Muss eine ganze Zahl sein').min(0, 'Darf nicht negativ sein').nullable().optional().default(0),
  delay_days: z.number().int('Muss eine ganze Zahl sein').min(0, 'Darf nicht negativ sein').nullable().optional().default(0),
  on_update: z.boolean().nullable().optional().default(false),
});

const specialAttributesSchema = z.record(
  z.string().max(200),
  z.union([z.string().max(200), z.number(), z.boolean()])
).transform((val) =>
  // Coerce all values to strings — the bot requires string-type special_attributes. Empty values
  // are dropped: the bot skips a missing key, but fails on '' (e.g. Zustand left unset).
  Object.fromEntries(Object.entries(val).map(([k, v]) => [k, String(v)]).filter(([, v]) => v !== ''))
).pipe(z.record(z.string().max(200), z.string())).refine(
  (val) => Object.keys(val).length <= 50,
  { message: 'Maximal 50 Einträge erlaubt' }
);

// Ad fields without cross-field checks — adUpdateSchema derives its partial from this
// (zod 4 rejects .partial() on a refined object).
const adCreateBaseSchema = z.object({
  type: z.enum(['OFFER', 'WANTED'], { error: 'Angebot/Gesuch ist erforderlich' }),
  title: z.string().min(10, 'Titel muss mindestens 10 Zeichen haben').max(65, 'Titel darf maximal 65 Zeichen haben'),
  description: z.string().min(10, 'Beschreibung muss mindestens 10 Zeichen haben').max(4000, 'Beschreibung darf maximal 4000 Zeichen haben'),
  shipping_type: z.enum(['PICKUP', 'SHIPPING', 'NOT_APPLICABLE'], { error: 'Versandart ist erforderlich' }),
  // Coerces the form's string; input typed as number (zod 4 would default it to unknown).
  // Coercion turns NaN or a non-number into "keine Zahl"; a missing value is checked against the price type below.
  // Exponent notation (1e21) never fits the bot's 8-character price field.
  price: z.coerce.number<number>({ error: 'Preis muss eine Zahl sein' }).min(0, 'Preis darf nicht negativ sein')
    .refine((n) => { const text = String(n); return text.length <= 8 && !/e/i.test(text); }, 'Preis darf maximal 8 Zeichen haben')
    .optional(),
  contact_name: z.string().min(1, 'Name darf nicht leer sein').max(30, 'Name darf maximal 30 Zeichen haben').optional(),
  contact_zipcode: z.string().min(1, 'PLZ darf nicht leer sein').optional(),
  contact_location: z.string().min(1, 'Ort darf nicht leer sein').optional(),
  category: z.string({ error: 'Kategorie ist erforderlich' }).min(1, 'Kategorie darf nicht leer sein'),
  price_type: z.enum(['FIXED', 'NEGOTIABLE', 'GIVE_AWAY', 'NOT_APPLICABLE']).default('NEGOTIABLE'),
  shipping_costs: z.coerce.number<number>({ error: 'Versandkosten müssen eine Zahl sein' }).positive('Versandkosten müssen positiv sein').nullable().optional(),
  shipping_options: z.array(z.string()).nullable().optional().default([]),
  sell_directly: z.boolean().nullable().optional().default(false),
  images: z.array(imagePatternSchema).max(MAX_AD_IMAGES, `Maximal ${MAX_AD_IMAGES} Bilder pro Anzeige`).nullable().optional().default([]),
  contact_street: z.string().nullable().optional().default(''),
  contact_phone: z.string().nullable().optional().default(''),
  republication_interval: z.number({ error: 'Intervall muss eine Zahl sein' }).int().positive('Intervall muss positiv sein').nullable().optional(),
  active: z.boolean().nullable().optional().default(true),
  description_prefix: z.string().max(500, 'Präfix darf maximal 500 Zeichen haben').nullable().optional().default(''),
  description_suffix: z.string().max(500, 'Suffix darf maximal 500 Zeichen haben').nullable().optional().default(''),
  special_attributes: specialAttributesSchema.nullable().optional().default({}),
  auto_price_reduction: autoPriceReductionSchema.nullable().optional(),
});

export const adCreateSchema = adCreateBaseSchema.superRefine((data, ctx) => {
  // A wanted ad has no package sizes: only its shipping type counts.
  if (data.shipping_type === 'SHIPPING' && data.type !== 'WANTED') {
    const hasOptions = data.shipping_options && data.shipping_options.length > 0;
    if (!hasOptions) {
      ctx.addIssue({
        code: 'custom',
        message: 'Bitte wähle eine Versandoption (Paketgröße)',
        path: ['shipping_options'],
      });
    }
    // An option the bot cannot map makes the run fail for this ad: an old file is saved only after a new choice.
    const unknown = unknownShippingReason(data.shipping_options);
    if (unknown) ctx.addIssue({ code: 'custom', message: unknown, path: ['shipping_options'] });
  }

  // Price types with a price need one; GIVE_AWAY and NOT_APPLICABLE (price-less categories) are stored without.
  if (data.price === undefined && !isPricelessType(data.price_type)) {
    ctx.addIssue({ code: 'custom', message: 'Preis muss eine Zahl sein', path: ['price'] });
  }

  // A price reduction needs a price to reduce.
  if (data.auto_price_reduction?.enabled && isPricelessType(data.price_type)) {
    ctx.addIssue({
      code: 'custom',
      message: 'Preisreduktion braucht einen Preis: bei „Zu verschenken“ oder ohne Preis nicht möglich',
      path: ['auto_price_reduction'],
    });
  }

  // An active price reduction needs both a step and a floor; empty inputs arrive as null.
  const apr = data.auto_price_reduction;
  if (apr?.enabled) {
    if (apr.amount == null) {
      ctx.addIssue({ code: 'custom', message: 'Betrag ist erforderlich, wenn die Preisreduktion aktiv ist', path: ['auto_price_reduction', 'amount'] });
    }
    if (apr.min_price == null) {
      ctx.addIssue({ code: 'custom', message: 'Mindestpreis ist erforderlich, wenn die Preisreduktion aktiv ist', path: ['auto_price_reduction', 'min_price'] });
    }
  }

  // Direct-buy constraints — mirror the bot's Ad._validate_sell_directly so the
  // GUI rejects invalid combinations before publish instead of failing with a
  // cryptic ValueError.
  if (data.sell_directly) {
    const check = checkSellDirectly(data);
    if (!check.ok) {
      ctx.addIssue({ code: 'custom', message: check.reason, path: ['sell_directly'] });
    }
  }
});

type WithoutDefaults<T extends z.ZodRawShape> = {
  [K in keyof T]: z.ZodOptional<T[K] extends z.ZodDefault<infer Inner> ? Inner : T[K]>;
};

/**
 * Partial update: every field optional and NO defaults. Zod 4 applies .default() even inside
 * .optional()/.partial(), so { active: true } would otherwise reset shipping_options, images, …
 */
function partialWithoutDefaults<T extends z.ZodRawShape>(schema: z.ZodObject<T>): z.ZodObject<WithoutDefaults<T>> {
  const shape = Object.fromEntries(
    Object.entries(schema.shape).map(([key, field]) => [key, z.optional(field instanceof z.ZodDefault ? field.unwrap() : field)]),
  );
  // Object.fromEntries loses the per-key types; the mapping above builds exactly WithoutDefaults<T>.
  return z.object(shape) as unknown as z.ZodObject<WithoutDefaults<T>>;
}

// Sent shipping options are checked like on create; a pickup or wanted ad drops them, so they are not checked there.
export const adUpdateSchema = partialWithoutDefaults(adCreateBaseSchema).superRefine((data, ctx) => {
  if (data.shipping_options === undefined || data.shipping_type === 'PICKUP' || data.type === 'WANTED') return;
  const unknown = unknownShippingReason(data.shipping_options);
  if (unknown) ctx.addIssue({ code: 'custom', message: unknown, path: ['shipping_options'] });
});

// Bot schemas
export const publishOptionsSchema = z.object({
  ads: z.string().default('due'),
  force: z.boolean().default(false),
  keep_old: z.boolean().default(false),
  verbose: z.boolean().default(false),
  // Partial publish: workspace-relative ad files from the ads list (checked in the route against the workspace).
  files: z.array(z.string().max(300, 'Dateipfad zu lang')).min(1, 'Keine Anzeigendatei ausgewählt').max(500, 'Zu viele Anzeigendateien').optional(),
  // Send the publish although the free quota is used up (queue-the-rest of the quota dialog).
  ignore_quota: z.boolean().default(false),
  // Send the publish although ads cost money on Kleinanzeigen („Trotzdem versuchen“ of the fee dialog).
  ignore_fees: z.boolean().default(false),
});

// Save new ads as Kleinanzeigen drafts: `ads` can only be `new` (the bot has nothing else to draft); `files` narrows the run to those ad files.
export const draftOptionsSchema = z.object({
  ads: z.string().default('new'),
  files: z.array(z.string().max(300, 'Dateipfad zu lang')).min(1, 'Keine Anzeigendatei ausgewählt').max(500, 'Zu viele Anzeigendateien').optional(),
  verbose: z.boolean().optional(),
});

export const downloadOptionsSchema = z.object({
  ads: z.string().default('new'),
  verbose: z.boolean().default(false),
});

export const updateOptionsSchema = z.object({
  ads: z.string().default('changed'),
  verbose: z.boolean().default(false),
});

// extend, delete, reserve, activate: commands on already-online ads
export const allAdsOptionsSchema = z.object({
  ads: z.string().default('all'),
  verbose: z.boolean().default(false),
});

// delete --ads=online-all deletes every ad the account lists online: the phrase typed in the dialog is checked here too.
export const DELETE_ONLINE_ALL_PHRASE = 'ALLE LÖSCHEN';
export const deleteOnlineAllSchema = z.object({
  confirm: z.literal(DELETE_ONLINE_ALL_PHRASE, { message: `Zum Bestätigen „${DELETE_ONLINE_ALL_PHRASE}“ eingeben` }),
  verbose: z.boolean().default(false),
});

// Clearing history removes the stored history of a workspace; the phrase typed in the dialog is checked here too.
export const CLEAR_HISTORY_PHRASE = 'VERLAUF LÖSCHEN';
export const clearHistorySchema = z.object({
  confirm: z.literal(CLEAR_HISTORY_PHRASE, { message: `Zum Bestätigen „${CLEAR_HISTORY_PHRASE}“ eingeben` }),
});

// fields --category=<id or name>: reads a category's ad-form fields from Kleinanzeigen.
export const fieldsOptionsSchema = z.object({
  category: z.string({ message: 'Kategorie angeben, z. B. 210/217/zubehoer' }).trim()
    .refine(isValidCategoryArg, 'Kategorie: ID wie 210/217/zubehoer oder ein Kategoriename ohne Leerzeichen'),
  verbose: z.boolean().default(false),
});

// Setup schema
export const setupSchema = z.object({
  username: z.string().min(1, 'Benutzername erforderlich'),
  password: z.string().min(1, 'Passwort erforderlich'),
  contact_name: z.string().default(''),
  contact_zipcode: z.string().default(''),
  contact_location: z.string().default(''),
  email: z.string().email('Ungültige E-Mail-Adresse'),
  web_password: z.string().min(8, 'Passwort muss mindestens 8 Zeichen haben'),
  display_name: z.string().default(''),
  openrouter_api_key: z.string().default(''),
});

// Admin publish limit (root config.yaml `publish_limit`); per_window null = no limit. `enabled` is the master switch (off by default,
// also for a block written before the key existed).
export const publishLimitSchema = z.object({
  enabled: z.boolean({ message: 'Ungültiger Schalter' }).default(false),
  per_window: z.union([z.literal(5), z.literal(10), z.literal(20), z.literal(25)], { message: 'Ungültige Anzahl pro Zeitfenster' }).nullable(),
  window_hours: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4), z.literal(6)], { message: 'Ungültiges Zeitfenster' }),
  scope: z.enum(SCOPE_VALUES, { message: 'Ungültiger Geltungsbereich' }),
  resume_at_percent: z.union([z.literal(100), z.literal(90), z.literal(80), z.literal(50)], { message: 'Ungültige Fortsetzungs-Schwelle' }),
  captcha_resume_hours: z.union([z.literal(0), z.literal(6), z.literal(12), z.literal(24)], { message: 'Ungültige Captcha-Wartezeit' }).default(6),
});

// Config schema
export const configUpdateSchema = z.object({
  ad_defaults: z.record(z.string(), z.unknown()).superRefine((defaults, ctx) => {
    const images = defaults.images;
    if (images === undefined || images === null) return;
    const ok = Array.isArray(images) && images.every((i) => typeof i === 'string' && isSafeImagePattern(i));
    if (!ok) {
      ctx.addIssue({
        code: 'custom',
        message: 'Standard-Bilder müssen relative Pfade im Anzeigenordner sein (kein „..“, kein absoluter Pfad)',
      });
    }
  }).optional(),
  publishing: z.record(z.string(), z.unknown()).optional(),
  deleting: z.object({
    after_delete: z.enum(['NONE', 'RESET', 'DISABLE']),
  }).optional(),
  timeouts: z.record(z.string(), z.unknown()).optional(),
  download: z.record(z.string(), z.unknown()).optional(),
  update_check: z.record(z.string(), z.unknown()).optional(),
  ai: z.record(z.string(), z.unknown()).optional(),
  diagnostics: z.record(z.string(), z.unknown()).optional(),
  login: z.record(z.string(), z.unknown()).optional(),
  browser: z.record(z.string(), z.unknown()).optional(),
  publish_limit: publishLimitSchema.optional(),
  // Human-like browser pacing (typing jitter, action delays, viewport randomization).
  // The bot's defaults apply; kept optional here so a hand-edited block survives GUI writes.
  humanization: z.record(z.string(), z.unknown()).optional(),
});

// Template schemas
export const templateCreateSchema = z.object({
  name: z.string().min(1, 'Name erforderlich'),
  description: z.string().default(''),
  locked_fields: z.array(z.string()).default([]),
  ad_data: z.record(z.string(), z.unknown()),
});

export const templateUpdateSchema = z.object({
  name: z.string().optional(),
  description: z.string().optional(),
  locked_fields: z.array(z.string()).optional(),
  ad_data: z.record(z.string(), z.unknown()).optional(),
});

// AI generation schema
export const aiGenerateSchema = z.object({
  prompt: z.string().max(10000).default(''),
  images: z.array(z.string()).max(MAX_AI_IMAGES, `Maximal ${MAX_AI_IMAGES} Bilder erlaubt`).default([]),
});

// Largest accepted photo data URL: the browser shrinks photos to ≤ 1536 px JPEG (a few hundred KB).
const AI_PHOTO_MAX_CHARS = 4_000_000;

// Quick-edit category/attribute suggestion from the article text and, for a saved ad, its photos
// (resized in the browser like the generator's; data URLs only, never file names).
export const resolveCategorySchema = z.object({
  title: z.string().max(200).default(''),
  description: z.string().max(4000).default(''),
  images: z
    .array(z.string().max(AI_PHOTO_MAX_CHARS).regex(/^data:image\/(jpeg|png|gif);base64,/))
    .max(MAX_AI_IMAGES)
    .default([]),
  // Kleinanzeigen's suggestions only: no AI call, nothing applied (title changed on an ad that has a category).
  ka_only: z.boolean().default(false),
});

// Price comparison of Kleinanzeigen for the form's title, category and attributes.
export const priceComparisonSchema = z.object({
  title: z.string().max(200).default(''),
  category: z.string().max(200).default(''),
  special_attributes: z.record(z.string().max(200), z.union([z.string().max(500), z.number(), z.boolean()])).default({}),
});

// Dashboard widget arrangement; unknown ids and disallowed sizes are dropped by normalizeLayout, not rejected.
export const dashboardLayoutSchema = z.object({
  layout: z.array(z.object({
    id: z.string({ error: 'Ungültige Widget-ID' }).min(1, 'Ungültige Widget-ID').max(64, 'Ungültige Widget-ID'),
    size: z.enum(['s', 'm', 'l'], { error: 'Ungültige Widget-Größe' }),
    stacked: z.boolean({ error: 'Ungültige Stapel-Angabe' }).optional(),
  }), { error: 'Anordnung fehlt' }).max(50, 'Zu viele Widgets'),
  seen_widgets: z.array(z.string({ error: 'Ungültige Widget-ID' }).min(1, 'Ungültige Widget-ID').max(64, 'Ungültige Widget-ID'), { error: 'Ungültige Liste gesehener Widgets' }).max(200, 'Zu viele Widgets').optional(),
  expectedRevision: z.number({ error: 'Ungültige Version' }).int('Ungültige Version').nonnegative('Ungültige Version').optional(),
});

// Inferred types
/** Form values before parsing (defaults still optional) — for useForm's first generic. */
export type LoginFormValues = z.input<typeof loginSchema>;
export type AdFormValues = z.input<typeof adCreateSchema>;
export type LoginInput = z.infer<typeof loginSchema>;
export type RegisterInput = z.infer<typeof registerSchema>;
export type AdCreateInput = z.infer<typeof adCreateSchema>;
