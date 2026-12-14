import { describe, it, expect, afterEach, beforeEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { ProgressBar } from '../ProgressBar';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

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

const show = (node: React.ReactNode) => act(async () => { root.render(node); });
const track = () => host.firstElementChild as HTMLElement;
const fill = () => track().firstElementChild as HTMLElement;

describe('ProgressBar', () => {
  it('md default: decorative track with an accent fill', async () => {
    await show(<ProgressBar percent={40} />);
    expect(track().className).toContain('md');
    expect(track().getAttribute('aria-hidden')).toBe('true');
    expect(fill().className).toContain('accent');
    expect(fill().style.getPropertyValue('--fill')).toBe('40%');
  });

  it('clamps the fill to 0–100', async () => {
    await show(<ProgressBar percent={140} />);
    expect(fill().style.getPropertyValue('--fill')).toBe('100%');
    await show(<ProgressBar percent={-5} />);
    expect(fill().style.getPropertyValue('--fill')).toBe('0%');
  });

  it('sm + meter: tone class and progressbar semantics', async () => {
    await show(<ProgressBar size="sm" tone="orange" percent={80} meter={{ label: 'Kontingent', now: 8, max: 10 }} />);
    expect(track().className).toContain('sm');
    expect(fill().className).toContain('orange');
    expect(track().getAttribute('role')).toBe('progressbar');
    expect(track().getAttribute('aria-valuenow')).toBe('8');
    expect(track().getAttribute('aria-valuemax')).toBe('10');
    expect(track().getAttribute('aria-label')).toBe('Kontingent');
    expect(track().hasAttribute('aria-hidden')).toBe(false);
  });

  it('segments: one toned fill per segment on the track, clamped, with progressbar semantics', async () => {
    await show(<ProgressBar size="md" segments={[{ percent: 48, tone: 'accent' }, { percent: 3, tone: 'blue' }, { percent: 200, tone: 'red' }]} meter={{ label: 'Kontingent', now: 51, max: 100 }} />);
    expect(track().className).toContain('segmented');
    expect(track().getAttribute('role')).toBe('progressbar');
    const segments = [...track().children] as HTMLElement[];
    expect(segments).toHaveLength(3);
    expect(segments.map((s) => s.style.getPropertyValue('--fill'))).toEqual(['48%', '3%', '100%']);
    expect(segments[0].className).toContain('accent');
    expect(segments[1].className).toContain('blue');
  });
});
