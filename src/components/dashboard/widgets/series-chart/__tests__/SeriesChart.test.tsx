import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { SeriesChart } from '../SeriesChart';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
// The chart measures its box, which jsdom cannot provide: it falls back to its default size.
Object.assign(globalThis, { ResizeObserver: class { observe() {} unobserve() {} disconnect() {} } });

const SERIES = [
  { key: 'a', label: 'A', color: 'red', values: [1, 4, 2, 8] },
  { key: 'b', label: 'B', color: 'blue', values: [3, 3, 5, 6] },
];
const LABELS = ['1', '2', '3', '4'];

let root: Root;
let host: HTMLElement;
beforeEach(() => {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => { root.unmount(); });
  host.remove();
});

const paths = async (props: { bars?: boolean; baseline?: 'zero' | 'range' }) => {
  await act(async () => { root.render(<SeriesChart series={SERIES} labels={LABELS} ariaLabel="x" {...props} />); });
  return [...host.querySelectorAll('svg path')].map((p) => p.getAttribute('d'));
};

describe('SeriesChart bars in bands', () => {
  it('keeps every bar of 13 inside the plot, right of the y labels', async () => {
    const values = Array.from({ length: 13 }, (_, i) => i + 1);
    await act(async () => {
      root.render(<SeriesChart series={[{ key: 'a', label: 'A', color: 'red', values }]} labels={values.map(String)} ariaLabel="x" bars band />);
    });
    const rects = [...host.querySelectorAll('svg rect')];
    expect(rects).toHaveLength(13);
    // Default box: 700 wide, plot from x = 32 to 696
    for (const r of rects) {
      const x = Number(r.getAttribute('x'));
      expect(x).toBeGreaterThanOrEqual(32);
      expect(x + Number(r.getAttribute('width'))).toBeLessThanOrEqual(696);
    }
  });
});

// Expected strings are the ones the chart drew before it learned about gaps.
describe('SeriesChart without gaps', () => {
  it('draws one area and one solid line per series, zero baseline', async () => {
    expect(await paths({})).toEqual([
      'M32.0,206.8L253.3,125.0L474.7,179.5L696.0,16.0L696.0,234.0L32.0,234.0Z',
      'M32.0,206.8L253.3,125.0L474.7,179.5L696.0,16.0',
      'M32.0,125.0L253.3,125.0L474.7,52.3L696.0,16.0L696.0,234.0L32.0,234.0Z',
      'M32.0,125.0L253.3,125.0L474.7,52.3L696.0,16.0',
    ]);
    expect(host.querySelector('[class*="gapLine"]')).toBeNull();
  });

  it('draws the same for a range baseline', async () => {
    expect(await paths({ baseline: 'range' })).toEqual([
      'M32.0,234.0L253.3,140.6L474.7,202.9L696.0,16.0L696.0,234.0L32.0,234.0Z',
      'M32.0,234.0L253.3,140.6L474.7,202.9L696.0,16.0',
      'M32.0,234.0L253.3,234.0L474.7,88.7L696.0,16.0L696.0,234.0L32.0,234.0Z',
      'M32.0,234.0L253.3,234.0L474.7,88.7L696.0,16.0',
    ]);
    expect(host.querySelector('[class*="gapLine"]')).toBeNull();
  });

  it('draws stacked bars without any line', async () => {
    expect(await paths({ bars: true })).toEqual([
      'M-77.16666666666667,174.71428571428572a3,3 0 0 1 3,-3h212.33333333333334a3,3 0 0 1 3,3V234h-218.33333333333334Z',
      'M144.16666666666669,128a3,3 0 0 1 3,-3h212.33333333333334a3,3 0 0 1 3,3V234h-218.33333333333334Z',
      'M365.5,128a3,3 0 0 1 3,-3h212.33333333333334a3,3 0 0 1 3,3V234h-218.33333333333334Z',
      'M586.8333333333334,19a3,3 0 0 1 3,-3h212.33333333333334a3,3 0 0 1 3,3V234h-218.33333333333334Z',
    ]);
    expect(host.querySelector('[class*="gapLine"]')).toBeNull();
  });
});
