import { z } from 'zod';

/** True when the command's first token is `publish`; only publish schedules carry a per-run cap. */
export const isPublishCommand = (command: string): boolean => command.trim().split(/\s+/)[0] === 'publish';

/** Upper bound of a per-run cap; one run never needs more. */
export const MAX_ADS_LIMIT = 500;

/** A usable cap: a whole number from 1 to `MAX_ADS_LIMIT`. */
export const isValidMaxAds = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= MAX_ADS_LIMIT;

export const MAX_ADS_ERROR = `Höchstens-Anzahl muss eine ganze Zahl von 1 bis ${MAX_ADS_LIMIT} sein`;

/**
 * `max_ads` of a request body. Absent = not sent, `null` or an empty string = clear the cap,
 * otherwise a whole number from 1 to `MAX_ADS_LIMIT`.
 */
export const maxAdsSchema = z
  .union([z.literal('').transform(() => null), z.number({ error: MAX_ADS_ERROR }).int(MAX_ADS_ERROR).min(1, MAX_ADS_ERROR).max(MAX_ADS_LIMIT, MAX_ADS_ERROR), z.null()], { error: MAX_ADS_ERROR })
  .optional();

/** Body fields of schedule create and update that need validation; every other field is checked by its own route step. */
export const scheduleBodySchema = z.looseObject({ max_ads: maxAdsSchema });

/** Field text of a stored cap ('' = unlimited). */
export const maxAdsText = (value: number | undefined): string => (isValidMaxAds(value) ? String(value) : '');

/** The cap typed into the form: '' = unlimited (null), a whole number >= 1, or null with `valid: false`. */
export function readMaxAdsText(text: string): { valid: boolean; value: number | null } {
  const trimmed = text.trim();
  if (trimmed === '') return { valid: true, value: null };
  const value = /^\d+$/.test(trimmed) ? Number(trimmed) : NaN;
  return isValidMaxAds(value) ? { valid: true, value } : { valid: false, value: null };
}

/** The `max_ads` a form sends: the typed cap for a publish command, null (= none) for anything else. */
export const maxAdsPayload = (command: string, text: string): number | null => (isPublishCommand(command) ? readMaxAdsText(text).value : null);
