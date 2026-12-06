import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { CatalogNotice } from '../CatalogNotice';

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

describe('CatalogNotice', () => {
  it('shows its lines inline and runs the action on click', async () => {
    const onClick = vi.fn();
    await act(async () => { root.render(<CatalogNotice lines={['Marke entfernt']} action={{ label: 'Rückgängig', onClick }} />); });
    expect(host.textContent).toContain('Marke entfernt');
    const button = [...host.querySelectorAll('button')].find((b) => b.textContent === 'Rückgängig');
    await act(async () => { button?.click(); });
    expect(onClick).toHaveBeenCalledOnce();
  });

  it('has no button without an action and renders nothing without lines', async () => {
    await act(async () => { root.render(<CatalogNotice lines={['Hinweis']} />); });
    expect(host.querySelector('button')).toBeNull();
    await act(async () => { root.render(<CatalogNotice lines={[]} />); });
    expect(host.textContent).toBe('');
  });
});
