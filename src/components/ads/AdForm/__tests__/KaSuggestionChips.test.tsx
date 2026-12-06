// @vitest-environment node
import { describe, it, expect, vi } from 'vitest';
import type { ReactElement, ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { KaSuggestionChips } from '../KaSuggestionChips';

const ka = {
  status: 'ok' as const,
  suggestions: [
    { id: '161/173/apple', level: null, label: 'Elektronik → Smartphones → Apple' },
    { id: null, level: '161/278', label: 'Elektronik → Laptops & Notebooks' },
    { id: '161/173/sonstige', level: null, label: 'Elektronik → Smartphones → Sonstige' },
    { id: null, level: null, label: 'Elektronik → Unbekannt' },
  ],
};
const render = (props: Partial<Parameters<typeof KaSuggestionChips>[0]> = {}) =>
  renderToStaticMarkup(<KaSuggestionChips ka={ka} category="" onPick={() => {}} onOpenLevel={() => {}} {...props} />);

describe('KaSuggestionChips', () => {
  it('chips show the usable suggestions, the grey one is not rendered', () => {
    const html = render();
    expect(html).toContain('Kleinanzeigen schlägt vor:');
    expect(html.match(/<button/g)).toHaveLength(3);
    expect(html).toContain('Elektronik → Smartphones → Apple');
    expect(html).toContain('Elektronik → Laptops &amp; Notebooks');
    expect(html).not.toContain('Unbekannt');
  });

  it('leaf chip sets the category, level chip opens the picker', () => {
    const onPick = vi.fn();
    const onOpenLevel = vi.fn();
    const tree = KaSuggestionChips({ ka, category: '', onPick, onOpenLevel }) as ReactElement<{ children: ReactNode[] }>;
    const buttons = tree.props.children[1] as Array<ReactElement<{ onClick: () => void }>>;
    buttons[0].props.onClick();
    expect(onPick).toHaveBeenCalledExactlyOnceWith('161/173/apple');
    buttons[1].props.onClick();
    expect(onOpenLevel).toHaveBeenCalledExactlyOnceWith('161/278');
    expect(onPick).toHaveBeenCalledTimes(1);
    buttons[2].props.onClick();
    expect(onPick).toHaveBeenLastCalledWith('161/173/sonstige');
    expect(buttons).toHaveLength(3);
  });

  it('no rendered chip is disabled unless the category is locked', () => {
    for (const button of render().match(/<button[^>]*>/g)!) expect(button).not.toContain('disabled');
  });

  it('only grey chips renders nothing at all', () => {
    expect(render({ ka: { status: 'ok', suggestions: [{ id: null, level: null, label: 'Elektronik → Unbekannt' }] } })).toBe('');
  });

  it('chip matching the chosen category is highlighted', () => {
    const buttons = render({ category: '161/173/apple' }).match(/<button[^>]*>/g)!;
    expect(buttons[0]).toContain('aria-pressed="true"');
    expect(buttons[2]).toContain('aria-pressed="false"');
    expect(render({ category: '' })).not.toContain('aria-pressed="true"');
  });

  it('a locked category disables every chip', () => {
    for (const button of render({ disabled: true }).match(/<button[^>]*>/g)!) expect(button).toContain('disabled');
  });

  it('renders nothing when Kleinanzeigen has no suggestions, whatever the reason (not logged in, refused, unreachable)', () => {
    for (const status of ['ok', 'no-session', 'expired', 'blocked', 'unreachable', 'format-changed', 'not-asked'] as const) {
      expect(render({ ka: { status, suggestions: [] } })).toBe('');
    }
  });
});
