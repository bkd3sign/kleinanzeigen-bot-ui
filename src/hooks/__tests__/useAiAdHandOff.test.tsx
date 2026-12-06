import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, useRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { readFileSync } from 'node:fs';
import type { Catalog } from '@/types/catalog';
import type { GenerateAdResponse } from '@/hooks/useAds';

const catalog = JSON.parse(readFileSync('public/data/category_attributes.json', 'utf8')) as Catalog;
const mocks = vi.hoisted(() => ({ push: vi.fn(), toast: vi.fn() }));

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: mocks.push }) }));
vi.mock('@/lib/ads/category-attributes-client', () => ({ loadCatalog: async () => catalog }));
vi.mock('@/components/ui', () => ({ useToast: () => ({ toast: mocks.toast }) }));

import { useAiAdHandOff, type AiAdHandOff } from '../useAiAdHandOff';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let root: Root;
let host: HTMLElement;
let api: AiAdHandOff;

function Probe() {
  const lastResult = useRef<GenerateAdResponse | null>({ ad: { category: '195/196' }, missing_required: [], reached_prefix: null, ka_suggestions: [], ka_status: 'not-asked' } as unknown as GenerateAdResponse);
  api = useAiAdHandOff(lastResult, []);
  return null;
}

beforeEach(async () => {
  mocks.push.mockReset();
  mocks.toast.mockReset();
  sessionStorage.clear();
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => { root.render(<Probe />); });
});

afterEach(async () => {
  await act(async () => { root.unmount(); });
  host.remove();
});

describe('useAiAdHandOff', () => {
  it('opens the form with the missing required fields marked instead of saving', async () => {
    const ad = { title: 'Wohnung', category: '195/196', special_attributes: { qm_d: '65' }, shipping_type: 'PICKUP' };
    let handedOver = false;
    await act(async () => { handedOver = await api.handOffIfIncomplete(ad); });
    expect(handedOver).toBe(true);
    expect(mocks.push).toHaveBeenCalledWith('/ads/new?from=ai');
    expect(mocks.toast).toHaveBeenCalledWith('info', expect.stringContaining('Zimmer'));
    expect(JSON.parse(sessionStorage.getItem('ai_ad_hints') ?? '{}').missing_required).toEqual(['zimmer_d']);
    expect(JSON.parse(sessionStorage.getItem('ai_ad_data') ?? '{}').title).toBe('Wohnung');
  });

  it('lets a complete ad through', async () => {
    let handedOver = true;
    await act(async () => {
      handedOver = await api.handOffIfIncomplete({ title: 'W', category: '195/196', special_attributes: { qm_d: '65', zimmer_d: '2' }, shipping_type: 'PICKUP', price: 900, price_type: 'FIXED' });
    });
    expect(handedOver).toBe(false);
    expect(mocks.push).not.toHaveBeenCalled();
  });

  it('opens the form with the price marked when the rules left a priced type without price', async () => {
    const ad = { title: 'Wohnung', category: '195/196', special_attributes: { qm_d: '65', zimmer_d: '2' }, shipping_type: 'PICKUP', price_type: 'NEGOTIABLE' };
    let handedOver = false;
    await act(async () => { handedOver = await api.handOffIfIncomplete(ad); });
    expect(handedOver).toBe(true);
    expect(mocks.toast).toHaveBeenCalledWith('info', expect.stringContaining('Preis'));
    expect(JSON.parse(sessionStorage.getItem('ai_ad_hints') ?? '{}').price_missing).toBe(true);
  });

  it('a free ad needs no price', async () => {
    let handedOver = true;
    await act(async () => {
      handedOver = await api.handOffIfIncomplete({ title: 'W', category: '195/196', special_attributes: { qm_d: '65', zimmer_d: '2' }, shipping_type: 'PICKUP', price_type: 'GIVE_AWAY' });
    });
    expect(handedOver).toBe(false);
  });
});
