import { describe, it, expect, vi, type MockInstance } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { useEffect } from 'react';
import { useAutoGrowTextarea, useEnterToSend, useImagePaste } from '../useComposerField';

/** Minimal event shapes the hooks read; the DOM API objects are fakes, not casts of real events. */
interface FakeClipboardEvent {
  clipboardData: { files: File[] };
  preventDefault: MockInstance;
}
interface FakeKeyEvent {
  key: string;
  shiftKey: boolean;
  preventDefault: MockInstance;
}

/** Renders the hook once and returns its result; the DOM stays outside the document. */
function renderHookResult<T>(useHook: () => T): T {
  const container = document.createElement('div');
  const root: Root = createRoot(container);
  const result = { current: undefined as T };
  function Probe() {
    result.current = useHook();
    return null;
  }
  act(() => { root.render(<Probe />); });
  act(() => { root.unmount(); });
  return result.current as T;
}

describe('useAutoGrowTextarea', () => {
  it('grows to the content height and caps at maxHeight', () => {
    const el = document.createElement('textarea');
    Object.defineProperty(el, 'scrollHeight', { value: 200, configurable: true });
    const ref = { current: el };
    const hook = renderHookResult(() => useAutoGrowTextarea(120, ref));
    hook.adjust();
    expect(el.style.height).toBe('120px');
  });

  it('takes the content height below the cap', () => {
    const el = document.createElement('textarea');
    Object.defineProperty(el, 'scrollHeight', { value: 80, configurable: true });
    const ref = { current: el };
    const hook = renderHookResult(() => useAutoGrowTextarea(120, ref));
    hook.adjust();
    expect(el.style.height).toBe('80px');
  });

  it('reset restores the automatic height', () => {
    const el = document.createElement('textarea');
    el.style.height = '120px';
    const ref = { current: el };
    const hook = renderHookResult(() => useAutoGrowTextarea(120, ref));
    hook.reset();
    expect(el.style.height).toBe('auto');
  });

  it('does nothing without an element', () => {
    const ref = { current: null };
    const hook = renderHookResult(() => useAutoGrowTextarea(120, ref));
    expect(() => hook.adjust()).not.toThrow();
    expect(() => hook.reset()).not.toThrow();
  });
});

describe('useImagePaste', () => {
  const clipboardEvent = (files: File[]): FakeClipboardEvent =>
    ({ clipboardData: { files }, preventDefault: vi.fn() });

  it('hands clipboard files to addFiles and suppresses the default paste', () => {
    const addFiles = vi.fn();
    const hook = renderHookResult(() => useImagePaste(addFiles));
    const file = new File(['x'], 'a.png', { type: 'image/png' });
    const event = clipboardEvent([file]);
    hook(event as never);
    expect(addFiles).toHaveBeenCalledWith([file]);
    expect(event.preventDefault).toHaveBeenCalled();
  });

  it('lets a text-only paste pass through', () => {
    const addFiles = vi.fn();
    const hook = renderHookResult(() => useImagePaste(addFiles));
    const event = clipboardEvent([]);
    hook(event as never);
    expect(addFiles).not.toHaveBeenCalled();
    expect(event.preventDefault).not.toHaveBeenCalled();
  });
});

describe('useEnterToSend', () => {
  const keyEvent = (key: string, shiftKey: boolean): FakeKeyEvent =>
    ({ key, shiftKey, preventDefault: vi.fn() });

  it('sends on Enter without shift', () => {
    const onSend = vi.fn();
    const hook = renderHookResult(() => useEnterToSend(onSend));
    const event = keyEvent('Enter', false);
    hook(event as never);
    expect(onSend).toHaveBeenCalled();
    expect(event.preventDefault).toHaveBeenCalled();
  });

  it('keeps a line break on Shift+Enter', () => {
    const onSend = vi.fn();
    const hook = renderHookResult(() => useEnterToSend(onSend));
    const event = keyEvent('Enter', true);
    hook(event as never);
    expect(onSend).not.toHaveBeenCalled();
    expect(event.preventDefault).not.toHaveBeenCalled();
  });

  it('ignores other keys', () => {
    const onSend = vi.fn();
    const hook = renderHookResult(() => useEnterToSend(onSend));
    hook(keyEvent('Escape', false) as never);
    expect(onSend).not.toHaveBeenCalled();
  });
});

describe('useComposerField integration', () => {
  it('adjust and reset work on the same ref through a render cycle', () => {
    const el = document.createElement('textarea');
    Object.defineProperty(el, 'scrollHeight', { value: 90, configurable: true });
    const ref = { current: el };
    function Probe() {
      const hook = useAutoGrowTextarea(100, ref);
      useEffect(() => { hook.adjust(); });
      return null;
    }
    const container = document.createElement('div');
    const root = createRoot(container);
    act(() => { root.render(<Probe />); });
    expect(el.style.height).toBe('90px');
    act(() => { root.unmount(); });
  });
});
