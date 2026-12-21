'use client';

import { useCallback, useRef, type ClipboardEvent, type KeyboardEvent, type RefObject } from 'react';

/**
 * Auto-growing textarea: resets the height on every input and takes the content height,
 * capped at `maxHeight`. Returns handlers to spread onto the textarea; the ref must be
 * the textarea's own ref.
 */
export function useAutoGrowTextarea(maxHeight: number, ref: RefObject<HTMLTextAreaElement | null>) {
  const adjust = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = Math.min(el.scrollHeight, maxHeight) + 'px';
  }, [ref, maxHeight]);

  const reset = useCallback(() => {
    const el = ref.current;
    if (el) el.style.height = 'auto';
  }, [ref]);

  return { adjust, reset };
}

/**
 * Image paste for a prompt field: takes the clipboard's files, hands them to `addFiles`
 * and suppresses the default paste; a text-only paste passes through unchanged.
 */
export function useImagePaste(addFiles: (files: File[]) => void) {
  const handlePaste = useCallback((e: ClipboardEvent<HTMLElement>) => {
    const all = Array.from(e.clipboardData?.files || []);
    if (!all.length) return;
    e.preventDefault();
    addFiles(all);
  }, [addFiles]);

  return handlePaste;
}

/** Enter sends, Shift+Enter inserts a line break — the one keydown contract of every prompt field. */
export function useEnterToSend(onSend: () => void) {
  const handleKeyDown = useCallback((e: KeyboardEvent<HTMLElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      onSend();
    }
  }, [onSend]);

  return handleKeyDown;
}
