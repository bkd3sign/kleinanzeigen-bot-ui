import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { Sparkline } from '../Sparkline';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let root: Root;
let host: HTMLElement;
beforeEach(() => {
  host = document.createElement('div');
  root = createRoot(host);
});
afterEach(async () => { await act(async () => { root.unmount(); }); });

const render = (area?: boolean) => act(async () => { root.render(<Sparkline values={[1, 3, 2, 5]} tone="green" label="Aufrufe" area={area} />); });

describe('Sparkline', () => {
  it('draws only the line by default', async () => {
    await render();
    expect(host.querySelector('polyline')).not.toBeNull();
    expect(host.querySelector('[class*="area"]')).toBeNull();
  });

  it('Sparkline area fills under the line', async () => {
    await render(true);
    const area = host.querySelector('polygon[class*="area"]')!;
    const line = host.querySelector('polyline')!;
    expect(area).not.toBeNull();
    // The area follows the line's points and closes along the bottom edge.
    const linePoints = line.getAttribute('points')!;
    expect(area.getAttribute('points')!.startsWith(linePoints)).toBe(true);
    expect(area.getAttribute('points')!.endsWith('100,32 0,32')).toBe(true);
    expect(host.querySelector('svg')?.getAttribute('aria-label')).toBe('Aufrufe');
    expect(line.getAttribute('vector-effect')).toBe('non-scaling-stroke');
  });
});
