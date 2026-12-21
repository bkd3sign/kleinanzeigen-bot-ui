// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

// The z-index tokens are one ladder: a layer higher up the list always covers one lower down. Folding or renumbering
// steps must keep this order.

const ROOT = fileURLToPath(new URL('../..', import.meta.url));

const ORDER = [
  'z-base', 'z-local-1', 'z-local-2', 'z-local-3', 'z-elevated', 'z-dropdown', 'z-chrome', 'z-header', 'z-sticky',
  'z-sidebar', 'z-job-pill', 'z-bulk-actions', 'z-drawer-backdrop', 'z-drawer', 'z-modal', 'z-toast', 'z-tooltip', 'z-fullscreen',
];

describe('z-index tokens', () => {
  const css = readFileSync(join(ROOT, 'src/styles/tokens.css'), 'utf8');
  const value = (name: string) => {
    const m = css.match(new RegExp(`--${name}:\\s*(\\d+);`));
    return m ? Number(m[1]) : NaN;
  };

  it('stack header < dropdown menus < dialogs < toasts < tooltips < full-screen layers', () => {
    const values = ORDER.map(value);
    expect(values.filter((v) => Number.isNaN(v)), `missing token in tokens.css: ${ORDER.filter((n) => Number.isNaN(value(n))).join(', ')}`).toEqual([]);
    values.forEach((v, i) => { if (i > 0) expect(v, `${ORDER[i]} must sit above ${ORDER[i - 1]}`).toBeGreaterThan(values[i - 1]); });
  });

  it('declares no z step the ladder does not know', () => {
    const declared = [...css.matchAll(/^\s*--(z-[\w-]+):\s*\d+;/gm)].map((m) => m[1]);
    expect(declared.filter((n) => !ORDER.includes(n))).toEqual([]);
  });
});
