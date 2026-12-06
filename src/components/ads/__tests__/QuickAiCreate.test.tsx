import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { readFileSync } from 'node:fs';
import type { Catalog } from '@/types/catalog';

const catalog = JSON.parse(readFileSync('public/data/category_attributes.json', 'utf8')) as Catalog;

const mocks = vi.hoisted(() => ({
  push: vi.fn(),
  createAd: vi.fn(),
  toast: vi.fn(),
  ad: {} as Record<string, unknown>,
}));

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: mocks.push }) }));
vi.mock('@/lib/ads/category-attributes-client', () => ({ loadCatalog: async () => catalog }));
vi.mock('@/hooks/useAiAvailable', () => ({ useAiAvailable: () => ({ isAiAvailable: true }) }));
vi.mock('@/hooks/useCategories', () => ({ useCategoryName: () => () => '' }));
vi.mock('@/hooks/useStagedImages', () => ({
  useStagedImages: () => ({
    staged: [], stagedFiles: [], sentFiles: [], fileInputKey: 0, addFiles: vi.fn(), removeAt: vi.fn(), markSent: vi.fn(), reset: vi.fn(), resizeForAi: vi.fn(),
  }),
}));
vi.mock('@/hooks/useAds', () => ({
  useGenerateAd: () => ({
    mutateAsync: async () => ({ ad: mocks.ad, category_source: null, missing_required: [], reached_prefix: null, ka_suggestions: [], ka_status: 'not-asked', notices: [] }),
  }),
  useCreateAd: () => ({ mutateAsync: mocks.createAd }),
}));
vi.mock('@/components/ui', async () => {
  const actual = await vi.importActual<Record<string, unknown>>('@/components/ui');
  return { ...actual, useToast: () => ({ toast: mocks.toast }) };
});
vi.mock('@/components/ads/AttributeChips', () => ({
  AttributeChips: ({ attrs }: { attrs: Record<string, unknown> }) => <span data-testid="chips">{Object.keys(attrs).join(',')}</span>,
}));
vi.mock('@/components/ads/CategoryPicker/CategoryPicker', () => ({
  CategoryPicker: ({ onChange }: { onChange: (c: string) => void }) => <button onClick={() => onChange('161/278')}>pick-category</button>,
}));

import { QuickAiCreate } from '../QuickAiCreate';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let root: Root;
let host: HTMLElement;

// The result opens in a dialog portaled to the body, so search the whole document
const button = (text: string) => [...document.querySelectorAll('button')].find((b) => b.textContent?.includes(text))!;

async function generateThenSave(ad: Record<string, unknown>) {
  mocks.ad = { title: 'Wohnung', description: 'Schöne Wohnung', price: 100, price_type: 'FIXED', type: 'OFFER', shipping_type: 'PICKUP', ...ad };
  await act(async () => { root.render(<QuickAiCreate />); });
  const prompt = host.querySelector<HTMLInputElement>('input[type="text"]')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(prompt, 'Wohnung');
    prompt.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(async () => { button('Anzeige generieren').click(); });
  await act(async () => { button('Entwurf speichern').click(); });
}

beforeEach(() => {
  mocks.push.mockReset();
  mocks.createAd.mockReset().mockResolvedValue({ file: 'ads/x/x.yaml' });
  mocks.toast.mockReset();
  sessionStorage.clear();
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => { root.unmount(); });
  host.remove();
});

describe('QuickAiCreate required fields', () => {
  it('quick create opens the form when required fields are missing', async () => {
    await generateThenSave({ category: '195/196', special_attributes: { qm_d: '65' } });
    expect(mocks.createAd).not.toHaveBeenCalled();
    expect(mocks.push).toHaveBeenCalledWith('/ads/new?from=ai');
    expect(mocks.toast).toHaveBeenCalledWith('info', expect.stringContaining('Zimmer'));
    const hints = JSON.parse(sessionStorage.getItem('ai_ad_hints') ?? '{}') as { missing_required?: string[] };
    expect(hints.missing_required).toEqual(['zimmer_d']);
  });

  it('saves directly when every required field is filled', async () => {
    await generateThenSave({ category: '195/196', special_attributes: { qm_d: '65', zimmer_d: '2' } });
    expect(mocks.createAd).toHaveBeenCalledTimes(1);
    expect(mocks.push).not.toHaveBeenCalled();
  });
});

describe('QuickAiCreate result dialog', () => {
  const generate = async (ad: Record<string, unknown>) => {
    mocks.ad = { title: 'Wohnung', description: 'Schöne Wohnung', price: 100, price_type: 'FIXED', type: 'OFFER', shipping_type: 'PICKUP', ...ad };
    await act(async () => { root.render(<QuickAiCreate />); });
    const prompt = host.querySelector<HTMLInputElement>('input[type="text"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(prompt, 'x');
      prompt.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => { button('Anzeige generieren').click(); });
  };

  it('a category change drops attributes the new category lacks, keeps matching ones and says so', async () => {
    await generate({ category: '195/196', special_attributes: { condition_s: 'new', qm_d: '65', zimmer_d: '2' } });
    await act(async () => { button('pick-category').click(); });
    expect(document.querySelector('[data-testid="chips"]')?.textContent).toBe('condition_s');
    expect(document.body.textContent).toContain('2 Merkmale passen nicht zur neuen Kategorie und wurden entfernt');
  });

  const carrierNames = () => [...document.querySelectorAll('label input[type="checkbox"]')].map((c) => c.closest('label')?.textContent ?? '');
  const checkedCarriers = () => [...document.querySelectorAll('label input[type="checkbox"]')]
    .filter((c) => (c as HTMLInputElement).checked).map((c) => c.closest('label')?.textContent ?? '');

  it('shows package size and carriers only for Versandart Versand', async () => {
    await generate({ category: '161/278', shipping_type: 'PICKUP' });
    expect(document.body.textContent).not.toContain('Versandoption wählen');
    await act(async () => { root.unmount(); });
    root = createRoot(host);
    await generate({ category: '161/278', shipping_type: 'SHIPPING', shipping_options: ['DHL_2'] });
    expect(document.body.textContent).toContain('Versandoption wählen');
    expect(document.body.textContent).not.toContain('Direkt verkaufen');
    expect(checkedCarriers()).toHaveLength(1);
  });

  it('the size cards follow the options after the KI refines the ad', async () => {
    await generate({ category: '161/278', shipping_type: 'PICKUP' });
    const refine = async (ad: Record<string, unknown>) => {
      mocks.ad = { title: 'Wohnung', description: 'Schöne Wohnung', price: 100, price_type: 'FIXED', type: 'OFFER', category: '161/278', ...ad };
      const field = document.querySelector('input[aria-label="Nachbessern"]')!;
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(field, 'Versand anbieten');
        field.dispatchEvent(new Event('input', { bubbles: true }));
      });
      await act(async () => { button('Verbessern').click(); });
    };
    await refine({ shipping_type: 'SHIPPING', shipping_options: ['DHL_2', 'Hermes_S'] });
    expect(carrierNames().some((t) => t.includes('Hermes Päckchen'))).toBe(true);
    expect(checkedCarriers().map((t) => t.includes('DHL Paket 2 kg') || t.includes('Hermes S-Paket'))).toEqual([true, true]);
    await refine({ shipping_type: 'SHIPPING', shipping_options: ['DHL_5'] });
    expect(carrierNames().some((t) => t.includes('Hermes M-Paket'))).toBe(true);
    expect(carrierNames().some((t) => t.includes('Hermes Päckchen'))).toBe(false);
    expect(checkedCarriers()).toHaveLength(1);
    expect(checkedCarriers()[0]).toContain('DHL Paket 5 kg');
  });

  it('shows the price hint as a muted line under the price', async () => {
    await generate({ category: '161/278', price_hint: { market_low: 30, market_high: 60, condition_note: 'gebraucht' } });
    expect(document.body.textContent).toContain('Marktwert gebraucht 30–60 € · gebraucht');
  });
});
