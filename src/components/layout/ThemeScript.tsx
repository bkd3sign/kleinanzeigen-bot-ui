import { THEME_COLORS, THEME_FAVICONS } from '@/lib/pwa/theme-color';

/**
 * Inline script that runs before React hydration and sets the theme on <html> (no flash of wrong theme); it also points the
 * status bar color (`theme-color` meta) and the tab icon at that theme on every page, and marks the installed app with
 * `html[data-standalone]` (iOS sets `navigator.standalone` but does not reliably match `display-mode: standalone`).
 * Its content is built from constants only, so dangerouslySetInnerHTML takes no user input.
 */
export function ThemeScript() {
  const script = `
    (function() {
      try {
        var t = localStorage.getItem('theme');
        // Only the three known choices; anything else (or nothing) means the computer's setting
        if (t !== 'light' && t !== 'dark') {
          t = window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
        }
        document.documentElement.setAttribute('data-theme', t);
        if (navigator.standalone === true || window.matchMedia('(display-mode: standalone)').matches) {
          document.documentElement.setAttribute('data-standalone', 'true');
        }
        var colors = ${JSON.stringify(THEME_COLORS)};
        // This script is the only owner of the theme-color meta (the layout's viewport sets none): Next re-creates
        // a meta it renders on every client navigation, which would bring the dark default back.
        var paint = function() {
          var metas = document.querySelectorAll('meta[name="theme-color"]');
          if (metas.length === 0) {
            var meta = document.createElement('meta');
            meta.name = 'theme-color';
            document.head.appendChild(meta);
            metas = [meta];
          }
          for (var i = 0; i < metas.length; i++) { metas[i].setAttribute('content', colors[t] || colors.dark); metas[i].removeAttribute('media'); }
        };
        paint();
        // Sole owner of the tab icon too: the in-app theme picks it, not the system setting
        var icons = ${JSON.stringify(THEME_FAVICONS)};
        var link = document.querySelector('link[rel="icon"]');
        if (!link) { link = document.createElement('link'); link.rel = 'icon'; link.type = 'image/svg+xml'; document.head.appendChild(link); }
        link.href = icons[t] || icons.dark;
      } catch(e) {}
    })();
  `;
  // Safe: script is built from constants, no user input involved
  return <script dangerouslySetInnerHTML={{ __html: script }} />;
}
