'use client';

import { useEffect, useState } from 'react';
import { api } from '@/lib/api/client';
import type { FeeNotice } from '@/lib/ads/fee-rules';

export const FEE_CHECK_DELAY_MS = 500;

interface FeeCheckInput {
  category?: string | null;
  price?: number | null;
  /** The ad file being edited (a new ad has none). */
  file?: string;
}

/**
 * Fee notice of the ad as typed in the form: 500 ms after the last change of category or price (as Kleinanzeigen's
 * own form does). Answers of an older input are never shown; null while checking, when free, unknown or failed.
 */
export function useFeeCheck({ category, price, file }: FeeCheckInput): FeeNotice | null {
  const key = category ? JSON.stringify([category, price ?? null, file ?? null]) : null;
  const [answer, setAnswer] = useState<{ key: string; notice: FeeNotice | null } | null>(null);

  useEffect(() => {
    if (!key) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      api.post<{ notice: FeeNotice | null }>('/api/ads/fee-check', { category, price: price ?? null, file }, controller.signal)
        .then((res) => { if (!controller.signal.aborted) setAnswer({ key, notice: res.notice ?? null }); })
        .catch(() => { if (!controller.signal.aborted) setAnswer({ key, notice: null }); });
    }, FEE_CHECK_DELAY_MS);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [key, category, price, file]);

  return answer && answer.key === key ? answer.notice : null;
}
