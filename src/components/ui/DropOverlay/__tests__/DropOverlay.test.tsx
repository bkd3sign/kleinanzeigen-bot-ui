import { describe, it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { DropOverlay } from '../DropOverlay';

describe('DropOverlay', () => {
  it('shows the default label', () => {
    expect(renderToStaticMarkup(<DropOverlay />)).toContain('Bilder hier ablegen');
  });

  it('shows a custom label', () => {
    expect(renderToStaticMarkup(<DropOverlay label="Dateien hier ablegen" />)).toContain('Dateien hier ablegen');
  });
});
