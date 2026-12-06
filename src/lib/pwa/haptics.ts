export type HapticKind = 'success' | 'error' | 'tap';

const PATTERNS: Record<HapticKind, number | number[]> = {
  success: 10,
  error: [30, 40, 30],
  tap: 8,
};

/** A short vibration for feedback; silent where unsupported (iOS) or when the user prefers reduced motion. */
export function haptic(kind: HapticKind): void {
  if (typeof navigator === 'undefined' || typeof navigator.vibrate !== 'function') return;
  if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
  navigator.vibrate(PATTERNS[kind]);
}
