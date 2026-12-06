import { describe, it, expect } from 'vitest';
import { getDropIntent } from '../dropIntent';

describe('getDropIntent', () => {
  // Chromium attaches the dragged <img> as a File, so a tile drag also carries files.
  it('treats a gallery tile drag as reorder even when Chromium adds a file', () => {
    expect(getDropIntent(true, 1)).toBe('reorder');
  });

  it('uploads files dropped from outside the gallery', () => {
    expect(getDropIntent(false, 3)).toBe('upload');
  });

  it('ignores drops without files and without a tile drag', () => {
    expect(getDropIntent(false, 0)).toBe('ignore');
  });
});
