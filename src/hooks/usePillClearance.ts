import { useLayoutEffect, type RefObject } from 'react';

/** Custom property on `<html>`: the bottom space the floating job/update pill covers (AppShell pads its content by it). */
export const PILL_CLEARANCE_VAR = '--pill-clearance';

/**
 * Publish how much of the viewport bottom the floating pill covers (its height plus its distance to the edge), so the
 * page content can end above it. Only while the pill is shown (`active`); `variant` re-measures when another pill
 * element takes the slot (jobs ↔ update).
 */
export function usePillClearance(ref: RefObject<HTMLElement | null>, active: boolean, variant: string): void {
  useLayoutEffect(() => {
    const el = ref.current;
    const root = document.documentElement;
    if (!active || !el) return undefined;
    const apply = () => root.style.setProperty(PILL_CLEARANCE_VAR, `${Math.ceil(window.innerHeight - el.getBoundingClientRect().top)}px`);
    apply();
    const observer = new ResizeObserver(apply);
    observer.observe(el);
    window.addEventListener('resize', apply);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', apply);
      root.style.removeProperty(PILL_CLEARANCE_VAR);
    };
  }, [ref, active, variant]);
}
