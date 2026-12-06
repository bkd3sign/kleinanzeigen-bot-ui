/**
 * Background colors of the two themes (`--bg-primary` in tokens.css). The manifest and the status bar
 * need literal values: neither can read CSS variables. A test keeps them in step with the tokens.
 */
export const THEME_COLORS = { dark: '#18181a', light: '#f8f9fb' } as const;

export type ThemeName = keyof typeof THEME_COLORS;

/** Favicon per in-app theme: the orange tile in light, the dark tile in dark (not the system setting). */
export const THEME_FAVICONS: Record<ThemeName, string> = { light: '/favicon.svg', dark: '/favicon-dark.svg' };

/** Point the tab icon at the in-app theme; creates the link when the page has none. */
export function applyThemeFavicon(theme: ThemeName): void {
  let link = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
  if (!link) {
    link = document.createElement('link');
    link.rel = 'icon';
    link.type = 'image/svg+xml';
    document.head.appendChild(link);
  }
  link.href = THEME_FAVICONS[theme];
}

/**
 * Point the browser / status bar color at the in-app theme. The app has its own switcher, so
 * `prefers-color-scheme` alone would be wrong: a media-qualified meta is turned into a plain one.
 */
export function applyThemeColor(theme: ThemeName): void {
  const color = THEME_COLORS[theme];
  const metas = document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]');
  if (metas.length === 0) {
    const meta = document.createElement('meta');
    meta.name = 'theme-color';
    meta.content = color;
    document.head.appendChild(meta);
    return;
  }
  metas.forEach((meta) => {
    meta.content = color;
    meta.removeAttribute('media');
  });
}
