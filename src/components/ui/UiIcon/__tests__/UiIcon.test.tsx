import { describe, it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { UiIcon, UI_ICON_NAMES, ICON_PX, type UiIconName } from '../UiIcon';

const html = (el: React.ReactElement) => renderToStaticMarkup(el);

describe('UiIcon', () => {
  it('renders every registered name with at least one drawing element', () => {
    expect(UI_ICON_NAMES.length).toBeGreaterThan(100);
    for (const name of UI_ICON_NAMES) {
      expect(html(<UiIcon name={name} />), name).toMatch(/<(path|line|circle|rect|polyline|polygon)\b/);
    }
  });

  it('keeps the defaults of the original icons', () => {
    expect(html(<UiIcon name="close" />)).toBe(
      '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 6L18 18M18 6L6 18"></path></svg>',
    );
    expect(html(<UiIcon name="more" size="xs" />)).toContain('stroke-width="3"');
    expect(html(<UiIcon name="check" size="xs-minus" />)).toContain('stroke-width="2.5"');
    expect(html(<UiIcon name="plus" size="lg" />)).toContain('width="20" height="20"');
  });

  it('maps every named size to the pixel value of its --icon-* token', () => {
    const css = readFileSync(join(process.cwd(), 'src/styles/tokens.css'), 'utf8');
    const tokens = Object.fromEntries([...css.matchAll(/^\s*--icon-([\w-]+):\s*(\d+)px;/gm)].map((m) => [m[1], Number(m[2])]));
    expect(ICON_PX).toEqual(tokens);
  });

  it('keeps the exact element kinds instead of converting them to paths', () => {
    const image = html(<UiIcon name="image" />);
    expect(image).toContain('<rect x="3" y="3" width="18" height="18" rx="2" ry="2">');
    expect(image).toContain('<circle cx="8.5" cy="8.5" r="1.5">');
    expect(image).toContain('<polyline points="21 15 16 10 5 21">');
  });

  it('keeps geometry variants of one motif separate', () => {
    const a = html(<UiIcon name="alertCircle" />);
    const b = html(<UiIcon name="info" />);
    expect(a).not.toBe(b);
    expect(a).toContain('<line x1="12" y1="16" x2="12.01" y2="16">');
    expect(b).toContain('<line x1="12" y1="8" x2="12.01" y2="8">');
  });

  it('overrides presentation per site', () => {
    const out = html(<UiIcon name="info" size="4xl" strokeWidth={1.5} className="x" strokeLinecap={null} strokeLinejoin={null} stroke="var(--green)" fill="currentColor" viewBox="0 0 12 12" />);
    expect(out).toContain('width="48" height="48" viewBox="0 0 12 12" fill="currentColor" stroke="var(--green)" stroke-width="1.5" class="x"');
    expect(out).not.toContain('stroke-linecap');
    expect(out).not.toContain('stroke-linejoin');
  });

  it('omits size and presentation attributes in bare mode and lets CSS draw the icon', () => {
    const out = html(<UiIcon name="plusLines" bare className="icon" />);
    expect(out).toContain('<svg viewBox="0 0 24 24" class="icon" aria-hidden="true">');
    expect(html(<UiIcon name="plusLines" bare strokeWidth={2} />)).toContain('stroke-width="2"');
    expect(html(<UiIcon name="plus" size={null} />)).not.toContain('width="16"');
  });

  it('renders data-driven paths', () => {
    const out = html(<UiIcon paths={['M1 1h2', 'M3 3h4']} size="xs" />);
    expect(out).toContain('<path d="M1 1h2"></path><path d="M3 3h4"></path>');
    expect(out).toContain('width="14" height="14"');
  });

  it('is decorative unless it has a title', () => {
    expect(html(<UiIcon name="info" />)).toContain('aria-hidden="true"');
    const named = html(<UiIcon name="info" title="Hinweis" />);
    expect(named).toContain('role="img"');
    expect(named).toContain('<title>Hinweis</title>');
    expect(named).not.toContain('aria-hidden');
  });

  it('has the names the consumers rely on', () => {
    const needed: UiIconName[] = ['image', 'warning', 'edit', 'lock', 'bolt', 'info', 'filter', 'heart', 'download', 'chat', 'trash', 'calendar', 'pin', 'user', 'users', 'clock', 'logout', 'file', 'terminal', 'checkCircle', 'settings', 'sun', 'moon'];
    for (const name of needed) expect(UI_ICON_NAMES).toContain(name);
  });
});
