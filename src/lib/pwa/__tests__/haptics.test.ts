import { describe, it, expect, vi, afterEach } from 'vitest';
import { haptic } from '../haptics';

function stubMotion(reduced: boolean) {
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: reduced && query.includes('reduce') }));
}

afterEach(() => {
  vi.unstubAllGlobals();
  Reflect.deleteProperty(navigator, 'vibrate');
});

describe('haptic', () => {
  it('vibrates per kind', () => {
    const vibrate = vi.fn();
    Object.defineProperty(navigator, 'vibrate', { configurable: true, value: vibrate });
    stubMotion(false);
    haptic('success');
    haptic('error');
    haptic('tap');
    expect(vibrate.mock.calls).toEqual([[10], [[30, 40, 30]], [8]]);
  });

  it('is a no-op without navigator.vibrate', () => {
    stubMotion(false);
    expect(() => haptic('success')).not.toThrow();
  });

  it('is a no-op under reduced motion', () => {
    const vibrate = vi.fn();
    Object.defineProperty(navigator, 'vibrate', { configurable: true, value: vibrate });
    stubMotion(true);
    haptic('error');
    expect(vibrate).not.toHaveBeenCalled();
  });
});
