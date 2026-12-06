// Hand-over from the AI generator to the new-ad form, next to `ai_ad_data` but never part of the form
// values: where a failed category walk stopped (the picker opens there), Kleinanzeigen's category
// chips and the required fields the AI could not fill. The form reads and removes it once on load.

import { z } from 'zod';
import type { KaSuggestionChips, KaSuggestionsStatus } from '@/lib/ka/suggestions';
import { hasUsableKaChips, usableKaChips } from '@/lib/ka/usable-chips';

export const AI_AD_HINTS_KEY = 'ai_ad_hints';

export interface AiAdHints {
  /** Where the AI walk stopped; null when a category was found. */
  reachedPrefix: string | null;
  /** Null when there is nothing to show (no suggestions and no "not logged in" hint). */
  ka: KaSuggestionChips | null;
  /** Short keys of required fields left empty; the form marks them „Nicht erkannt“. */
  missingRequired: string[];
  /** The price is empty although the price type needs one; the form marks the price field. */
  priceMissing: boolean;
}

/** The generator's answer, as far as the hand-over needs it. */
export interface GeneratedHintsSource {
  ad: Record<string, unknown>;
  reached_prefix: string | null;
  missing_required?: string[];
  ka_suggestions: KaSuggestionChips['suggestions'];
  ka_status: KaSuggestionsStatus;
}

const storedSchema = z.object({
  title: z.string(),
  reached_prefix: z.string().nullable(),
  missing_required: z.array(z.string()).default([]),
  price_missing: z.boolean().default(false),
  ka_suggestions: z.array(z.object({
    id: z.string().nullable(),
    level: z.string().nullable(),
    label: z.string(),
  })),
  ka_status: z.enum(['ok', 'no-session', 'not-asked', 'blocked', 'expired', 'unreachable', 'format-changed']),
});

/**
 * Store the hints of the latest generator result for the ad handed over with `title`; clears an older
 * entry when there is nothing to say.
 */
export function saveAiAdHints(
  storage: Pick<Storage, 'setItem' | 'removeItem'>,
  result: GeneratedHintsSource,
  title: string,
  priceMissing = false,
): void {
  const reached = result.ad.category ? null : result.reached_prefix;
  const missing = result.ad.category ? (result.missing_required ?? []) : [];
  if (reached === null && missing.length === 0 && !priceMissing && !hasUsableKaChips({ suggestions: result.ka_suggestions })) {
    storage.removeItem(AI_AD_HINTS_KEY);
    return;
  }
  storage.setItem(AI_AD_HINTS_KEY, JSON.stringify({
    title,
    reached_prefix: reached,
    missing_required: missing,
    price_missing: priceMissing,
    ka_suggestions: result.ka_suggestions,
    ka_status: result.ka_status,
  }));
}

/**
 * Read and remove the hints (always). They apply only to the ad handed over with `ai_ad_data`, i.e.
 * when that ad's title (`handedTitle`) is the one they were stored for; null otherwise or when unreadable.
 */
export function takeAiAdHints(storage: Pick<Storage, 'getItem' | 'removeItem'>, handedTitle: string | undefined): AiAdHints | null {
  const raw = storage.getItem(AI_AD_HINTS_KEY);
  if (raw === null) return null;
  storage.removeItem(AI_AD_HINTS_KEY);
  let parsed: z.infer<typeof storedSchema>;
  try {
    parsed = storedSchema.parse(JSON.parse(raw));
  } catch {
    return null;
  }
  if (handedTitle === undefined || parsed.title !== handedTitle) return null;
  const usable = usableKaChips(parsed.ka_suggestions);
  const ka = usable.length > 0
    ? { status: parsed.ka_status, suggestions: usable }
    : null;
  return parsed.reached_prefix === null && ka === null && parsed.missing_required.length === 0 && !parsed.price_missing
    ? null
    : { reachedPrefix: parsed.reached_prefix, ka, missingRequired: parsed.missing_required, priceMissing: parsed.price_missing };
}
