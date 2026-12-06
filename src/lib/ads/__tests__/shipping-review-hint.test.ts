import { describe, expect, it } from 'vitest';
import { shippingReviewHint } from '../status';
import { unknownShippingOptions } from '@/lib/shipping';
import type { AdListItem } from '@/types/ad';

type HintInput = Parameters<typeof shippingReviewHint>[0];
const offer = (extra: Partial<HintInput>): HintInput => ({ type: 'OFFER' as AdListItem['type'], shipping_type: 'SHIPPING', ...extra });

describe('unknownShippingOptions', () => {
  it('keeps exactly the codes the bot cannot map', () => {
    expect(unknownShippingOptions(['DHL_2', 'Hermes_Päckchen', 'DHL_31,5', 'Hermes_L'])).toEqual([]);
    expect(unknownShippingOptions(['DHL_2', 'DHL_99', 'hermes_s', 'DHL_001'])).toEqual(['DHL_99', 'hermes_s', 'DHL_001']);
    expect(unknownShippingOptions(null)).toEqual([]);
  });
});

describe('shippingReviewHint', () => {
  it('names an unknown code of a shipped offer, also when the download warning is set', () => {
    expect(shippingReviewHint(offer({ shipping_options: ['DHL_99'], needs_shipping_review: true })))
      .toBe('Unbekannte Versandoption „DHL_99“ – der Bot kennt sie nicht. Versand in der Anzeige neu wählen und speichern.');
    expect(shippingReviewHint(offer({ shipping_options: ['X', 'Y'] }))).toMatch(/^Unbekannte Versandoptionen „X“, „Y“ – /);
  });

  it('keeps the download warning text, and stays quiet for pickup ads, wanted ads and known codes', () => {
    expect(shippingReviewHint(offer({ shipping_options: ['DHL_2'], needs_shipping_review: true }))).toMatch(/^Beim Download wurde keine Paketgröße erkannt/);
    expect(shippingReviewHint(offer({ shipping_type: 'PICKUP', shipping_options: ['DHL_99'] }))).toBeNull();
    expect(shippingReviewHint(offer({ type: 'WANTED', shipping_options: ['DHL_99'] }))).toBeNull();
    expect(shippingReviewHint(offer({ shipping_options: ['DHL_2'] }))).toBeNull();
  });
});
