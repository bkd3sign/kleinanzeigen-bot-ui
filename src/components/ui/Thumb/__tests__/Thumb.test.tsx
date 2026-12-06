import { describe, it, expect, afterEach, beforeEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { Thumb } from '../Thumb';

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
const frame = () => host.firstElementChild as HTMLElement;
const img = () => host.querySelector('img');

describe('Thumb', () => {
  it('renders the photo lazily in the variant frame', async () => {
    await show(<Thumb variant="row" src="/a.jpg" srcSet="/a.jpg 1x" sizes="44px" className="mine"><b>3</b></Thumb>);
    expect(frame().className).toContain('row');
    expect(frame().className).toContain('mine');
    expect(img()!.getAttribute('src')).toBe('/a.jpg');
    expect(img()!.getAttribute('srcset')).toBe('/a.jpg 1x');
    expect(img()!.getAttribute('loading')).toBe('lazy');
    expect(host.querySelector('b')!.textContent).toBe('3');
  });

  it('shows the variant glyph without a photo and marks draft frames empty', async () => {
    await show(<Thumb variant="draft" src={null} />);
    expect(img()).toBeNull();
    expect(frame().className).toContain('empty');
    expect(host.querySelector('svg')).not.toBeNull();
  });

  it('the row variant stays empty without a photo', async () => {
    await show(<Thumb variant="row" src={null} />);
    expect(host.querySelector('svg')).toBeNull();
  });

  it('decorative frames are hidden from assistive tech', async () => {
    await show(<Thumb variant="choice" src="/a.jpg" decorative />);
    expect(frame().getAttribute('aria-hidden')).toBe('true');
  });

  it('deleted: conversation frames keep the photo under a bare bin; other frames show the bin only', async () => {
    await show(<Thumb variant="conv" src="/a.jpg" deleted />);
    expect(img()!.getAttribute('src')).toBe('/a.jpg');
    expect(host.querySelector('[class*="tileLayerOnPhoto"] > svg')).not.toBeNull();
    await show(<Thumb variant="card" src="/a.jpg" deleted />);
    expect(img()).toBeNull();
    expect(host.querySelector('svg')).not.toBeNull();
  });

  it('failSafe: an error or a 1×1 answer falls back to the placeholder', async () => {
    await show(<Thumb variant="header" src="/a.jpg" failSafe />);
    await act(async () => { img()!.dispatchEvent(new Event('error')); });
    expect(img()).toBeNull();
    expect(host.querySelector('[class*="tileLayer"]')).not.toBeNull();
  });

  it('without failSafe a failing photo stays in place', async () => {
    await show(<Thumb variant="card" src="/a.jpg" />);
    await act(async () => { img()!.dispatchEvent(new Event('error')); });
    expect(img()).not.toBeNull();
  });
});
