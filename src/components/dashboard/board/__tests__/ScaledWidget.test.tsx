import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { DashboardData, WidgetDefinition } from '../../widgets/types';
import { ScaledWidget } from '../ScaledWidget';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const renders = vi.fn();
const widget = {
  id: 'probe', title: 'Probe',
  Component: () => { renders(); return <p>probe</p>; },
} as unknown as WidgetDefinition;
const data = {} as DashboardData;

let root: Root;
let host: HTMLElement;
let notify: () => void = () => {};

beforeEach(() => {
  renders.mockReset();
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(300);
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(200);
  vi.stubGlobal('ResizeObserver', class {
    constructor(callback: () => void) { notify = callback; }
    observe() {}
    disconnect() {}
  });
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => { root.unmount(); });
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const render = () => act(async () => { root.render(<ScaledWidget widget={widget} size="m" data={data} />); });

describe('ScaledWidget', () => {
  it('does not draw the widget again for a parent render with the same props', async () => {
    await render();
    const first = renders.mock.calls.length;
    await render();
    expect(renders).toHaveBeenCalledTimes(first);
  });

  it('does not draw the widget again when the observer reports the same size', async () => {
    await render();
    const first = renders.mock.calls.length;
    await act(async () => { notify(); notify(); });
    expect(renders).toHaveBeenCalledTimes(first);
  });
});
