/** Ad fields the bot writes itself; they never belong in a content hash, template or copy. */
export const BOT_MANAGED_AD_FIELDS: ReadonlySet<string> = new Set([
  'id',
  'created_on',
  'updated_on',
  'content_hash',
  'images_hash',
  'repost_count',
  'price_reduction_count',
  'online_state',
  'expires_on',
  'file',
]);

/** Shallow copy of an ad without the bot-managed fields. */
export function stripBotManagedFields(ad: object): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(ad)) {
    if (!BOT_MANAGED_AD_FIELDS.has(key)) out[key] = value;
  }
  return out;
}
