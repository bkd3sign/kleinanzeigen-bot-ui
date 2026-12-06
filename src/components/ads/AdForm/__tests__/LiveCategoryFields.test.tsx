import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { useCategoryFields } from '@/hooks/useCategoryFields';

type HookResult = ReturnType<typeof useCategoryFields>;
const m = vi.hoisted(() => ({ result: null as unknown as HookResult }));
vi.mock('@/hooks/useCategoryFields', () => ({ useCategoryFields: () => m.result }));
import { LiveCategoryFields, LIVE_FIELDS_QUEUED, LIVE_FIELDS_RUNNING, LIVE_FIELDS_WAITING } from '../LiveCategoryFields';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const load = vi.fn();
const onChange = vi.fn();
const base: HookResult = { entry: null, loadingStored: false, phase: 'idle', error: null, load };
const ENTRY = {
  fetched_at: '2026-12-04T10:00:00.000Z',
  fields: [
    { key: 'fahrraeder.type', attribute: 'type_s', label: 'Typ', required: true, preset: '', options: [{ value: 'city', label: 'Cityräder' }] },
    { key: 'fahrraeder.rahmenhoehe', attribute: 'rahmenhoehe_i', label: 'Rahmenhöhe', required: false, preset: '', options: [] },
  ],
};

let host: HTMLElement;
let root: Root;
// The free editor stand-in lists the keys it gets and can drop them all.
const renderEditor = (entries: Record<string, string>, change: (e: Record<string, string>) => void) => (
  <p>
    kv-editor:{Object.keys(entries).join(',')}
    <button type="button" onClick={() => change({})}>clear-extra</button>
  </p>
);
const render = async (result: Partial<HookResult>, values: Record<string, string> = {}) => {
  m.result = { ...base, ...result };
  await act(async () => { root.render(<LiveCategoryFields category="210/999" values={values} onChange={onChange} renderEditor={renderEditor} />); });
};
const button = (text: string) => [...host.querySelectorAll('button')].find((b) => b.textContent === text);

beforeEach(() => {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  load.mockClear();
  onChange.mockClear();
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

describe('LiveCategoryFields', () => {
  it('offers the live load for a category the catalog lacks, above the free editor', async () => {
    await render({});
    expect(host.textContent).toContain('Diese Kategorie fehlt im Katalog');
    expect(host.textContent).toContain('kv-editor');
    await act(async () => button('Merkmale von Kleinanzeigen laden')?.click());
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('shows the queue wait, the running read and the login wait with a spinner, never a refusal', async () => {
    await render({ phase: 'queued' });
    expect(host.textContent).toContain(LIVE_FIELDS_QUEUED);
    expect(button('Merkmale von Kleinanzeigen laden')).toBeUndefined();
    await render({ phase: 'running' });
    expect(host.textContent).toContain(LIVE_FIELDS_RUNNING);
    await render({ phase: 'waiting' });
    expect(host.textContent).toContain(LIVE_FIELDS_WAITING);
    expect(host.textContent).not.toMatch(/abgelehnt/i);
  });

  it('shows no load button while the stored result is still being fetched', async () => {
    await render({ loadingStored: true });
    expect(button('Merkmale von Kleinanzeigen laden')).toBeUndefined();
    expect(host.textContent).toContain('kv-editor');
  });

  it('shows a read error with a retry', async () => {
    await render({ phase: 'error', error: 'Die Antwort war unvollständig.' });
    expect(host.textContent).toContain('Merkmale konnten nicht gelesen werden');
    await act(async () => button('Erneut versuchen')?.click());
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('sets a choice field and shows free-text fields for information only', async () => {
    await render({ entry: ENTRY }, { other_s: 'x' });
    const select = host.querySelector('select') as HTMLSelectElement;
    await act(async () => {
      select.value = 'city';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(onChange).toHaveBeenLastCalledWith({ other_s: 'x', type_s: 'city' });
    expect(host.textContent).toContain('nur Info');
    expect((host.querySelector('input') as HTMLInputElement).disabled).toBe(true);
    expect(host.textContent).toContain('kv-editor:other_s');
    await act(async () => button('clear-extra')?.click());
    expect(onChange).toHaveBeenLastCalledWith({});
    expect(host.textContent).toContain('Neu laden');
  });

  it('removes the key when the empty choice is picked', async () => {
    await render({ entry: ENTRY }, { type_s: 'city' });
    const select = host.querySelector('select') as HTMLSelectElement;
    await act(async () => {
      select.value = '';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(onChange).toHaveBeenLastCalledWith({});
  });
});
