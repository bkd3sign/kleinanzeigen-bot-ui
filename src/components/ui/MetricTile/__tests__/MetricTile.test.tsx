import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MetricTile } from '../MetricTile';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let root: Root;
let host: HTMLElement;
beforeEach(() => {
  host = document.createElement('div');
  root = createRoot(host);
});
afterEach(async () => { await act(async () => { root.unmount(); }); });

const render = () => act(async () => {
  root.render(<MetricTile label="Aufrufe" value="451" hint="gesamt" large panel spark={<i data-spark />} />);
});
const byText = (text: string) => [...host.querySelectorAll('span')].find((el) => el.textContent === text) as HTMLElement;

describe('MetricTile', () => {
  it('a large tile lays the trend line behind the text along its bottom edge', async () => {
    await render();
    const spark = host.querySelector('[data-spark]')!;
    const layer = spark.parentElement!;
    expect(layer.className).toMatch(/sparkBack/);
    // First in the tile, so the label, value and hint after it paint on top
    expect(layer.parentElement?.firstElementChild).toBe(layer);
    expect(byText('gesamt').parentElement?.contains(spark)).toBe(false);
    expect(host.querySelector('[class*="tileSpark"]')).not.toBeNull();
  });

  it('stacks value and hint in one block that fills the tile', async () => {
    await render();
    expect(host.querySelectorAll('[class*="bottomFill"]')).toHaveLength(0);
    expect(host.querySelectorAll('[class*="bottomStacked"]')).toHaveLength(1);
    expect(host.querySelector('[class*="tileWide"]')).toBeNull();
  });

  it('badgeBelow puts the badge on its own line under the label, a plain badge stays beside it', async () => {
    await act(async () => { root.render(<MetricTile label="Aufrufe" value="1" large badge={<b>+1 %</b>} badgeBelow />); });
    expect(host.querySelector('[class*="headStacked"]')?.textContent).toBe('Aufrufe+1 %');
    await act(async () => { root.render(<MetricTile label="Aufrufe" value="1" large badge={<b>+1 %</b>} />); });
    expect(host.querySelector('[class*="headStacked"]')).toBeNull();
    expect(host.querySelector('[class*="head"]')).not.toBeNull();
  });

  it('badgeBelow without a badge keeps a hidden badge line, so the values of a row stay on one height', async () => {
    await act(async () => { root.render(<MetricTile label="Jobs" value="0" large badgeBelow />); });
    const head = host.querySelector('[class*="headStacked"]');
    expect(head?.textContent?.trim()).toBe('Jobs');
    const slot = head?.querySelector('[aria-hidden="true"]');
    expect(slot?.className).toMatch(/badgeSlot/);
  });

  it('a large tile without a trend line keeps its value at the top', async () => {
    await act(async () => { root.render(<MetricTile label="Preissenkung" value="3" hint="mit Auto-Senkung" large panel />); });
    expect(host.querySelector('[class*="bottomStacked"]')).not.toBeNull();
    expect(host.querySelector('[class*="spark"]')).toBeNull();
  });

  it('accent marks the tile and its value, a plain tile carries neither', async () => {
    await act(async () => { root.render(<MetricTile label="in 28 Tagen" value="72 €" accent />); });
    expect(host.querySelector('[class*="tileAccent"]')).not.toBeNull();
    expect(host.querySelector('[class*="valueAccent"]')?.textContent).toBe('72 €');
    await act(async () => { root.render(<MetricTile label="Heute" value="100 €" />); });
    expect(host.querySelector('[class*="tileAccent"]')).toBeNull();
    expect(host.querySelector('[class*="valueAccent"]')).toBeNull();
  });
});
