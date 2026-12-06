'use client';

import { useEffect, useState } from 'react';
import { useToast } from '@/components/ui';
import { normalizeImages } from '@/lib/images/normalize-client';
import { deleteShare, readShare, summarizeShare } from '@/lib/pwa/share-inbox';

export interface SharedContent {
  /** Photos shared to the app, already normalized (B3). */
  files: File[];
  title: string;
  /** Shared text; a shared link follows on its own line. */
  text: string;
  loading: boolean;
}

const NOTHING: SharedContent = { files: [], title: '', text: '', loading: false };

/**
 * Photos and text of one share (`?shared=<id>`). Reads the entries from the share inbox, runs the photos through
 * `normalizeImages` and deletes the entries afterwards. Only the page that finally consumes a share calls this with
 * `enabled`; until then the choice dialog uses `useSharedSummary`, which leaves everything in place.
 */
export function useSharedContent(id: string | null, { enabled = true }: { enabled?: boolean } = {}): SharedContent {
  const { toast } = useToast();
  const [loaded, setLoaded] = useState<(SharedContent & { id: string }) | null>(null);

  useEffect(() => {
    if (!id || !enabled) return;
    let cancelled = false;
    void (async () => {
      try {
        const raw = await readShare(id);
        const { files, errors } = await normalizeImages(raw.files);
        if (cancelled) return;
        if (errors.length > 0) toast('error', errors.join(' · '));
        await deleteShare(id);
        setLoaded({ id, files, title: raw.meta.title, text: raw.meta.text, loading: false });
      } catch {
        if (cancelled) return;
        toast('error', 'Geteilte Inhalte konnten nicht geladen werden.');
        setLoaded({ id, ...NOTHING });
      }
    })();
    return () => { cancelled = true; };
    // toast is stable in practice; a new identity must not re-read a share that is already consumed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, enabled]);

  if (!id || !enabled) return NOTHING;
  // Until the result for this id is in, the page must wait: the render before the effect runs counts as loading too.
  if (loaded?.id !== id) return { ...NOTHING, loading: true };
  return { files: loaded.files, title: loaded.title, text: loaded.text, loading: false };
}

/** What a share holds (photo count, text yes/no) without touching it: the choice dialog reads this. */
export function useSharedSummary(id: string | null): { count: number; hasText: boolean; loading: boolean } {
  const [summary, setSummary] = useState<{ id: string; count: number; hasText: boolean } | null>(null);

  useEffect(() => {
    if (!id) return;
    let cancelled = false;
    summarizeShare(id)
      .then((s) => { if (!cancelled) setSummary({ id, ...s }); })
      .catch(() => { if (!cancelled) setSummary({ id, count: 0, hasText: false }); });
    return () => { cancelled = true; };
  }, [id]);

  if (!id) return { count: 0, hasText: false, loading: false };
  if (summary?.id !== id) return { count: 0, hasText: false, loading: true };
  return { count: summary.count, hasText: summary.hasText, loading: false };
}
