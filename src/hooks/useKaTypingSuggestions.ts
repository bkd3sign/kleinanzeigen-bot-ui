'use client';

import { useEffect, useRef, type MutableRefObject } from 'react';
import { suggestKaChips } from '@/lib/ads/category-suggest';
import type { KaSuggestionChips } from '@/lib/ka/suggestions';

export const TYPING_DEBOUNCE_MS = 250;
export const TYPING_MIN_TITLE_LENGTH = 3;
// Answers that will not change by asking again for another title: no session, refused, changed format.
const STICKY: KaSuggestionChips['status'][] = ['no-session', 'expired', 'blocked', 'format-changed'];

/** True when the last answer says Kleinanzeigen cannot be asked with this session (typing must not ask again). */
export function isKaSessionRefused(status: KaSuggestionChips['status'] | null): boolean {
  return status !== null && STICKY.includes(status);
}

interface KaTypingInput {
  /** True while no AI answers on blur (no key, or its last call failed) and the Kleinanzeigen session is usable. */
  enabled: boolean;
  title: string;
  /** Receives the answer for the title it was asked for; never called for a replaced title. */
  onAnswer: (ka: KaSuggestionChips) => void;
  /** The title became too short: Kleinanzeigen's own form clears its suggestions then, so do we. */
  onClear: () => void;
}

/**
 * Category suggestions while the title is typed (250 ms after the last keystroke, from 3 characters, cleared below).
 * Asks only after a real change of the trimmed title, drops answers of replaced titles and keeps the last chips on failure.
 * Returns the title last asked for (the blur sets it too), so nothing is asked twice.
 */
export function useKaTypingSuggestions({ enabled, title, onAnswer, onClear }: KaTypingInput): MutableRefObject<string | null> {
  const trimmedTitle = title.trim();
  const asked = useRef<string | null>(null);
  const seen = useRef(trimmedTitle);
  const latestTitle = useRef(trimmedTitle);
  const enabledNow = useRef(enabled);
  const answer = useRef(onAnswer);
  const clear = useRef(onClear);
  latestTitle.current = trimmedTitle;
  enabledNow.current = enabled;
  answer.current = onAnswer;
  clear.current = onClear;

  // Keyed on the trimmed title only: a space typed inside the pause must not restart it, and a flip of
  // `enabled` must neither ask nor drop a pending request (a refused session stops it when it fires).
  useEffect(() => {
    const changed = seen.current !== trimmedTitle;
    seen.current = trimmedTitle;
    if (!enabledNow.current || !changed) return;
    if (trimmedTitle.length < TYPING_MIN_TITLE_LENGTH) {
      if (asked.current !== null) {
        asked.current = null;
        clear.current();
      }
      return;
    }
    if (trimmedTitle === asked.current?.trim()) return;
    const timer = setTimeout(async () => {
      // The blur may have asked for this title meanwhile, or the session was refused during the pause.
      if (!enabledNow.current || trimmedTitle === asked.current?.trim()) return;
      asked.current = trimmedTitle;
      const ka = await suggestKaChips(trimmedTitle);
      if (ka && latestTitle.current === trimmedTitle) answer.current(ka);
    }, TYPING_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [trimmedTitle]);

  return asked;
}
