import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { act, useRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { pointer } from '@/test-utils/pointer-event';
import { usePinchZoom, clampTransform } from '../usePinchZoom';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

type Zoom = ReturnType<typeof usePinchZoom>;
let latest: Zoom;
let swipes: string[];
let root: Root;
let host: HTMLElement;
let img: HTMLImageElement;

function Harness() {
  const ref = useRef<HTMLImageElement>(null);
  latest = usePinchZoom(ref, { onSwipe: (d) => swipes.push(d) });
  return <img ref={ref} alt="" />;
}

const fire = (type: string, id: number, x: number, y: number, pointerType = 'touch') =>
  act(async () => { img.dispatchEvent(pointer(type, { pointerId: id, clientX: x, clientY: y, pointerType })); });

/** Two fingers 100 px apart around (150, 50), then spread to `distance`. */
async function pinchTo(distance: number) {
  await fire('pointerdown', 1, 100, 50);
  await fire('pointerdown', 2, 200, 50);
  await fire('pointermove', 2, 100 + distance, 50);
}

beforeEach(async () => {
  swipes = [];
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => { root.render(<Harness />); });
  img = host.querySelector('img')!;
  Object.defineProperty(img, 'offsetWidth', { value: 200, configurable: true });
  Object.defineProperty(img, 'offsetHeight', { value: 100, configurable: true });
  img.getBoundingClientRect = () => ({ left: 50, top: 0, width: 200, height: 100, right: 250, bottom: 100, x: 50, y: 0, toJSON: () => ({}) });
});

afterEach(async () => {
  await act(async () => { root.unmount(); });
  host.remove();
});

describe('usePinchZoom', () => {
  it('two pointers spreading double the scale', async () => {
    await pinchTo(200);
    expect(latest.scale).toBeCloseTo(2);
    expect(latest.isZoomed).toBe(true);
  });

  it('scale clamped to 1–4', async () => {
    await pinchTo(2000);
    expect(latest.scale).toBe(4);
    await fire('pointermove', 2, 101, 50);
    expect(latest.scale).toBe(1);
    expect(latest.isZoomed).toBe(false);
  });

  it('pan clamped to bounds', async () => {
    await pinchTo(200);
    await fire('pointerup', 2, 300, 50);
    await fire('pointerup', 1, 100, 50);
    await fire('pointerdown', 1, 0, 0);
    await fire('pointermove', 1, 5000, 5000);
    // 200 x 100 box at scale 2 can move by half its overhang: 100 x 50
    expect(latest.x).toBe(100);
    expect(latest.y).toBe(50);
    await fire('pointermove', 1, -5000, -5000);
    expect(latest.x).toBe(-100);
    expect(latest.y).toBe(-50);
  });

  it('double tap toggles zoom', async () => {
    for (let i = 0; i < 2; i++) {
      await fire('pointerdown', 1, 150, 50);
      await fire('pointerup', 1, 150, 50);
    }
    expect(latest.scale).toBe(2.5);
    for (let i = 0; i < 2; i++) {
      await fire('pointerdown', 1, 150, 50);
      await fire('pointerup', 1, 150, 50);
    }
    expect(latest.scale).toBe(1);
    expect(latest.x).toBe(0);
  });

  it('flicks report a swipe only while not zoomed and never for the mouse', async () => {
    await fire('pointerdown', 1, 200, 50);
    await fire('pointermove', 1, 100, 50);
    await fire('pointerup', 1, 100, 50);
    await fire('pointerdown', 1, 100, 50, 'mouse');
    await fire('pointermove', 1, 300, 50, 'mouse');
    await fire('pointerup', 1, 300, 50, 'mouse');
    await fire('pointerdown', 1, 100, 0);
    await fire('pointermove', 1, 110, 200);
    await fire('pointerup', 1, 110, 200);
    expect(swipes).toEqual(['left', 'down']);
  });

  it('zoomIn and zoomOut step within 1–4 and reset returns to 1', async () => {
    await act(async () => { latest.zoomIn(); });
    expect(latest.scale).toBe(1.5);
    await act(async () => { latest.zoomOut(); latest.zoomOut(); });
    expect(latest.scale).toBe(1);
    await act(async () => { for (let i = 0; i < 6; i++) latest.zoomIn(); });
    expect(latest.scale).toBe(4);
    await act(async () => { latest.reset(); });
    expect(latest.scale).toBe(1);
  });
});

describe('usePinchZoom pointer capture', () => {
  it('captures on the pressed element (counter, backdrop gap), never on the surface that closes the preview', async () => {
    function Surface() {
      const imgRef = useRef<HTMLImageElement>(null);
      const surfaceRef = useRef<HTMLDivElement>(null);
      usePinchZoom(imgRef, { surface: surfaceRef });
      return (
        <div ref={surfaceRef} data-testid="surface">
          <img ref={imgRef} alt="" />
          <span data-testid="counter">1 / 3</span>
        </div>
      );
    }
    await act(async () => { root.render(<Surface />); });
    const surface = host.querySelector<HTMLElement>('[data-testid="surface"]')!;
    const counter = host.querySelector<HTMLElement>('[data-testid="counter"]')!;
    const image = host.querySelector<HTMLElement>('img')!;
    const captured: Element[] = [];
    for (const el of [surface, counter, image]) el.setPointerCapture = () => { captured.push(el); };
    const down = (el: Element) => act(async () => { el.dispatchEvent(pointer('pointerdown', { pointerId: 7, clientX: 10, clientY: 10, pointerType: 'touch' })); });
    await down(counter);
    await down(image);
    await down(surface);
    expect(captured).toEqual([counter, image, surface]);
    // The press on the counter did not capture on the surface (the overlay's click would close the preview).
    expect(captured[0]).not.toBe(surface);
  });
});

describe('clampTransform', () => {
  it('returns the identity at scale 1', () => {
    expect(clampTransform({ scale: 1, x: 40, y: 40 }, 100, 100)).toEqual({ scale: 1, x: 0, y: 0 });
  });
});
