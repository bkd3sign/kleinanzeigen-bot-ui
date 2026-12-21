import { useCallback, useState } from 'react';
import { useTheme, type Theme } from '@/hooks/useTheme';
import { isViewTransitionActive } from '@/lib/pwa/view-transition';

/** Order of the theme button: each click moves one step on. */
const NEXT_THEME: Record<Theme, Theme> = { light: 'dark', dark: 'system', system: 'light' };

export interface ThemeToggle {
  /** The saved choice. */
  theme: Theme;
  /** The choice the next click switches to. */
  next: Theme;
  animating: boolean;
  toggle: (origin?: HTMLElement | null) => void;
  /** Switches to a given choice (the drawer's three-way control) with the same reveal; the current choice is a no-op. */
  set: (theme: Theme, origin?: HTMLElement | null) => void;
}

/**
 * Theme switch with the circle-reveal view transition, shared by the header button (`toggle`: light → dark → system)
 * and the phone drawer's three-way control (`set`). The reveal starts from the centre of the clicked element.
 */
export function useThemeToggle(): ThemeToggle {
  const { theme, setTheme } = useTheme();
  const [animating, setAnimating] = useState(false);
  const next = NEXT_THEME[theme];

  const set = useCallback((target: Theme, origin?: HTMLElement | null) => {
    if (target === theme) return;
    setAnimating(true);
    setTimeout(() => setAnimating(false), 500);

    if (
      origin &&
      typeof document.startViewTransition === 'function' &&
      !isViewTransitionActive() &&
      !window.matchMedia('(prefers-reduced-motion: reduce)').matches
    ) {
      const rect = origin.getBoundingClientRect();
      const x = rect.left + rect.width / 2;
      const y = rect.top + rect.height / 2;
      const radius = Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y));

      // CSS custom properties for the clip-path animation
      document.documentElement.style.setProperty('--reveal-x', `${x}px`);
      document.documentElement.style.setProperty('--reveal-y', `${y}px`);
      document.documentElement.style.setProperty('--reveal-radius', `${radius}px`);

      document.startViewTransition(() => {
        setTheme(target);
      });
    } else {
      // Instant switch when the View Transitions API is unavailable
      setTheme(target);
    }
  }, [theme, setTheme]);

  const toggle = useCallback((origin?: HTMLElement | null) => set(next, origin), [set, next]);

  return { theme, next, animating, toggle, set };
}
