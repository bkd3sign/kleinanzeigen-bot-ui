// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { CategorySuggestHint } from '../CategorySuggestHint';

describe('CategorySuggestHint', () => {
  it('spinner text shows while resolving', () => {
    const html = renderToStaticMarkup(<CategorySuggestHint hint={{ kind: 'loading' }} />);
    expect(html).toContain('Kategorie wird bestimmt …');
  });

  it('names who chose the category', () => {
    expect(renderToStaticMarkup(<CategorySuggestHint hint={{ kind: 'chosen', source: 'ai' }} />)).toContain('von KI gewählt');
    expect(renderToStaticMarkup(<CategorySuggestHint hint={{ kind: 'chosen', source: null }} />)).toBe('');
  });

  it('asks the user to pick when nothing was found', () => {
    expect(renderToStaticMarkup(<CategorySuggestHint hint={{ kind: 'none' }} />)).toContain('bitte selbst wählen');
  });

  it('hides the pick-by-hand line when Kleinanzeigen chips are there, the chips are the answer', () => {
    expect(renderToStaticMarkup(<CategorySuggestHint hint={{ kind: 'none' }} hasKaChips />)).toBe('');
    expect(renderToStaticMarkup(<CategorySuggestHint hint={{ kind: 'none' }} hasKaChips={false} />)).toContain('bitte selbst wählen');
  });

  it('keeps the spinner while chips are already there', () => {
    expect(renderToStaticMarkup(<CategorySuggestHint hint={{ kind: 'loading' }} hasKaChips />)).toContain('Kategorie wird bestimmt');
  });
});
