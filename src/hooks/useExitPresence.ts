'use client';

import { useCallback, useEffect, useState, type AnimationEvent } from 'react';

/** Safety net when `animationend` never arrives (hidden tab, display: none): longer than the exit animation. */
const EXIT_FALLBACK_MS = 400;

interface ExitPresence {
  /** Render the surface: it is open, or its exit animation is still running. */
  render: boolean;
  /** Apply the exit animation class. */
  closing: boolean;
  /** Put on the animated element: unmounts once its own exit animation ends. */
  onAnimationEnd: (e: AnimationEvent<HTMLElement>) => void;
}

/**
 * Keeps a surface mounted while its exit animation plays after `open` turned false.
 * Without animation support (jsdom) it unmounts at once; callbacks of the owner never wait for it.
 */
export function useExitPresence(open: boolean): ExitPresence {
  const [mounted, setMounted] = useState(open);
  if (open && !mounted) setMounted(true);

  const canAnimate = typeof document !== 'undefined' && typeof document.documentElement.animate === 'function';
  const closing = !open && mounted && canAnimate;

  useEffect(() => {
    if (!closing) return;
    const timer = setTimeout(() => setMounted(false), EXIT_FALLBACK_MS);
    return () => clearTimeout(timer);
  }, [closing]);

  const onAnimationEnd = useCallback((e: AnimationEvent<HTMLElement>) => {
    if (closing && e.target === e.currentTarget) setMounted(false);
  }, [closing]);

  return { render: open || closing, closing, onAnimationEnd };
}
