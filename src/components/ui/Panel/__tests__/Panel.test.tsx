import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { Panel, PanelFlush } from '../Panel';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let root: Root;
let host: HTMLElement;
beforeEach(() => {
  host = document.createElement('div');
  root = createRoot(host);
});
afterEach(async () => { await act(async () => { root.unmount(); }); });

const card = <Panel title="Status" desc="Verteilung nach Zustand" aside={<span>Badge</span>} footer={<span>Fuß</span>}><p>Ring</p></Panel>;

describe('Panel', () => {
  it('shows title, description, aside, body and footer', async () => {
    await act(async () => { root.render(card); });
    expect(host.textContent).toBe('StatusVerteilung nach ZustandBadgeRingFuß');
  });

  it('inside PanelFlush shows only the body and footer: the box around it names the widget', async () => {
    await act(async () => { root.render(<PanelFlush>{card}</PanelFlush>); });
    expect(host.querySelector('header')).toBeNull();
    expect(host.textContent).toBe('RingFuß');
  });
});
