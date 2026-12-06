'use client';

import { useCallback, type MutableRefObject } from 'react';
import { useGuardedRouter } from '@/hooks/useGuardedRouter';
import { releaseLeaveGuard } from '@/lib/navigation/leave-guard';
import { useToast } from '@/components/ui';
import type { GenerateAdResponse } from '@/hooks/useAds';
import { saveAiAdHints } from '@/lib/ads/ai-ad-hints';
import { requiredMissing, type CheckedAd } from '@/lib/ads/attribute-checks';
import { shortKey } from '@/lib/ads/category-attributes';
import { loadCatalog } from '@/lib/ads/category-attributes-client';
import { isPriceMissing } from '@/lib/ads/category-rules';

/** What the AI generator screens (quick create, chat) do with a generated ad before saving it. */
export interface AiAdHandOff {
  /** Open the new-ad form with the ad; `missingKeys` (short keys) are marked there as required and empty. */
  openInForm: (ad: Record<string, unknown>, missingKeys?: string[], priceMissing?: boolean) => void;
  /**
   * Required fields the AI left empty block saving (the API refuses it too): when any are missing, tell the user,
   * open the form with them marked and return true. False means the ad can be saved directly.
   */
  handOffIfIncomplete: (ad: Record<string, unknown>) => Promise<boolean>;
}

export function useAiAdHandOff(lastResult: MutableRefObject<GenerateAdResponse | null>, sentFiles: File[]): AiAdHandOff {
  const router = useGuardedRouter();
  const { toast } = useToast();

  const openInForm = useCallback((ad: Record<string, unknown>, missingKeys: string[] = [], priceMissing = false) => {
    const { images: _images, ...rest } = ad;
    sessionStorage.setItem('ai_ad_data', JSON.stringify(rest));
    if (lastResult.current) {
      const missing = [...new Set([...(lastResult.current.missing_required ?? []), ...missingKeys])];
      saveAiAdHints(sessionStorage, { ...lastResult.current, missing_required: missing }, String(rest.title ?? ''), priceMissing);
    }
    // Hand the collected files to the new-ad form
    if (sentFiles.length) {
      (window as unknown as Record<string, unknown>).__aiStagedFiles = [...sentFiles];
    }
    // Handing the ad over on purpose: the AI page's own prompt must not ask
    releaseLeaveGuard();
    router.push('/ads/new?from=ai');
  }, [lastResult, sentFiles, router]);

  const handOffIfIncomplete = useCallback(async (ad: Record<string, unknown>) => {
    const catalog = await loadCatalog().catch(() => null);
    const missing = catalog ? requiredMissing(ad as CheckedAd, catalog) : [];
    const priceMissing = isPriceMissing(ad);
    if (missing.length === 0 && !priceMissing) return false;
    const names = [...missing.map((a) => a.label), ...(priceMissing ? ['Preis'] : [])];
    toast('info', `Pflichtfelder fehlen (${names.join(', ')}) – bitte im Formular ausfüllen`);
    openInForm(ad, missing.map((a) => shortKey(a.key)), priceMissing);
    return true;
  }, [toast, openInForm]);

  return { openInForm, handOffIfIncomplete };
}
