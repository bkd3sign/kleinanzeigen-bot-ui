'use client';

import { useCallback, useEffect, useSyncExternalStore } from 'react';
import { applyThemeColor, applyThemeFavicon, type ThemeName } from '@/lib/pwa/theme-color';

export type Theme = 'dark' | 'light' | 'system';

const THEMES: readonly Theme[] = ['light', 'dark', 'system'];
const SYSTEM_LIGHT = '(prefers-color-scheme: light)';
const CHANGE_EVENT = 'app-theme-change';

/** The saved choice; nothing saved or an unknown value means the computer's setting. */
function readTheme(): Theme {
  const saved = localStorage.getItem('theme');
  return THEMES.includes(saved as Theme) ? (saved as Theme) : 'system';
}

/** One shared choice for every switch (header button, phone menu, other tabs). */
function subscribe(onChange: () => void): () => void {
  const onStorage = (e: StorageEvent) => { if (e.key === 'theme') onChange(); };
  window.addEventListener(CHANGE_EVENT, onChange);
  window.addEventListener('storage', onStorage);
  return () => {
    window.removeEventListener(CHANGE_EVENT, onChange);
    window.removeEventListener('storage', onStorage);
  };
}

/** The theme the page shows: the choice itself, or the computer's setting for `system`. */
export function resolveTheme(theme: Theme): ThemeName {
  if (theme !== 'system') return theme;
  return window.matchMedia(SYSTEM_LIGHT).matches ? 'light' : 'dark';
}

function applyResolved(theme: Theme): void {
  const resolved = resolveTheme(theme);
  document.documentElement.setAttribute('data-theme', resolved);
  applyThemeColor(resolved);
  applyThemeFavicon(resolved);
}

export function useTheme() {
  // The server has no stored choice; the client reads it on hydration (the inline theme script already painted it)
  const theme = useSyncExternalStore(subscribe, readTheme, () => 'system' as Theme);

  // `system` follows the computer live; the listener re-checks the stored choice, so a fixed theme is never overridden
  useEffect(() => {
    if (theme !== 'system') return;
    const query = window.matchMedia(SYSTEM_LIGHT);
    const follow = () => { if (readTheme() === 'system') applyResolved('system'); };
    query.addEventListener('change', follow);
    return () => query.removeEventListener('change', follow);
  }, [theme]);

  // Another tab changed the choice: show it here too
  useEffect(() => {
    const onStorage = (e: StorageEvent) => { if (e.key === 'theme') applyResolved(readTheme()); };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  const setTheme = useCallback((newTheme: Theme) => {
    localStorage.setItem('theme', newTheme);
    applyResolved(newTheme);
    window.dispatchEvent(new Event(CHANGE_EVENT));
  }, []);

  return { theme, setTheme };
}
