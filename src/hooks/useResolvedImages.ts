'use client';

import { useEffect, useRef, useState } from 'react';
import { api } from '@/lib/api/client';

/**
 * The image files of an ad on disk: glob patterns (e.g. "*.jpg") of the ad file resolved to real names; `null` until the
 * list for exactly this `file` is known. An answer arriving late for a previous `file` is dropped.
 */
export function useResolvedImages(file: string, ad: { images?: string[] } | null | undefined): string[] | null {
  const [resolved, setResolved] = useState<{ file: string; images: string[] } | null>(null);
  const adImagesRef = useRef(ad?.images);
  adImagesRef.current = ad?.images;
  const hasAd = !!ad;

  useEffect(() => {
    if (!file || !hasAd) return;
    let stale = false;
    api.get<{ images: string[] }>(`/api/images/list?file=${encodeURIComponent(file)}`)
      .then((r) => { if (!stale) setResolved({ file, images: r.images }); })
      .catch(() => { if (!stale) setResolved({ file, images: adImagesRef.current ?? [] }); });
    return () => { stale = true; };
  }, [file, hasAd]);

  return resolved?.file === file ? resolved.images : null;
}
