import { api } from '@/lib/api/client';
import { AI_FAILURE_MESSAGES, noCategoryMessage } from '@/lib/ai/messages';
import type { AiFailureReason } from '@/lib/ai/messages';
import type { KaSuggestionChips } from '@/lib/ka/suggestions';
import { hasUsableKaChips } from '@/lib/ka/usable-chips';
import type { ResolveResult } from './resolve-category-attributes';

export type CategorySuggestion = { ka: KaSuggestionChips } & (
  | {
      kind: 'applied';
      category: string;
      attrs: Record<string, string>;
      /** Short keys of required fields the AI left empty. */
      missingRequired: string[];
      source: ResolveResult['category_source'];
      /** An AI problem that did not stop the category (e.g. the attribute fill failed); null if none. */
      notice: string | null;
    }
  | { kind: 'none'; reachedPrefix: string | null; aiError: AiFailureReason | null }
  | { kind: 'discarded' }
);

/** Titles are the same title when they differ only in leading/trailing spaces (the form and Kleinanzeigen trim). */
export function sameTitle(a: string | null | undefined, b: string | null | undefined): boolean {
  return a != null && b != null && a.trim() === b.trim();
}

/**
 * The chips of an answer, or null when the title changed while it was on its way: stale chips are
 * clickable and would replace the category the user wants for the new title.
 */
export function chipsIfTitleUnchanged(ka: KaSuggestionChips, askedTitle: string, currentTitle: string | undefined): KaSuggestionChips | null {
  return sameTitle(currentTitle, askedTitle) ? ka : null;
}

type Post = (url: string, body: unknown) => Promise<unknown>;

/**
 * Ask the AI pipeline for category + attributes of a new ad from its text (`photos`: the ad's resized photos as data URLs). The answer is
 * dropped when the user filled category or attributes meanwhile (`isFormStillEmpty`); "none" lets the form ask the user to pick.
 * Kleinanzeigen's suggestions come back in every case, also without an AI key.
 */
export async function suggestCategory(
  title: string,
  description: string,
  isFormStillEmpty: () => boolean,
  post: Post = (url, body) => api.post(url, body),
  photos: string[] = [],
): Promise<CategorySuggestion> {
  let data: Partial<ResolveResult> | null;
  try {
    const body = photos.length > 0 ? { title, description, images: photos } : { title, description };
    data = await post('/api/ads/resolve-category', body) as typeof data;
  } catch {
    data = null;
  }
  const ka: KaSuggestionChips = {
    status: data?.ka_status ?? 'not-asked',
    suggestions: data?.ka_suggestions ?? [],
  };
  if (!isFormStillEmpty()) return { kind: 'discarded', ka };
  if (!data?.category) {
    return {
      kind: 'none',
      reachedPrefix: data?.reached_prefix ?? null,
      aiError: data?.ai_error ?? null,
      ka,
    };
  }
  return {
    kind: 'applied',
    category: data.category,
    attrs: data.special_attributes ?? {},
    missingRequired: data.missing_required ?? [],
    source: data.category_source ?? null,
    notice: data.ai_error ? AI_FAILURE_MESSAGES[data.ai_error] : null,
    ka,
  };
}

/** The toast for a failed category suggestion (see `noCategoryMessage`); null for every other result. */
export function noCategoryToast(suggestion: CategorySuggestion): string | null {
  return suggestion.kind === 'none' ? noCategoryMessage(suggestion.aiError, hasUsableKaChips(suggestion.ka)) : null;
}

/**
 * Kleinanzeigen's suggestions alone (no AI, nothing applied), for a changed title: while typing, or on
 * blur of an ad that already has a category. `null` when the request failed (e.g. over the call limit).
 */
export async function suggestKaChips(title: string, post: Post = (url, body) => api.post(url, body)): Promise<KaSuggestionChips | null> {
  try {
    const data = await post('/api/ads/resolve-category', { title, ka_only: true }) as Partial<ResolveResult>;
    return { status: data.ka_status ?? 'not-asked', suggestions: data.ka_suggestions ?? [] };
  } catch {
    return null;
  }
}
