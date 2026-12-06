import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { pointer } from '@/test-utils/pointer-event';
import { ImagePreview } from '../ImagePreview';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const IMAGES = ['/a.jpg', '/b.jpg', '/c.jpg'];
const onClose = vi.fn();
let root: Root;
let host: HTMLElement;

const img = () => document.querySelector<HTMLImageElement>('img')!;
const shown = () => img().getAttribute('src');
const scaleVar = () => Number(img().style.getPropertyValue('--zoom-scale'));
const button = (label: string) => document.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!;
const click = (label: string) => act(async () => { button(label).click(); });
const key = (k: string) => act(async () => { document.dispatchEvent(new KeyboardEvent('keydown', { key: k })); });
const fire = (type: string, x: number, y: number) =>
  act(async () => { img().dispatchEvent(pointer(type, { pointerId: 1, clientX: x, clientY: y, pointerType: 'touch' })); });

async function flick(fromX: number, fromY: number, toX: number, toY: number) {
  await fire('pointerdown', fromX, fromY);
  await fire('pointermove', toX, toY);
  await fire('pointerup', toX, toY);
}

beforeEach(async () => {
  onClose.mockReset();
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root.render(<ImagePreview src={IMAGES[1]} images={IMAGES} initialIndex={1} onClose={onClose} />);
  });
});

afterEach(async () => {
  await act(async () => { root.unmount(); });
  host.remove();
});

describe('ImagePreview gestures', () => {
  it('swipes left and right between images', async () => {
    await flick(200, 100, 100, 100);
    expect(shown()).toBe('/c.jpg');
    await flick(100, 100, 200, 100);
    expect(shown()).toBe('/b.jpg');
  });

  it('swipe ignored while zoomed', async () => {
    await click('Vergrößern');
    await flick(200, 100, 100, 100);
    expect(shown()).toBe('/b.jpg');
  });

  it('swipe down closes when not zoomed', async () => {
    await flick(100, 50, 100, 250);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('swipe down does not close while zoomed', async () => {
    await click('Vergrößern');
    await flick(100, 50, 100, 250);
    expect(onClose).not.toHaveBeenCalled();
  });

  it('zoom resets on next image', async () => {
    await click('Vergrößern');
    expect(scaleVar()).toBe(1.5);
    await click('Nächstes Bild');
    expect(shown()).toBe('/c.jpg');
    expect(scaleVar()).toBe(1);
  });
});

describe('ImagePreview zoom controls', () => {
  it('zoom buttons change scale and are disabled at 1 and 4', async () => {
    expect(button('Verkleinern').disabled).toBe(true);
    expect(button('Vergrößern').disabled).toBe(false);
    await click('Vergrößern');
    expect(scaleVar()).toBe(1.5);
    expect(button('Verkleinern').disabled).toBe(false);
    for (let i = 0; i < 3; i++) await click('Vergrößern');
    expect(scaleVar()).toBe(4);
    expect(button('Vergrößern').disabled).toBe(true);
    await click('Verkleinern');
    expect(scaleVar()).toBeCloseTo(4 / 1.5);
  });

  it('keyboard + / - / 0 zoom and reset', async () => {
    await key('+');
    expect(scaleVar()).toBe(1.5);
    await key('+');
    expect(scaleVar()).toBe(2.25);
    await key('-');
    expect(scaleVar()).toBe(1.5);
    await key('+');
    await key('0');
    expect(scaleVar()).toBe(1);
  });
});

describe('ImagePreview backdrop gestures', () => {
  const overlay = () => document.querySelector<HTMLElement>('[role="dialog"]')!;
  const fireOn = (el: HTMLElement, type: string, x: number, y: number, id = 1) =>
    act(async () => { el.dispatchEvent(pointer(type, { pointerId: id, clientX: x, clientY: y, pointerType: 'touch' })); });

  it('swipe left/right/down work anywhere on the backdrop', async () => {
    await fireOn(overlay(), 'pointerdown', 300, 400);
    await fireOn(overlay(), 'pointermove', 100, 400);
    await fireOn(overlay(), 'pointerup', 100, 400);
    expect(shown()).toBe('/c.jpg');
    await fireOn(overlay(), 'pointerdown', 100, 100);
    await fireOn(overlay(), 'pointermove', 100, 300);
    await fireOn(overlay(), 'pointerup', 100, 300);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('a swipe on the backdrop is not followed by a closing click', async () => {
    await fireOn(overlay(), 'pointerdown', 300, 400);
    await fireOn(overlay(), 'pointermove', 100, 400);
    await fireOn(overlay(), 'pointerup', 100, 400);
    await act(async () => { overlay().click(); });
    expect(onClose).not.toHaveBeenCalled();
  });

  it('a pinch with a finger on the backdrop zooms the image', async () => {
    await fireOn(img(), 'pointerdown', 100, 100, 1);
    await fireOn(overlay(), 'pointerdown', 200, 100, 2);
    await fireOn(overlay(), 'pointermove', 300, 100, 2);
    expect(scaleVar()).toBeCloseTo(2);
  });
});

describe('ImagePreview zoom keys', () => {
  it('ignore Ctrl/Meta/Alt', async () => {
    for (const mod of [{ ctrlKey: true }, { metaKey: true }, { altKey: true }]) {
      await act(async () => { document.dispatchEvent(new KeyboardEvent('keydown', { key: '+', ...mod })); });
    }
    expect(scaleVar()).toBe(1);
  });

  it('ignore events from inputs, textareas and contenteditable', async () => {
    const input = document.createElement('input');
    const area = document.createElement('textarea');
    const editable = document.createElement('div');
    Object.defineProperty(editable, 'isContentEditable', { value: true });
    document.body.append(input, area, editable);
    for (const el of [input, area, editable]) {
      await act(async () => { el.dispatchEvent(new KeyboardEvent('keydown', { key: '+', bubbles: true })); });
    }
    expect(scaleVar()).toBe(1);
    input.remove(); area.remove(); editable.remove();
  });
});
