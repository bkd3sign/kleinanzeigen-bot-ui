import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { Segmented, SegmentButton } from '../Segmented';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let root: Root;
let host: HTMLElement;

type Pressed = [boolean, boolean];

function Control({ pressed, multi }: { pressed: Pressed; multi?: boolean }) {
  return (
    <Segmented label="Test" multi={multi}>
      <SegmentButton active={pressed[0]} onClick={() => {}}>A</SegmentButton>
      <SegmentButton active={pressed[1]} onClick={() => {}}>B</SegmentButton>
    </Segmented>
  );
}

const render = (pressed: Pressed, multi?: boolean) => act(async () => { root.render(<Control pressed={pressed} multi={multi} />); });
const track = () => host.querySelector('[role="group"]') as HTMLElement;

beforeEach(() => {
  // jsdom has no layout: give each segment a position by its label
  vi.spyOn(HTMLElement.prototype, 'offsetLeft', 'get').mockImplementation(function (this: HTMLElement) {
    return this.textContent === 'B' ? 100 : 4;
  });
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(96);
  vi.spyOn(HTMLElement.prototype, 'offsetTop', 'get').mockReturnValue(4);
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(32);
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => { root.unmount(); });
  host.remove();
  vi.restoreAllMocks();
});

describe('Segmented sliding indicator', () => {
  it('has no indicator on the first render', async () => {
    await render([true, false]);
    expect(track().hasAttribute('data-indicator')).toBe(false);
  });

  it('sets the indicator and its position after the choice changes', async () => {
    await render([true, false]);
    await render([false, true]);
    expect(track().hasAttribute('data-indicator')).toBe(true);
    expect(track().style.getPropertyValue('--seg-x')).toBe('100px');
    expect(track().style.getPropertyValue('--seg-w')).toBe('96px');
  });

  it('never sets the indicator for independent toggles (multi)', async () => {
    await render([true, false], true);
    await render([false, true], true);
    expect(track().hasAttribute('data-indicator')).toBe(false);
  });

  it('removes the indicator again with no or two segments pressed', async () => {
    await render([true, false]);
    await render([false, true]);
    await render([false, false]);
    expect(track().hasAttribute('data-indicator')).toBe(false);
    await render([true, false]);
    await render([false, true]);
    expect(track().hasAttribute('data-indicator')).toBe(true);
    await render([true, true]);
    expect(track().hasAttribute('data-indicator')).toBe(false);
  });
});
