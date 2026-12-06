import { describe, it, expect, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { useSaveData } from '../useSaveData';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let root: Root | null = null;
let host: HTMLElement | null = null;

function Probe() {
  return <span>{String(useSaveData())}</span>;
}

function mount(): string {
  host = document.createElement('div');
  root = createRoot(host);
  act(() => root!.render(<Probe />));
  return host.textContent ?? '';
}

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  host = null;
  Reflect.deleteProperty(navigator, 'connection');
});

describe('useSaveData', () => {
  it('saveData → true', () => {
    Object.defineProperty(navigator, 'connection', { value: Object.assign(new EventTarget(), { saveData: true }), configurable: true });
    expect(mount()).toBe('true');
  });

  it('no connection API → false (normal widths)', () => {
    expect(mount()).toBe('false');
  });

  it('follows connection changes', () => {
    const connection = Object.assign(new EventTarget(), { saveData: false });
    Object.defineProperty(navigator, 'connection', { value: connection, configurable: true });
    expect(mount()).toBe('false');
    connection.saveData = true;
    act(() => { connection.dispatchEvent(new Event('change')); });
    expect(host!.textContent).toBe('true');
  });
});
