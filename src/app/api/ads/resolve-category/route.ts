import { NextRequest, NextResponse } from 'next/server';
import { getCurrentUser } from '@/lib/auth/middleware';
import { handleApiError } from '@/lib/api/error-handler';
import { ApiError } from '@/lib/security/validation';
import { resolveCategorySchema } from '@/validation/schemas';
import { aiLimiter, kaLimiter } from '@/lib/auth/rate-limiter';
import { readMergedConfig, AI_DEFAULTS } from '@/lib/yaml/config';
import { loadCatAttrsData } from '@/lib/ads/normalize-attributes';
import {
  NO_KA_SUGGESTIONS,
  resolveCategoryAndAttributes,
  type ResolveResult,
} from '@/lib/ads/resolve-category-attributes';
import { aiCallConfig } from '@/lib/ai/client';
import { createAiBudget } from '@/lib/ai/budget';
import { loadKaSuggestionChips } from '@/lib/ka/suggestions';
import type { Catalog } from '@/types/catalog';
import { readJsonBody } from '@/lib/api/request-body';

// Quick-edit autosuggest: resolves { category, special_attributes } from an article and its photos
// (data URLs resized in the browser, like the generator's) using the same SoT pipeline as the AI generator.
// Without an AI key only Kleinanzeigen's suggestions come back and nothing is applied.
export async function POST(req: NextRequest) {
  let user: Awaited<ReturnType<typeof getCurrentUser>>;
  try {
    user = await getCurrentUser(req);
  } catch (error) {
    return handleApiError(error);
  }

  const emptyResult: ResolveResult = {
    category: null,
    special_attributes: {},
    missing_required: [],
    category_source: null,
    reached_prefix: null,
    ai_error: null,
    ...NO_KA_SUGGESTIONS,
  };

  // One Kleinanzeigen request, answered as the whole result (nothing chosen, nothing applied).
  const kaAnswer = async (title: string, categories: Catalog['categories'], aiError: ResolveResult['ai_error'] = null) => {
    const ka = await loadKaSuggestionChips(user.workspace, title, categories);
    return NextResponse.json({ ...emptyResult, ka_suggestions: ka.suggestions, ka_status: ka.status, ai_error: aiError });
  };

  // Set once Kleinanzeigen may be asked (limit passed); from then on every answer carries its chips.
  let kaAsk: { title: string; categories: Catalog['categories'] } | null = null;
  try {
    const parsed = resolveCategorySchema.safeParse(await readJsonBody(req));
    if (!parsed.success) return NextResponse.json(emptyResult);
    const { description, images, ka_only: kaOnly } = parsed.data;
    const title = parsed.data.title.trim();
    if (!title) return NextResponse.json(emptyResult);

    const catAttrsData = loadCatAttrsData();
    if (!catAttrsData) return NextResponse.json(emptyResult);

    // Every call below asks Kleinanzeigen with the user's session
    kaLimiter.check(user.id);
    kaAsk = { title, categories: catAttrsData.categories };

    // Without an AI key, or when only Kleinanzeigen is wanted, its suggestions are the whole answer.
    const config = kaOnly ? null : readMergedConfig(user.workspace);
    const cfg = aiCallConfig((config?.ai as Record<string, string>) ?? {}, AI_DEFAULTS);
    if (kaOnly || !cfg.apiKey) return kaAnswer(title, catAttrsData.categories);

    // Rate-limit per user — shared budget with the generator. Over the limit the AI is not asked,
    // but Kleinanzeigen's suggestions still are.
    try {
      aiLimiter.check(user.id);
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      return kaAnswer(title, catAttrsData.categories, 'rate');
    }

    const result = await resolveCategoryAndAttributes(
      { title, description, images, workspace: user.workspace, budget: createAiBudget() },
      catAttrsData,
      cfg,
    );
    return NextResponse.json(result);
  } catch (error) {
    // Past the Kleinanzeigen limit nothing has asked Kleinanzeigen yet (the pipeline never throws): ask once now.
    if (kaAsk && !(error instanceof ApiError)) return kaAnswer(kaAsk.title, kaAsk.categories, 'server');
    if (error instanceof ApiError) return handleApiError(error);
    return NextResponse.json(emptyResult);
  }
}
