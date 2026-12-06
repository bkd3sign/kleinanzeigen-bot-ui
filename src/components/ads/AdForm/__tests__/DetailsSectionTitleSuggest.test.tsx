import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { readFileSync } from 'node:fs';
import { createRoot, type Root } from 'react-dom/client';
import { FormProvider, useForm } from 'react-hook-form';
import type { Catalog } from '@/types/catalog';
import type { AdCreateInput } from '@/validation/schemas';

const catalog = JSON.parse(readFileSync('public/data/category_attributes.json', 'utf8')) as Catalog;
const state = vi.hoisted(() => ({ ai: false }));
const post = vi.hoisted(() => vi.fn());

vi.mock('@/lib/api/client', () => ({ api: { post } }));
vi.mock('@/hooks/useCatalog', () => ({ useCatalog: () => catalog }));
vi.mock('@/lib/ads/category-attributes-client', () => ({ loadedCatalog: () => catalog, loadCatalog: async () => catalog }));
vi.mock('@/hooks/usePriceComparison', () => ({ usePriceComparison: () => ({ kind: 'idle' }) }));
vi.mock('@/hooks/useAiAvailable', () => ({ useAiAvailable: () => ({ isAiAvailable: state.ai, isLoading: false }) }));
vi.mock('@/lib/ads/ad-photos-client', () => ({ loadAdPhotosForAi: async () => [] }));
vi.mock('../../CategoryPicker/CategoryPicker', () => ({ CategoryPicker: () => null }));
vi.mock('../../ImageGallery/ImageGallery', () => ({ ImageGallery: () => null }));
vi.mock('../CategoryAttributesPicker', () => ({ CategoryAttributesPicker: () => null }));
vi.mock('../ShippingPicker', () => ({ ShippingPicker: () => null }));

import { DetailsSection } from '../DetailsSection';
import { ToastProvider } from '@/components/ui';
import { TYPING_DEBOUNCE_MS } from '@/hooks/useKaTypingSuggestions';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const CHIP = 'Elektronik › Smartphones › Apple';
const CHIPS = { ka_status: 'ok', ka_suggestions: [{ id: '161/173/apple', level: null, label: CHIP }] };
const NO_CATEGORY = { category: null, special_attributes: {}, missing_required: [], category_source: null, reached_prefix: null, ai_error: null };
const HINT = 'Keine passende Kategorie gefunden';

let root: Root;
let host: HTMLElement;
let formValues: () => AdCreateInput;

function Harness({ values, lockedFields }: { values: Partial<AdCreateInput>; lockedFields?: string[] }) {
  const methods = useForm<AdCreateInput>({ defaultValues: { type: 'OFFER', title: '', description: 'Text', images: [], special_attributes: {}, ...values } });
  formValues = methods.getValues;
  return <ToastProvider><FormProvider {...methods}><DetailsSection isEdit lockedFields={lockedFields} /></FormProvider></ToastProvider>;
}

const open = (values: Partial<AdCreateInput>, lockedFields?: string[]) => act(async () => { root.render(<Harness values={values} lockedFields={lockedFields} />); });
const titleInput = () => host.querySelector('input[name="title"]') as HTMLInputElement;
const type = (value: string) => act(async () => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(titleInput(), value);
  titleInput().dispatchEvent(new Event('input', { bubbles: true }));
});
const focus = () => act(async () => { titleInput().dispatchEvent(new FocusEvent('focusin', { bubbles: true })); });
const blur = () => act(async () => { titleInput().dispatchEvent(new FocusEvent('focusout', { bubbles: true })); });
const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const text = () => document.body.textContent ?? '';
const bodies = () => post.mock.calls.map(([, body]) => body as Record<string, unknown>);

beforeEach(() => {
  vi.useFakeTimers();
  state.ai = false;
  post.mockReset();
  post.mockResolvedValue({ ...NO_CATEGORY, ...CHIPS });
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => { root.unmount(); });
  host.remove();
  vi.useRealTimers();
});

describe('DetailsSection title and Kleinanzeigen suggestions: filled ad', () => {
  const filled = { title: 'MacBook Pro', category: '161/278' } as Partial<AdCreateInput>;

  it('with an AI, a changed title on blur asks once for chips only and keeps the category', async () => {
    state.ai = true;
    await open(filled);
    await focus();
    await type('iPhone 13 Pro');
    await blur();
    await wait(TYPING_DEBOUNCE_MS * 4);
    expect(bodies()).toEqual([{ title: 'iPhone 13 Pro', ka_only: true }]);
    expect(text()).toContain(CHIP);
    expect(formValues().category).toBe('161/278');
  });

  it('with an AI, an unchanged title asks nothing', async () => {
    state.ai = true;
    await open(filled);
    await focus();
    await blur();
    await wait(TYPING_DEBOUNCE_MS * 4);
    expect(post).not.toHaveBeenCalled();
  });

  it('a title that changed and came back asks nothing', async () => {
    state.ai = true;
    await open(filled);
    await focus();
    await type('iPhone');
    await type('MacBook Pro');
    await blur();
    expect(post).not.toHaveBeenCalled();
  });

  it('without an AI, opening the ad asks nothing, not even after a pause', async () => {
    await open(filled);
    await wait(TYPING_DEBOUNCE_MS * 4);
    await focus();
    await blur();
    await wait(TYPING_DEBOUNCE_MS * 4);
    expect(post).not.toHaveBeenCalled();
  });

  it('a locked category asks nothing, typing or blur', async () => {
    state.ai = true;
    await open(filled, ['category']);
    await focus();
    await type('iPhone 13 Pro');
    await blur();
    await wait(TYPING_DEBOUNCE_MS * 4);
    expect(post).not.toHaveBeenCalled();
    state.ai = false;
    await open(filled, ['category']);
    await type('iPhone 14');
    await wait(TYPING_DEBOUNCE_MS * 4);
    expect(post).not.toHaveBeenCalled();
  });
});

describe('DetailsSection title typing without an AI', () => {
  it('chips follow the typing: one request for a burst, none more on blur', async () => {
    await open({ title: '' });
    for (const value of ['iP', 'iPh', 'iPhone', 'iPhone 13']) {
      await type(value);
      await wait(100);
    }
    expect(post).not.toHaveBeenCalled();
    await wait(TYPING_DEBOUNCE_MS);
    expect(bodies()).toEqual([{ title: 'iPhone 13', ka_only: true }]);
    expect(text()).toContain(CHIP);
    await blur();
    await wait(TYPING_DEBOUNCE_MS * 4);
    expect(post).toHaveBeenCalledTimes(1);
  });

  it('a blur inside the pause asks once, the pending request does not ask again', async () => {
    await open({ title: '' });
    await type('iPhone 13');
    await wait(100);
    await blur();
    await wait(TYPING_DEBOUNCE_MS * 4);
    expect(post).toHaveBeenCalledTimes(1);
  });

  it('a refused session stops the asking while typing', async () => {
    post.mockResolvedValue({ ...NO_CATEGORY, ka_status: 'no-session', ka_suggestions: [] });
    await open({ title: '' });
    await type('iPhone');
    await wait(TYPING_DEBOUNCE_MS);
    expect(post).toHaveBeenCalledTimes(1);
    await type('iPhone 13');
    await wait(TYPING_DEBOUNCE_MS * 4);
    expect(post).toHaveBeenCalledTimes(1);
  });
});

describe('DetailsSection AI blur path stays as it was', () => {
  it('with an AI the typing asks nothing; the blur asks once, AI included', async () => {
    state.ai = true;
    await open({ title: '' });
    await type('iPhone 13');
    await wait(TYPING_DEBOUNCE_MS * 4);
    expect(post).not.toHaveBeenCalled();
    await blur();
    await wait(TYPING_DEBOUNCE_MS * 4);
    expect(bodies()).toEqual([{ title: 'iPhone 13', description: 'Text' }]);
  });

  it('AI down: chips, no pick-by-hand line, no toast; the flip into typing mode asks nothing extra', async () => {
    state.ai = true;
    post.mockResolvedValue({ ...NO_CATEGORY, ...CHIPS, ai_error: 'server' });
    await open({ title: '' });
    await type('iPhone 13');
    await blur();
    await wait(TYPING_DEBOUNCE_MS * 4);
    expect(post).toHaveBeenCalledTimes(1);
    expect(text()).toContain(CHIP);
    expect(text()).not.toContain(HINT);
    expect(text()).not.toContain('KI nicht erreichbar');
    expect(formValues().category ?? '').toBe('');
  });

  it('AI down, then typing: chips follow the typing', async () => {
    state.ai = true;
    post.mockResolvedValue({ ...NO_CATEGORY, ...CHIPS, ai_error: 'server' });
    await open({ title: '' });
    await type('iPhone 13');
    await blur();
    await wait(TYPING_DEBOUNCE_MS * 2);
    post.mockClear();
    await type('iPhone 14');
    await wait(TYPING_DEBOUNCE_MS);
    expect(bodies()).toEqual([{ title: 'iPhone 14', ka_only: true }]);
  });

  it('a key problem is still told next to the chips', async () => {
    state.ai = true;
    post.mockResolvedValue({ ...NO_CATEGORY, ...CHIPS, ai_error: 'auth' });
    await open({ title: '' });
    await type('iPhone 13');
    await blur();
    await wait(TYPING_DEBOUNCE_MS);
    expect(text()).toContain('KI-Schlüssel ungültig');
    expect(text()).not.toContain(HINT);
  });

  it('without chips the line and the toast stay', async () => {
    state.ai = true;
    post.mockResolvedValue({ ...NO_CATEGORY, ka_status: 'no-session', ka_suggestions: [], ai_error: 'server' });
    await open({ title: '' });
    await type('iPhone 13');
    await blur();
    await wait(TYPING_DEBOUNCE_MS);
    expect(text()).toContain(HINT);
    expect(text()).toContain('KI nicht erreichbar');
  });
});
