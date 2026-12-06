// Shared category + special_attributes resolution pipeline: turns an article (title + description) into a { category, special_attributes }
// pair, shared by the AI generator (/api/ads/generate) and the quick-edit autosuggest (/api/ads/resolve-category); the generator also passes
// its own attributes and photos. public/data/category_attributes.json is the source: unconfirmed categories/keys/values are discarded.

import { resolveAttributes, shortKey, INPUT_COMBOBOX_KEYS } from './category-attributes';
import { fallbackOption, normalizeAttributes, storedOptionValue } from './attribute-answers';
import { fillAttributes } from './attribute-fill';
import { walkCategory } from './category-walk';
import type { AiCallConfig } from '@/lib/ai/client';
import type { AiBudget } from '@/lib/ai/budget';
import type { AiFailureReason } from '@/lib/ai/messages';
import { translateAttrValues } from './normalize-attributes';
import type { Catalog } from '@/types/catalog';
import { loadKaSuggestionChips, type KaSuggestion, type KaSuggestionChips, type KaSuggestionsStatus } from '@/lib/ka/suggestions';

export interface ResolveInput {
  title: string;
  description?: string;
  // Original user prompt / free text — used for the brand corpus check and as a mini-AI hint.
  userHint?: string;
  // Attributes a caller already filled (e.g. the main AI in the generator). Empty for quick-edit.
  // Invalid keys/values are stripped against the category's allowed options.
  aiAttrs?: Record<string, unknown>;
  // Photos of the article (data URLs). With photos the category walk writes an article profile and
  // the attribute fill judges e.g. the condition from them, both using the vision model.
  images?: string[];
  // Workspace whose Kleinanzeigen session is used for the suggestions; without it none are asked for.
  workspace?: string;
  // One AI time budget for the whole request (every call of the walk and the fill); created per request.
  budget?: AiBudget;
}

export interface ResolveResult {
  category: string | null;
  special_attributes: Record<string, string>;
  // Short keys of required fields the fill left empty (AI failed, or the field has no "Sonstige" option);
  // the form asks the user for exactly these.
  missing_required: string[];
  // Who chose the category; null when none was found.
  category_source: 'ai' | null;
  // Deepest level the AI walk got to (the category itself on success); null if it never got past the first list.
  reached_prefix: string | null;
  // Why an AI call failed (limit, key, rate …), so the UI can say so instead of staying silent.
  ai_error: AiFailureReason | null;
  // Kleinanzeigen's own suggestions for the title (chips under the category field) and why there are none.
  ka_suggestions: KaSuggestion[];
  ka_status: KaSuggestionsStatus;
}

/** Result fields when Kleinanzeigen was not asked (no title, no catalog, schema failure …). */
export const NO_KA_SUGGESTIONS: Pick<ResolveResult, 'ka_suggestions' | 'ka_status'> = {
  ka_suggestions: [],
  ka_status: 'not-asked',
};

// Strip AI-invented keys and values Kleinanzeigen does not offer for the field (see attribute-answers.ts).
// Pure: no network. Unknown key = deleted; brand fields come back as display text.
export function stripAndNormalizeAttrs(
  attrs: Record<string, string>,
  category: string,
  catAttrsData: Catalog,
): Record<string, string> {
  const catEntry = catAttrsData.categories[category];
  if (!catEntry) return {};
  return normalizeAttributes(attrs, resolveAttributes(catEntry, catAttrsData.shared_attributes, category));
}

// Brand corpus check: if a brand value doesn't appear in the article text, replace it with
// the category's "Sonstige" fallback option, or drop it when no fallback exists. Pure.
export function applyBrandCorpusFallback(
  attrs: Record<string, string>,
  category: string,
  catAttrsData: Catalog,
  textCorpus: string,
): Record<string, string> {
  const catEntry = catAttrsData.categories[category];
  if (!catEntry) return attrs;
  const result = { ...attrs };
  const corpus = textCorpus.toLowerCase();
  for (const attr of resolveAttributes(catEntry, catAttrsData.shared_attributes, category)) {
    const sk = shortKey(attr.key);
    const current = result[sk];
    if (!INPUT_COMBOBOX_KEYS.has(sk) || !current || corpus.includes(current.toLowerCase())) continue;
    const fallback = fallbackOption(attr.options);
    if (fallback) result[sk] = storedOptionValue(attr.key, fallback);
    else delete result[sk];
  }
  return result;
}

// Orchestrator: article → SoT-conform { category, special_attributes }.
// Identical pipeline for the AI generator and quick-edit autosuggest.
// Kleinanzeigen is asked once; whatever goes wrong in the AI steps, its suggestions still come back.
export async function resolveCategoryAndAttributes(
  input: ResolveInput,
  catAttrsData: Catalog,
  cfg: AiCallConfig,
): Promise<ResolveResult> {
  const empty: ResolveResult = {
    category: null,
    special_attributes: {},
    missing_required: [],
    category_source: null,
    reached_prefix: null,
    ai_error: null,
    ...NO_KA_SUGGESTIONS,
  };
  const title = input.title.trim();
  if (!title) return empty;

  // 1. Kleinanzeigen's own suggestions run next to the AI walk and come back as chips, whatever the AI
  // does; they are never applied. Never throws.
  const kaRequest = loadKaSuggestionChips(input.workspace, title, catAttrsData.categories);
  try {
    return await resolveWithAi(input, title, catAttrsData, cfg, empty, kaRequest);
  } catch (error) {
    console.warn('[resolveCategory] AI step failed:', error instanceof Error ? error.message : error);
    const ka = await kaRequest;
    return { ...empty, ka_suggestions: ka.suggestions, ka_status: ka.status, ai_error: 'server' };
  }
}

async function resolveWithAi(
  input: ResolveInput,
  title: string,
  catAttrsData: Catalog,
  cfg: AiCallConfig,
  empty: ResolveResult,
  kaRequest: Promise<KaSuggestionChips>,
): Promise<ResolveResult> {
  // 2. AI walk through the category levels
  const walk = await walkCategory(
    { title, description: input.description, images: input.images, budget: input.budget },
    catAttrsData,
    cfg,
  );
  const ka = await kaRequest;
  const kaFields = { ka_suggestions: ka.suggestions, ka_status: ka.status };
  const activeId = walk.category;
  const categorySource = walk.source;

  // 3. SoT category validation — unknown category discards everything
  if (!activeId || !catAttrsData.categories[activeId]) {
    return { ...empty, ...kaFields, reached_prefix: walk.reachedPrefix, ai_error: walk.error };
  }
  const catEntry = catAttrsData.categories[activeId];

  // 4. Seed attributes from the caller (AI-filled)
  let merged: Record<string, string> = Object.fromEntries(
    Object.entries(input.aiAttrs ?? {})
      .filter(([, v]) => v != null && v !== '')
      .map(([k, v]) => [k, String(v)]),
  );

  // 5. Translate API values → display text for text-search combobox attributes (brand_s/marke_s)
  merged = translateAttrValues(merged, activeId, catAttrsData);

  // 6. Strip invalid keys/values + normalize casing against the SoT
  merged = stripAndNormalizeAttrs(merged, activeId, catAttrsData);

  // 7. A brand the caller's text call named must appear in the article text, else „Sonstige“. The fill
  // below is not checked this way: it may read a brand off the photos.
  const textCorpus = [input.userHint, title, (input.description ?? '').slice(0, 500)].filter(Boolean).join(' ');
  merged = applyBrandCorpusFallback(merged, activeId, catAttrsData, textCorpus);

  // 8. AI fill: every field the article supports, required fields always. Values already set (by the
  // user or the caller) are not asked for and never overwritten; fields fixed by the category are set
  // from the catalog.
  const fill = await fillAttributes(
    { title, description: input.description, userHint: input.userHint, images: input.images, budget: input.budget },
    resolveAttributes(catEntry, catAttrsData.shared_attributes, activeId),
    merged,
    cfg,
  );
  // An empty fill answer is not worth a message; the fields just stay empty.
  const aiError = walk.error ?? (fill.error && fill.error !== 'empty' ? fill.error : null);

  return {
    category: activeId,
    special_attributes: fill.values,
    missing_required: fill.missingRequired,
    category_source: categorySource,
    reached_prefix: walk.reachedPrefix,
    ai_error: aiError,
    ...kaFields,
  };
}
