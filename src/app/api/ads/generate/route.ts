import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { aiGenerateSchema } from '@/validation/schemas';
import { getCurrentUser } from '@/lib/auth/middleware';
import { aiLimiter } from '@/lib/auth/rate-limiter';
import { readMergedConfig, AI_DEFAULTS } from '@/lib/yaml/config';
import { allCarriersOf, type ShippingSizeId } from '@/lib/shipping';
import { trackAdGeneration } from '@/lib/messaging/responder';
import { loadCatAttrsData } from '@/lib/ads/normalize-attributes';
import {
  resolveCategoryAndAttributes,
  NO_KA_SUGGESTIONS,
  type ResolveResult,
} from '@/lib/ads/resolve-category-attributes';
import { resolveAttributes } from '@/lib/ads/category-attributes';
import { syncConditionLine } from '@/lib/ads/condition-line';
import { parseAiJson } from '@/lib/ai/json';
import { aiKeyHint } from '@/lib/ai/key-hint';
import { aiChat, aiCallConfig, type AiContentPart, type AiMessage } from '@/lib/ai/client';
import {
  AI_FAILURE_MESSAGES,
  WITHOUT_PHOTOS_NOTICE,
  noCategoryMessage,
  type GenerationNotice,
} from '@/lib/ai/messages';
import { hasUsableKaChips } from '@/lib/ka/usable-chips';
import { MAX_AI_IMAGES } from '@/lib/images/formats';
import { handleApiError } from '@/lib/api/error-handler';
import { normalizeAdType, normalizePriceType, normalizeShippingType } from './normalize';
import { applyCategoryRules, getCategoryRules, isPricelessType } from '@/lib/ads/category-rules';
import { loadPriceComparison } from '@/lib/ka/price';
import { createAiBudget } from '@/lib/ai/budget';
import { readJsonBody } from '@/lib/api/request-body';

export async function POST(request: NextRequest) {
  try {
    const user = await getCurrentUser(request);
    if (!user) {
      return NextResponse.json({ detail: 'Anmeldung erforderlich' }, { status: 401 });
    }

    // Rate-limit per user to prevent API key exhaustion
    aiLimiter.check(user.id);
    const budget = createAiBudget();

    const body = await readJsonBody(request);
    const parsed = aiGenerateSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { detail: parsed.error.issues[0]?.message ?? 'Ungültige Eingabe' },
        { status: 400 },
      );
    }

    const { prompt, images } = parsed.data;

    if (!prompt && images.length === 0) {
      return NextResponse.json(
        { detail: 'Text oder Bilder (oder beides) erforderlich' },
        { status: 400 },
      );
    }

    // Load merged config — ai section may live in root config.yaml (server-level)
    const config = readMergedConfig(user.workspace);
    const aiConfig = (config?.ai as Record<string, string>) ?? {};

    const cfg = aiCallConfig(aiConfig, AI_DEFAULTS);

    if (!cfg.apiKey) {
      return NextResponse.json(
        { detail: `Kein OpenRouter-API-Key hinterlegt – ${aiKeyHint(user.role === 'admin')}` },
        { status: 400 },
      );
    }

    // Model and prompts are determined server-side only — config overrides, then hardcoded defaults
    const hasImages = images.length > 0;
    const model = hasImages ? (cfg.visionModel ?? cfg.model) : cfg.model;
    const systemPrompt = hasImages
      ? (aiConfig.prompt_vision ?? AI_DEFAULTS.prompt_vision)
      : (aiConfig.prompt ?? AI_DEFAULTS.prompt);

    // Build messages — use vision prompt when images are present
    const messages: AiMessage[] = [
      { role: 'system', content: systemPrompt },
    ];

    // Same photo list for the text call and the attribute fill (data URLs, capped like before).
    const photoUrls = images.slice(0, MAX_AI_IMAGES).map((imgB64) =>
      imgB64.startsWith('data:') ? imgB64 : `data:image/jpeg;base64,${imgB64}`,
    );
    if (hasImages) {
      const userContent: AiContentPart[] = [
        { type: 'text', text: prompt || 'Analysiere die Bilder und erstelle daraus eine Kleinanzeige.' },
        ...photoUrls.map((url) => ({ type: 'image_url' as const, image_url: { url } })),
      ];
      messages.push({ role: 'user', content: userContent });
    } else {
      messages.push({ role: 'user', content: prompt });
    }

    const aiResult = await aiChat(
      cfg,
      {
        model,
        messages,
        temperature: 0.7,
        jsonMode: true,
        timeoutMs: hasImages ? 90_000 : 60_000,
        budget,
      },
    );
    if (!aiResult.ok) {
      return NextResponse.json(
        { detail: AI_FAILURE_MESSAGES[aiResult.reason], reason: aiResult.reason },
        { status: 502 },
      );
    }
    const content = aiResult.content;

    // Parse AI response JSON robustly
    let adData: Record<string, unknown>;
    try {
      adData = parseAiJson(content);
    } catch {
      return NextResponse.json(
        { detail: 'KI-Antwort konnte nicht als JSON gelesen werden' },
        { status: 502 },
      );
    }
    const notices: GenerationNotice[] = [];
    if (aiResult.withoutPhotos) notices.push({ type: 'info', message: WITHOUT_PHOTOS_NOTICE });
    let categorySource: ResolveResult['category_source'] = null;
    let reachedPrefix: string | null = null;
    let missingRequired: string[] = [];
    // Kleinanzeigen's chips travel with the ad to the editor (the walk already asked for them).
    let ka: Pick<ResolveResult, 'ka_suggestions' | 'ka_status'> = NO_KA_SUGGESTIONS;

    // Resolve category + special_attributes via the shared SoT pipeline (same as the quick-edit
    // autosuggest). The photos go along so the attribute fill can judge e.g. the condition; the
    // text call's own attributes are kept only where they are valid options of the category.
    const catAttrsData = loadCatAttrsData();
    if (catAttrsData && adData.title) {
      // The text call's own attributes, if it returned an object; invalid keys/values are stripped later.
      const aiAttrs = z.record(z.string(), z.unknown()).safeParse(adData.special_attributes);
      const resolved = await resolveCategoryAndAttributes(
        {
          title: String(adData.title),
          description: String(adData.description ?? ''),
          userHint: prompt,
          aiAttrs: aiAttrs.success ? aiAttrs.data : undefined,
          images: aiResult.withoutPhotos ? [] : photoUrls,
          workspace: user.workspace,
          budget,
        },
        catAttrsData,
        cfg,
      );
      adData.category = resolved.category;
      adData.special_attributes = resolved.special_attributes;
      missingRequired = resolved.missing_required;
      // The description's „Zustand:“ line names the condition the field holds (one source).
      const resolvedEntry = resolved.category ? catAttrsData.categories[resolved.category] : undefined;
      if (resolvedEntry && typeof adData.description === 'string') {
        adData.description = syncConditionLine(
          adData.description,
          resolveAttributes(resolvedEntry, catAttrsData.shared_attributes, resolved.category!),
          resolved.special_attributes,
        );
      }
      categorySource = resolved.category_source;
      reachedPrefix = resolved.reached_prefix;
      ka = resolved;
      // Kleinanzeigen's usable chips are the answer when the AI chose nothing: no toast next to them (a key or balance problem still is one).
      if (!resolved.category) {
        const message = noCategoryMessage(resolved.ai_error, hasUsableKaChips({ suggestions: resolved.ka_suggestions }));
        if (message) notices.push({ type: 'error', message });
      } else if (resolved.ai_error) {
        notices.push({ type: 'error', message: AI_FAILURE_MESSAGES[resolved.ai_error] });
      }
    } else {
      adData.category = null;
      adData.special_attributes = {};
    }

    // Kleinanzeigen's own numbers replace what the text call guessed for the market range and the suggestion.
    if (catAttrsData && typeof adData.category === 'string' && adData.title) {
      const price = await loadPriceComparison(user.workspace, catAttrsData, {
        title: String(adData.title),
        category: adData.category,
        special_attributes: z.record(z.string(), z.unknown()).catch({}).parse(adData.special_attributes),
      });
      if (price.status === 'ok') {
        const { recommendedPrice, minTypicalRange, maxTypicalRange } = price.comparison;
        const guessed = z.record(z.string(), z.unknown()).catch({}).parse(adData.price_hint);
        adData.price_hint = { ...guessed, suggestion: recommendedPrice, market_low: minTypicalRange, market_high: maxTypicalRange };
      }
    }

    // Normalize AI enum fields — handles German values, typos, NOT_APPLICABLE
    adData.type = normalizeAdType(adData.type);
    adData.price_type = normalizePriceType(adData.price_type);
    adData.shipping_type = normalizeShippingType(adData.shipping_type);

    // Fallback: if AI returned null price but has a suggestion, use it (never for a give-away or price-less ad)
    const hint = adData.price_hint as Record<string, unknown> | undefined;
    if ((adData.price == null || adData.price === 0) && hint?.suggestion != null && !isPricelessType(adData.price_type)) {
      adData.price = hint.suggestion;
    }

    // The category's rules (hidden price, allowed price types, offer-only) apply here too.
    if (catAttrsData && typeof adData.category === 'string') {
      adData = applyCategoryRules(adData, getCategoryRules(catAttrsData, adData.category));
    }

    // Auto-fill predefined shipping_options based on AI-suggested size
    if (adData.shipping_size && adData.shipping_type === 'SHIPPING') {
      const sizeId = adData.shipping_size as ShippingSizeId;
      const carriers = allCarriersOf(sizeId);
      if (carriers.length > 0) {
        adData.shipping_options = carriers;
      }
    }

    // Individual/custom shipping is no longer supported — never let a
    // hallucinated shipping_costs from the AI response reach the form.
    delete adData.shipping_costs;

    await trackAdGeneration(user.workspace, images.length);

    return NextResponse.json({
      ad: adData,
      category_source: categorySource,
      reached_prefix: reachedPrefix,
      missing_required: missingRequired,
      ka_suggestions: ka.ka_suggestions,
      ka_status: ka.ka_status,
      notices,
    });
  } catch (error) {
    return handleApiError(error, 'KI-Erstellung fehlgeschlagen. Details stehen im Server-Log.');
  }
}
