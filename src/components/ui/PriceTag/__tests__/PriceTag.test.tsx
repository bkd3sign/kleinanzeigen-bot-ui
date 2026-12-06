import { describe, it, expect, afterEach, beforeEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { PriceTag } from '../PriceTag';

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

describe('PriceTag', () => {
  it('prints a plain price without wrapper and without thousands separator', async () => {
    await show(<PriceTag price={1234} suffix=" VB" />);
    expect(host.innerHTML).toBe('1234 € VB');
  });

  it('inline: wraps the reduced price and strikes the original', async () => {
    await show(<PriceTag price={80} was={100} />);
    const spans = host.querySelectorAll('span > span');
    expect(host.firstElementChild!.className).toContain('inline');
    expect(spans[0].textContent).toBe('80 €');
    expect(spans[1].textContent).toBe('100 €');
    expect(spans[1].className).toContain('inlineWas');
  });

  it('stacked: uses the table classes', async () => {
    await show(<PriceTag variant="stacked" price={80} was={100} />);
    expect(host.firstElementChild!.className).toContain('stacked');
    expect(host.querySelector('span > span:last-child')!.className).toContain('stackedWas');
  });

  it('column: localizes, keeps its box without a price and shows `empty`', async () => {
    await show(<PriceTag variant="column" localized price={null} />);
    expect(host.firstElementChild!.className).toContain('column');
    expect(host.textContent).toBe('–');
    await show(<PriceTag variant="column" localized price={1200} was={1500} />);
    expect(host.textContent).toBe('1.200 €1.500 €');
    expect(host.querySelector('[class*="columnWas"]')).not.toBeNull();
  });

  it('shows no former price when it is not higher', async () => {
    await show(<PriceTag variant="column" price={50} was={50} />);
    expect(host.querySelector('[class*="columnWas"]')).toBeNull();
  });

  it('renders nothing for a missing price with empty={null}', async () => {
    await show(<PriceTag price={null} empty={null} />);
    expect(host.innerHTML).toBe('');
  });
});
