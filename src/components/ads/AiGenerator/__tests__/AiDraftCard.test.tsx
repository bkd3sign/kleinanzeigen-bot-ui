import { describe, it, expect, vi, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

vi.mock('@/components/ads/CategoryPicker/CategoryPicker', () => ({ CategoryPicker: () => null }));
vi.mock('@/components/ads/AdForm/CategoryAttributesPicker', () => ({ CategoryAttributesPicker: () => null }));

import { AiDraftCard, type DraftAd } from '../AiDraftCard';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let root: Root | null = null;
let host: HTMLElement | null = null;

async function render(ad: DraftAd) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root!.render(
      <AiDraftCard
        ad={ad} version={1} images={[]} onChange={vi.fn()} onPreview={vi.fn()} onAddPhotos={vi.fn()}
        onSuggestion={vi.fn()} onSave={vi.fn()} saving={false} onOpenInForm={vi.fn()} onDiscard={vi.fn()}
      />,
    );
  });
}

const checked = () => [...document.querySelectorAll('label input[type="checkbox"]')]
  .filter((c) => (c as HTMLInputElement).checked).map((c) => c.closest('label')?.textContent ?? '');

afterEach(async () => {
  await act(async () => { root?.unmount(); });
  host?.remove();
  root = null;
  host = null;
});

const base: DraftAd = { title: 'Gerät', description: 'Ein Gerät', price: 50, price_type: 'FIXED', type: 'OFFER', category: '161/278' };

describe('AiDraftCard price hint', () => {
  it('shows market range and condition note as one line under the price', async () => {
    await render({ ...base, shipping_type: 'PICKUP', price_hint: { market_low: 30, market_high: 60, condition_note: 'gebraucht' } });
    expect(document.body.textContent).toContain('Marktwert gebraucht 30–60 € · gebraucht');
  });

  it('shows no line without a hint', async () => {
    await render({ ...base, shipping_type: 'PICKUP' });
    expect(document.body.textContent).not.toContain('Marktwert');
  });
});

describe('AiDraftCard shipping fields', () => {
  it('hides package size and carriers unless Versandart is Versand', async () => {
    await render({ ...base, shipping_type: 'PICKUP', shipping_options: ['DHL_2'] });
    expect(document.body.textContent).not.toContain('Versandoption wählen');
  });

  it('shows the form picker with the draft options and no „Direkt verkaufen“', async () => {
    await render({ ...base, shipping_type: 'SHIPPING', shipping_options: ['DHL_5'] });
    expect(document.body.textContent).toContain('Versandoption wählen');
    expect(document.body.textContent).toContain('Mittel');
    expect(checked()).toHaveLength(1);
    expect(checked()[0]).toContain('DHL Paket 5 kg');
    expect(document.body.textContent).not.toContain('Direkt verkaufen');
  });

  it('hides the picker for a wanted ad', async () => {
    await render({ ...base, type: 'WANTED', shipping_type: 'SHIPPING' });
    expect(document.body.textContent).not.toContain('Versandoption wählen');
  });
});
