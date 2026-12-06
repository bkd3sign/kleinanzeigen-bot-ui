import { describe, it, expect, afterEach, vi } from 'vitest';
import { act, createRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { DropdownMenu } from '../DropdownMenu';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const rect = (left: number, top: number, width: number, height: number) =>
  ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON: () => ({}) }) as DOMRect;

let root: Root | null = null;
let host: HTMLElement | null = null;

async function close() {
  if (root) await act(async () => { root!.unmount(); });
  host?.remove();
  root = null;
  host = null;
  vi.restoreAllMocks();
}
afterEach(close);

/** Renders the menu where the caller placed it (menuRect) and returns the shift it applied to stay visible. */
async function open(menuRect: DOMRect, anchorRect?: DOMRect) {
  const anchor = createRef<HTMLButtonElement>();
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    if (this.hasAttribute('data-anchor')) return anchorRect ?? rect(0, 0, 0, 0);
    // The menu is portalled straight into body; everything else is the test host
    return this.parentElement === document.body && this !== host ? menuRect : rect(0, 0, 0, 0);
  });
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root!.render(
      <>
        <button ref={anchor} data-anchor="">⋮</button>
        <DropdownMenu items={[{ label: 'Bearbeiten', onClick: () => {} }]} pos={{ top: menuRect.top, right: 0 }} anchorRef={anchorRect ? anchor : undefined} onClose={() => {}} />
      </>,
    );
  });
  const menu = [...document.body.children].find((el) => el !== host && el.textContent?.includes('Bearbeiten')) as HTMLElement;
  return { dx: menu.style.getPropertyValue('--menu-dx'), dy: menu.style.getPropertyValue('--menu-dy'), menu };
}

describe('DropdownMenu stays inside the visible area', () => {
  // jsdom window: 1024 × 768; the menu keeps 8 px from every edge
  it('moves back in from the right and the left edge', async () => {
    expect((await open(rect(950, 100, 150, 120))).dx).toBe('-84px');
    await close();
    expect((await open(rect(-40, 100, 150, 120))).dx).toBe('48px');
  });

  it('opens above its trigger when it does not fit below', async () => {
    const { dy } = await open(rect(600, 700, 160, 200), rect(700, 670, 40, 24));
    // above the trigger: 670 − 8 − 200 = 462
    expect(dy).toBe(`${462 - 700}px`);
  });

  it('without a trigger it slides up to the bottom edge; taller than the view it scrolls', async () => {
    expect((await open(rect(600, 700, 160, 200))).dy).toBe(`${760 - 200 - 700}px`);
    await close();
    const tall = await open(rect(600, 40, 160, 2000));
    expect(tall.menu.style.maxHeight).toBe('752px');
    expect(tall.menu.style.overflowY).toBe('auto');
    expect(tall.dy).toBe(`${8 - 40}px`);
  });
});
