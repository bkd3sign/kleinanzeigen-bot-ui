import { describe, it, expect } from 'vitest';
import { DEFAULT_LAYOUT as TOUR_DEFAULT, LOOKS } from '../../../../.github/scripts/ui-check/widgets.mjs';
import { DEFAULT_LAYOUT, WIDGET_META } from '../widget-meta';

describe('UI tour widget list', () => {
  it('lists every look of WIDGET_META in board order with its family, sizes and default size', () => {
    expect(LOOKS).toEqual(WIDGET_META.map((w) => ({
      id: w.id, family: w.family, sizes: w.sizes.join(''), defaultSize: w.defaultSize,
    })));
  });

  it('builds the same standard arrangement as the app', () => {
    expect(TOUR_DEFAULT).toEqual(DEFAULT_LAYOUT);
  });
});
