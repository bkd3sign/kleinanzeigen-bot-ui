import { describe, it, expect, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { applyThemeColor, THEME_COLORS } from '../theme-color';

const metas = () => document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]');

beforeEach(() => {
  document.head.innerHTML = '<meta name="theme-color" content="#000000">';
});

describe('applyThemeColor', () => {
  it('sets the single theme-color meta to the light and dark background', () => {
    applyThemeColor('light');
    expect(metas()).toHaveLength(1);
    expect(metas()[0].content).toBe(THEME_COLORS.light);
    applyThemeColor('dark');
    expect(metas()).toHaveLength(1);
    expect(metas()[0].content).toBe(THEME_COLORS.dark);
  });

  it('creates the meta when the page has none', () => {
    document.head.innerHTML = '';
    applyThemeColor('light');
    expect(metas()).toHaveLength(1);
    expect(metas()[0].content).toBe(THEME_COLORS.light);
  });

  it('drops a media query so the in-app theme wins over the OS setting', () => {
    document.head.innerHTML = '<meta name="theme-color" content="#000" media="(prefers-color-scheme: dark)">';
    applyThemeColor('light');
    expect(metas()[0].hasAttribute('media')).toBe(false);
  });

  it('matches the background tokens of both themes', () => {
    const tokens = readFileSync('src/styles/tokens.css', 'utf8');
    const values = [...tokens.matchAll(/--bg-primary:\s*(#[0-9a-f]{6})/gi)].map((x) => x[1].toLowerCase());
    expect(values).toContain(THEME_COLORS.dark);
    expect(values).toContain(THEME_COLORS.light);
  });

  it('matches the static offline page, which cannot read the tokens', () => {
    const offline = readFileSync('public/offline.html', 'utf8').toLowerCase();
    expect(offline).toContain(`--bg-primary: ${THEME_COLORS.dark}`);
    expect(offline).toContain(`--bg-primary: ${THEME_COLORS.light}`);
  });
});
