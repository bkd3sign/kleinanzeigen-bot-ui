import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { useSegmentPeek } from '../useSegmentPeek';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

function Probe() {
  const { ref, shownKey, segmentProps } = useSegmentPeek<'a' | 'b'>();
  return (
    <div>
      <div ref={ref}>
        <svg>
          <circle data-seg="a" {...segmentProps('a', 'Alpha')} />
          <circle data-seg="b" {...segmentProps('b', 'Beta')} />
        </svg>
      </div>
      <button data-testid="outside">outside</button>
      <output data-testid="shown">{shownKey ?? ''}</output>
    </div>
  );
}

let root: Root;
let host: HTMLElement;
beforeEach(() => {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

const seg = (key: string) => host.querySelector<SVGCircleElement>(`[data-seg="${key}"]`)!;
const shown = () => host.querySelector('[data-testid="shown"]')!.textContent;
const fire = (el: Element, event: Event) => act(async () => { el.dispatchEvent(event); });
const click = (el: Element) => fire(el, new MouseEvent('click', { bubbles: true }));

describe('useSegmentPeek', () => {
  beforeEach(async () => { await act(async () => root.render(<Probe />)); });

  it('makes segments focusable buttons with a name', () => {
    expect(seg('a').getAttribute('role')).toBe('button');
    expect(seg('a').getAttribute('tabindex')).toBe('0');
    expect(seg('a').getAttribute('aria-label')).toBe('Alpha');
    expect(seg('a').getAttribute('aria-pressed')).toBe('false');
  });

  it('shows the focused segment and resets on blur', async () => {
    await fire(seg('a'), new FocusEvent('focusin', { bubbles: true }));
    expect(shown()).toBe('a');
    await fire(seg('a'), new FocusEvent('focusout', { bubbles: true }));
    expect(shown()).toBe('');
  });

  it('peeks on mouse hover only, not on touch pointers', async () => {
    const enter = (pointerType: string) => {
      const e = new Event('pointerover', { bubbles: true });
      Object.assign(e, { pointerType });
      return fire(seg('a'), e);
    };
    await enter('touch');
    expect(shown()).toBe('');
    await enter('mouse');
    expect(shown()).toBe('a');
  });

  it('a tap pins, a second tap releases, a tap elsewhere releases', async () => {
    await click(seg('b'));
    expect(shown()).toBe('b');
    expect(seg('b').getAttribute('aria-pressed')).toBe('true');
    await click(seg('b'));
    expect(shown()).toBe('');
    await click(seg('a'));
    expect(shown()).toBe('a');
    await click(host.querySelector('[data-testid="outside"]')!);
    expect(shown()).toBe('');
  });

  it('Enter and Space toggle like a tap', async () => {
    await fire(seg('a'), new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    expect(shown()).toBe('a');
    await fire(seg('a'), new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true }));
    expect(shown()).toBe('');
  });
});
