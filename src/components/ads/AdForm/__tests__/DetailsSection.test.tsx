import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, type ComponentProps } from 'react';
import { readFileSync } from 'node:fs';
import { createRoot, type Root } from 'react-dom/client';
import { FormProvider, useForm } from 'react-hook-form';
import type { Catalog } from '@/types/catalog';
import type { AdCreateInput } from '@/validation/schemas';
import type { FeeNotice as FeeNoticeData } from '@/lib/ads/fee-rules';

const catalog = JSON.parse(readFileSync('public/data/category_attributes.json', 'utf8')) as Catalog;

vi.mock('@/hooks/useCatalog', () => ({ useCatalog: () => catalog }));
vi.mock('@/lib/ads/category-attributes-client', () => ({ loadedCatalog: () => catalog, loadCatalog: async () => catalog }));
vi.mock('@/hooks/usePriceComparison', () => ({ usePriceComparison: () => ({ kind: 'idle' }) }));
vi.mock('@/hooks/useAiAvailable', () => ({ useAiAvailable: () => false }));
vi.mock('../../CategoryPicker/CategoryPicker', () => ({
  CategoryPicker: ({ onChange }: { onChange: (c: string) => void }) => <button type="button" data-testid="pick" onClick={() => onChange('130/283/entlaufen')} />,
}));
vi.mock('../../ImageGallery/ImageGallery', () => ({ ImageGallery: () => null }));
vi.mock('../CategoryAttributesPicker', () => ({ CategoryAttributesPicker: () => null }));
vi.mock('../ShippingPicker', () => ({ ShippingPicker: () => <div data-testid="shipping-picker" /> }));

import { DetailsSection } from '../DetailsSection';
import { ToastProvider } from '@/components/ui';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let root: Root;
let host: HTMLElement;

let formValues: () => AdCreateInput;
let dirtyFields: () => Record<string, unknown>;
type DetailsSectionProps = ComponentProps<typeof DetailsSection>;

function Harness({ values, feeFooter, adIssue }: { values: Partial<AdCreateInput>; feeFooter?: FeeNoticeData | null; adIssue?: DetailsSectionProps['adIssue'] }) {
  const methods = useForm<AdCreateInput>({ defaultValues: { type: 'OFFER', title: 'Katze', description: 'Eine Katze', images: [], special_attributes: {}, ...values } });
  formValues = methods.getValues;
  dirtyFields = () => methods.formState.dirtyFields;
  return <ToastProvider><FormProvider {...methods}><DetailsSection isEdit feeFooter={feeFooter} adIssue={adIssue} /></FormProvider></ToastProvider>;
}

const render = (values: Partial<AdCreateInput>, feeFooter?: FeeNoticeData | null, adIssue?: DetailsSectionProps['adIssue']) => act(async () => { root.render(<Harness values={values} feeFooter={feeFooter} adIssue={adIssue} />); });
const notices = () => [...host.querySelectorAll('[role="status"]')].map((n) => n.textContent ?? '');

Element.prototype.scrollIntoView = vi.fn();
beforeEach(() => {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => { root.unmount(); });
  host.remove();
});

describe('DetailsSection category without price and without Versand (130/283/entlaufen)', () => {
  const stored = { category: '130/283/entlaufen', price: 20, price_type: 'FIXED', shipping_type: 'SHIPPING' } as Partial<AdCreateInput>;

  it('shows the price notice in a CatalogNotice, not as a plain tip line', async () => {
    await render(stored);
    expect(notices().some((t) => t.startsWith('Kein Preis in dieser Kategorie') && t.includes('In dieser Kategorie gibt es bei Kleinanzeigen keinen Preis.'))).toBe(true);
    expect(host.querySelector('[role="status"]')?.closest('[class*="fieldNotice"]')).not.toBeNull();
  });

  it('renders no shipping field and no package sizes, only the notice for the stored Versandart', async () => {
    await render(stored);
    expect([...host.querySelectorAll('label')].some((l) => l.textContent?.startsWith('Versandart'))).toBe(false);
    expect(host.querySelector('select[name="shipping_type"]')).toBeNull();
    expect(host.querySelector('[data-testid="shipping-picker"]')).toBeNull();
    expect(notices()).toContain('In dieser Kategorie gibt es bei Kleinanzeigen keinen Versand. Beim Speichern wird die Versandart (Versand) entfernt.');
  });

  it('shows nothing about Versand when NOT_APPLICABLE is stored', async () => {
    await render({ ...stored, shipping_type: 'NOT_APPLICABLE' });
    expect(notices().some((t) => t.includes('Versand'))).toBe(false);
  });

  it('a category with Versand still has the field', async () => {
    await render({ category: '161/173/apple', price: 20, price_type: 'FIXED', shipping_type: 'SHIPPING' });
    expect(host.querySelector('select[name="shipping_type"]')).not.toBeNull();
  });
});

describe('DetailsSection fix for a category without Versand', () => {
  const stored = { category: '210/280', price: 20, price_type: 'FIXED', shipping_type: 'SHIPPING', shipping_options: ['DHL_2'] } as Partial<AdCreateInput>;
  const issue: DetailsSectionProps['adIssue'] = {
    jobId: 'j1',
    issue: { title: 'Gartenarbeit', area: 'shipping', cause: 'Kategorie hat bei Kleinanzeigen keinen Versand', fix: { kind: 'shipping-off' } },
  };
  const fixButton = () => [...host.querySelectorAll('button')].find((b) => b.textContent === 'Versand entfernen');

  it('sets NOT_APPLICABLE and clears the options, leaving the save to the user', async () => {
    await render(stored, null, issue);
    await act(async () => { fixButton()!.click(); });
    expect(formValues().shipping_type).toBe('NOT_APPLICABLE');
    expect(formValues().shipping_options).toEqual([]);
    expect(dirtyFields().shipping_type).toBe(true);
    expect(host.textContent).toContain('Übernommen. Jetzt speichern');
  });

  it('shows no applied-notice before the button is used', async () => {
    await render(stored, null, issue);
    expect(host.textContent).not.toContain('Übernommen. Jetzt speichern');
  });

  it('shows nothing once the saved ad no longer holds Versand', async () => {
    await render({ ...stored, shipping_type: 'NOT_APPLICABLE', shipping_options: [] }, null, issue);
    expect(host.textContent).not.toContain('Kategorie hat bei Kleinanzeigen keinen Versand');
    expect(host.textContent).not.toContain('Übernommen. Jetzt speichern');
    expect(fixButton()).toBeUndefined();
  });

  it('offers no fix for another shipping cause', async () => {
    await render(stored, null, { jobId: 'j1', issue: { title: 'x', area: 'shipping', cause: 'Versand-Angaben passen nicht' } });
    expect(fixButton()).toBeUndefined();
  });
});

describe('DetailsSection category pick', () => {
  it('sets the value the picked category fixes, also from an empty attribute set', async () => {
    await render({ category: '161/173/apple', price: 20, price_type: 'FIXED', shipping_type: 'PICKUP', special_attributes: {} });
    await act(async () => { host.querySelector<HTMLButtonElement>('[data-testid="pick"]')!.click(); });
    expect(formValues().category).toBe('130/283/entlaufen');
    expect(formValues().special_attributes).toEqual({ art_s: 'entlaufen' });
  });
});

describe('DetailsSection catalog rules of type and direct buy', () => {
  const buttons = () => [...host.querySelectorAll('button')].map((b) => b.textContent);

  it('does not render „Ich suche“ in an offer-only category', async () => {
    await render({ category: '130/138/aquarium', price: 20, price_type: 'FIXED', shipping_type: 'NOT_APPLICABLE', type: 'OFFER' });
    expect(buttons()).toContain('Ich biete');
    expect(buttons()).not.toContain('Ich suche');
    expect(notices()).toEqual([]);
  });

  it('announces a stored wanted ad there, and opening changes nothing', async () => {
    await render({ category: '130/138/aquarium', price: 20, price_type: 'FIXED', shipping_type: 'PICKUP', type: 'WANTED' });
    expect(notices().some((t) => t.includes('nur Angebote möglich'))).toBe(true);
    expect(formValues().type).toBe('WANTED');
  });

  it('lists the price types with the catalog text („VB“)', async () => {
    await render({ category: '195/203', price: 20, price_type: 'FIXED', shipping_type: 'PICKUP' });
    expect(host.querySelector('select[name="price_type"]')?.textContent).toContain('VB');
  });

  it('announces a stored „Direkt verkaufen“ in a category without it and keeps it until saved', async () => {
    await render({ category: '231/286', price: 20, price_type: 'FIXED', shipping_type: 'SHIPPING', shipping_options: ['DHL_2'], sell_directly: true });
    expect(notices().some((t) => t.includes('kein „Direkt kaufen“'))).toBe(true);
    expect(formValues().sell_directly).toBe(true);
  });

  it('shows no direct-buy notice where it is offered', async () => {
    await render({ category: '161/173/apple', price: 20, price_type: 'FIXED', shipping_type: 'SHIPPING', sell_directly: true });
    expect(notices()).toEqual([]);
  });
});

describe('DetailsSection stays silent when nothing is lost', () => {
  it('stored pickup and a price type without price in Entlaufen: no notice, no Versand field', async () => {
    await render({ category: '130/283/entlaufen', price_type: 'NEGOTIABLE', shipping_type: 'PICKUP' });
    expect(notices()).toEqual([]);
    expect(host.querySelector('select[name="shipping_type"]')).toBeNull();
  });
});

describe('DetailsSection fee line', () => {
  const FEE_LINE = 'Kostet bei Kleinanzeigen 9,99 € – der Bot kann nicht bezahlen.';
  const fee = { price: '9,99 €' } as FeeNoticeData;
  const feeLine = () => [...host.querySelectorAll('[role="status"]')].find((n) => n.textContent === FEE_LINE);

  it('shows the fee directly under the price row', async () => {
    await render({ category: '161/173/apple', price: 20, price_type: 'FIXED', shipping_type: 'PICKUP' }, fee);
    const line = feeLine();
    expect(line).toBeDefined();
    expect(line?.previousElementSibling?.querySelector('input[name="price"]')).not.toBeNull();
  });

  it('still shows it where the category has no price field', async () => {
    await render({ category: '130/283/entlaufen', price_type: 'NEGOTIABLE', shipping_type: 'PICKUP' }, fee);
    expect(host.querySelector('input[name="price"]')).toBeNull();
    expect(feeLine()).toBeDefined();
  });

  it('shows nothing without a fee', async () => {
    await render({ category: '161/173/apple', price: 20, price_type: 'FIXED', shipping_type: 'PICKUP' }, null);
    expect(feeLine()).toBeUndefined();
  });
});
