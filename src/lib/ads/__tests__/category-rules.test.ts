import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import type { Catalog, CategoryRules } from '@/types/catalog';
import {
  getCategoryRules,
  priceLabel,
  isPriceShown,
  priceTypeOptions,
  priceTypeName,
  isBuyNowShown,
  hiddenBuyNowNotice,
  hiddenWantedNotice,
  isWantedAllowed,
  packageSizeGroup,
  showsPackageSizes,
  packagePreselect,
  hiddenPriceFields,
  categoryRuleErrors,
  checkedFormValues,
  hiddenPriceNotice,
  categoryRulePatch,
  applyCategoryRules,
  shippingTypeOptions,
  hiddenShippingNotice,
  isShippingShown,
  isPriceMissing,
} from '../category-rules';
import { adCreateSchema } from '@/validation/schemas';

const catalog = JSON.parse(readFileSync('public/data/category_attributes.json', 'utf8')) as Catalog;

describe('no rules means today\'s behavior', () => {
  it('returns null for a top-level, unknown or rule-less category', () => {
    expect(getCategoryRules(catalog, '195')).toBeNull();
    expect(getCategoryRules(catalog, '999/999')).toBeNull();
    expect(getCategoryRules(catalog, '')).toBeNull();
  });

  it('shows the price, allows both ad types and all price types', () => {
    expect(isPriceShown(null)).toBe(true);
    expect(priceLabel(null)).toBe('Preis (EUR)');
    expect(isWantedAllowed(null)).toBe(true);
    expect(packageSizeGroup(null)).toBeNull();
    expect(priceTypeOptions(null, [{ value: 'FIXED', label: 'Festpreis' }])).toEqual([{ value: 'FIXED', label: 'Festpreis' }]);
    expect(showsPackageSizes('OFFER')).toBe(true);
    expect(categoryRuleErrors(null, { contact_street: '', contact_zipcode: '' })).toEqual([]);
  });
});

describe('price label and hidden price', () => {
  it('labels rentals „Kaltmiete“ (195/203) and walks up from a deeper id', () => {
    expect(priceLabel(getCategoryRules(catalog, '195/203'))).toBe('Kaltmiete (EUR)');
    expect(priceLabel(getCategoryRules(catalog, '195/203/9999'))).toBe('Kaltmiete (EUR)');
  });

  it('labels furnished rentals „Warmmiete“ (195/199)', () => {
    expect(priceLabel(getCategoryRules(catalog, '195/199'))).toBe('Warmmiete (EUR)');
  });

  it('hides the price for job categories (102/118)', () => {
    expect(isPriceShown(getCategoryRules(catalog, '102/118'))).toBe(false);
  });

  it('leaves nothing to type for a hidden price on a new ad', () => {
    expect(hiddenPriceFields(getCategoryRules(catalog, '102/118'))).toEqual({ price_type: 'NOT_APPLICABLE', price: undefined });
    expect(hiddenPriceFields(getCategoryRules(catalog, '195/203'))).toBeNull();
    expect(hiddenPriceFields(null)).toBeNull();
  });
});

describe('only allowed price types', () => {
  it('limits the dropdown to the rule set\'s price types', () => {
    const all = [
      { value: 'FIXED', label: 'Festpreis' },
      { value: 'NEGOTIABLE', label: 'Verhandlungsbasis' },
      { value: 'GIVE_AWAY', label: 'Zu verschenken' },
    ];
    const rules = getCategoryRules(catalog, '130/138'); // no GIVE_AWAY
    expect(priceTypeOptions(rules, all).map((o) => o.value)).toEqual(['FIXED', 'NEGOTIABLE']);
    expect(priceTypeOptions(getCategoryRules(catalog, '195/203'), all)).toHaveLength(3);
  });
});

describe('package size suggestion', () => {
  it('maps SMALL / MEDIUM / LARGE to the size groups S / M / L', () => {
    expect(packageSizeGroup(getCategoryRules(catalog, '161/172'))).toBe('S');
    expect(packageSizeGroup(getCategoryRules(catalog, '161/228'))).toBe('L');
    expect(packageSizeGroup({ ...getCategoryRules(catalog, '161/172')!, packageSize: 'MEDIUM' })).toBe('M');
    expect(packageSizeGroup(getCategoryRules(catalog, '195/203'))).toBeNull();
  });
});

describe('package size preselect', () => {
  const state = { isEdit: false, type: 'OFFER' as const, shippingType: 'SHIPPING', optionCount: 0, applied: null };

  it('preselects once the ad is an offer with Versand and no options', () => {
    expect(packagePreselect('S', state)).toBe('S');
  });

  it('waits under „Nur Abholung“ and preselects after the switch to Versand', () => {
    expect(packagePreselect('S', { ...state, shippingType: 'PICKUP' })).toBeNull();
    expect(packagePreselect('S', state)).toBe('S');
  });

  it('never touches an existing ad, a wanted ad, chosen options or an already applied group', () => {
    expect(packagePreselect('S', { ...state, isEdit: true })).toBeNull();
    expect(packagePreselect('S', { ...state, type: 'WANTED' })).toBeNull();
    expect(packagePreselect('S', { ...state, optionCount: 2 })).toBeNull();
    expect(packagePreselect('S', { ...state, applied: 'S' })).toBeNull();
    expect(packagePreselect(null, state)).toBeNull();
  });
});

describe('wanted locked where offer only', () => {
  it('forbids WANTED for the offer-only categories', () => {
    expect(isWantedAllowed(getCategoryRules(catalog, '130/138'))).toBe(false);
    expect(isWantedAllowed(getCategoryRules(catalog, '195/203'))).toBe(true);
  });
});

describe('wanted hides buy-now and package sizes', () => {
  it('shows only the shipping type for WANTED', () => {
    expect(showsPackageSizes('WANTED')).toBe(false);
    expect(showsPackageSizes('OFFER')).toBe(true);
  });

  it('does not require a package size for a WANTED ad with SHIPPING', () => {
    const base = {
      type: 'WANTED', title: 'Suche eine Kamera', description: 'Ich suche eine Kamera.', shipping_type: 'SHIPPING',
      price: 10, category: '161/172', shipping_options: [],
    };
    expect(adCreateSchema.safeParse(base).success).toBe(true);
    expect(adCreateSchema.safeParse({ ...base, type: 'OFFER' }).success).toBe(false);
  });
});

describe('real-estate address required', () => {
  const rules = getCategoryRules(catalog, '195/203');

  it('requires street and zip code where the rule set asks for an address', () => {
    expect(categoryRuleErrors(rules, { contact_street: '', contact_zipcode: '' })).toEqual([
      { field: 'contact_street', message: 'Straße und Hausnummer sind bei Immobilien Pflicht' },
      { field: 'contact_zipcode', message: 'PLZ ist bei Immobilien Pflicht' },
    ]);
    expect(categoryRuleErrors(rules, { contact_street: ' ', contact_zipcode: '10115' })).toHaveLength(1);
    expect(categoryRuleErrors(rules, { contact_street: 'Hauptstr. 1', contact_zipcode: '10115' })).toEqual([]);
  });

  it('counts the street and zip code of the config defaults (the bot merges them)', () => {
    expect(categoryRuleErrors(rules, { contact_street: '', contact_zipcode: '' }, { street: 'Hauptstr. 1', zipcode: '10115' })).toEqual([]);
    expect(categoryRuleErrors(rules, { contact_street: '', contact_zipcode: '' }, { zipcode: '10115' })).toHaveLength(1);
  });

  it('asks for nothing in categories without the flag', () => {
    expect(categoryRuleErrors(getCategoryRules(catalog, '130/138'), { contact_street: '', contact_zipcode: '' })).toEqual([]);
  });
});

describe('schema limits', () => {
  const ok = {
    type: 'OFFER', title: 'Ein langer Titel', description: 'Eine lange Beschreibung.', shipping_type: 'PICKUP',
    price: 10, category: '195/203',
  };

  it('limits the price to 8 characters', () => {
    expect(adCreateSchema.safeParse({ ...ok, price: 12345678 }).success).toBe(true);
    const r = adCreateSchema.safeParse({ ...ok, price: 123456789 });
    expect(r.success).toBe(false);
    expect(r.error?.issues[0].message).toBe('Preis darf maximal 8 Zeichen haben');
  });

  it('limits the contact name to 30 characters', () => {
    expect(adCreateSchema.safeParse({ ...ok, contact_name: 'x'.repeat(30) }).success).toBe(true);
    const r = adCreateSchema.safeParse({ ...ok, contact_name: 'x'.repeat(31) });
    expect(r.error?.issues[0].message).toBe('Name darf maximal 30 Zeichen haben');
  });

  it('rejects exponent notation as a price', () => {
    expect(adCreateSchema.safeParse({ ...ok, price: 1e21 }).success).toBe(false);
  });

  it('accepts shipping_type NOT_APPLICABLE (the bot writes it for flats and jobs)', () => {
    expect(adCreateSchema.safeParse({ ...ok, shipping_type: 'NOT_APPLICABLE' }).success).toBe(true);
  });

  it('accepts NOT_APPLICABLE without a price, but not FIXED', () => {
    const { price: _price, ...noPrice } = ok;
    expect(adCreateSchema.safeParse({ ...noPrice, price_type: 'NOT_APPLICABLE' }).success).toBe(true);
    const r = adCreateSchema.safeParse({ ...noPrice, price_type: 'FIXED' });
    expect(r.error?.issues[0].message).toBe('Preis muss eine Zahl sein');
  });
});

describe('shipping type options', () => {
  const values = (stored?: unknown) => shippingTypeOptions(stored).map((o) => o.value);

  it('offers pickup and shipping', () => {
    expect(values('PICKUP')).toEqual(['PICKUP', 'SHIPPING']);
  });

  it('keeps a stored NOT_APPLICABLE selectable', () => {
    expect(values('NOT_APPLICABLE')).toEqual(['PICKUP', 'SHIPPING', 'NOT_APPLICABLE']);
    expect(shippingTypeOptions('NOT_APPLICABLE').at(-1)?.label).toBe('Nicht zutreffend');
  });
});

describe('category without Versand (shippable: false)', () => {
  const entlaufen = getCategoryRules(catalog, '130/283/entlaufen');

  it('shows no shipping field there, but everywhere else', () => {
    expect(isShippingShown(entlaufen)).toBe(false);
    expect(isShippingShown(getCategoryRules(catalog, '161/173/apple'))).toBe(true);
    expect(isShippingShown(null)).toBe(true);
  });

  it('announces only what the user loses: a stored Versand (or package options), never a stored pickup', () => {
    expect(hiddenShippingNotice(entlaufen, 'SHIPPING')).toBe(
      'In dieser Kategorie gibt es bei Kleinanzeigen keinen Versand. Beim Speichern wird die Versandart (Versand) entfernt.',
    );
    expect(hiddenShippingNotice(entlaufen, 'PICKUP', ['DHL_2'])).toContain('(Versandoptionen)');
    expect(hiddenShippingNotice(entlaufen, 'PICKUP')).toBeNull();
    expect(hiddenShippingNotice(entlaufen, 'PICKUP', [])).toBeNull();
    expect(hiddenShippingNotice(entlaufen, undefined)).toBeNull();
    expect(hiddenShippingNotice(entlaufen, 'NOT_APPLICABLE')).toBeNull();
    expect(hiddenShippingNotice(getCategoryRules(catalog, '161/173/apple'), 'SHIPPING')).toBeNull();
    expect(hiddenShippingNotice(null, 'SHIPPING')).toBeNull();
  });

  it('stores NOT_APPLICABLE for a stored pickup without a notice', () => {
    expect(checkedFormValues({ shipping_type: 'PICKUP' }, entlaufen).shipping_type).toBe('NOT_APPLICABLE');
  });

  it('saves NOT_APPLICABLE as Versandart in form, generator and validation', () => {
    const ok = { type: 'OFFER', title: 'Ein langer Titel', description: 'Eine lange Beschreibung.', category: '130/283/entlaufen', price_type: 'NEGOTIABLE' };
    for (const stored of ['SHIPPING', 'PICKUP', undefined]) {
      expect(checkedFormValues({ ...ok, shipping_type: stored }, entlaufen).shipping_type).toBe('NOT_APPLICABLE');
    }
    expect(adCreateSchema.safeParse(checkedFormValues({ ...ok, shipping_type: 'SHIPPING' }, entlaufen)).success).toBe(true);
    expect(checkedFormValues({ ...ok, shipping_type: 'SHIPPING' }, getCategoryRules(catalog, '161/173/apple')).shipping_type).toBe('SHIPPING');
    expect(categoryRulePatch(entlaufen, { shipping_type: 'SHIPPING', price_type: 'NOT_APPLICABLE' })).toEqual({ shipping_type: 'NOT_APPLICABLE' });
    expect(categoryRulePatch(entlaufen, { shipping_type: 'NOT_APPLICABLE', price_type: 'NOT_APPLICABLE' })).toEqual({});
    expect(applyCategoryRules({ shipping_type: 'SHIPPING', price_type: 'NOT_APPLICABLE', shipping_options: ['x'], sell_directly: true }, entlaufen))
      .toEqual({ shipping_type: 'NOT_APPLICABLE', price_type: 'NOT_APPLICABLE', sell_directly: false });
  });
});

describe('stored price type in a price-less category', () => {
  const jobs = getCategoryRules(catalog, '102/118');
  const apr = { enabled: true, strategy: 'PERCENTAGE' as const, amount: 5, min_price: 1 };
  const ok = {
    type: 'OFFER', title: 'Ein langer Titel', description: 'Eine lange Beschreibung.', shipping_type: 'PICKUP',
    category: '102/118',
  };

  it('saves FIXED with a price as NOT_APPLICABLE without price', () => {
    const checked = checkedFormValues({ ...ok, price_type: 'FIXED', price: 40 }, jobs);
    const parsed = adCreateSchema.safeParse(checked);
    expect(parsed.success).toBe(true);
    expect(parsed.data?.price_type).toBe('NOT_APPLICABLE');
    expect(parsed.data?.price).toBeUndefined();
  });

  it('does the same for FIXED without price and after a switch from a priced category', () => {
    expect(adCreateSchema.safeParse(checkedFormValues({ ...ok, price_type: 'NEGOTIABLE' }, jobs)).success).toBe(true);
    const priced = getCategoryRules(catalog, '195/203');
    expect(checkedFormValues({ ...ok, price_type: 'FIXED', price: 40 }, priced)).toMatchObject({ price_type: 'FIXED', price: 40 });
  });

  it('announces what is removed on save', () => {
    expect(hiddenPriceNotice(jobs, 'FIXED', 40)).toBe(
      'In dieser Kategorie gibt es bei Kleinanzeigen keinen Preis. Beim Speichern werden Preistyp (Festpreis) und Preis (40 €) entfernt.',
    );
    expect(hiddenPriceNotice(jobs, 'GIVE_AWAY', undefined)).toBe(
      'In dieser Kategorie gibt es bei Kleinanzeigen keinen Preis. Beim Speichern wird der Preistyp (Zu verschenken) entfernt.',
    );
    // a priced type without a price loses nothing the user entered: silent
    expect(hiddenPriceNotice(jobs, 'NEGOTIABLE', NaN)).toBeNull();
    expect(hiddenPriceNotice(jobs, 'FIXED', undefined)).toBeNull();
    expect(hiddenPriceNotice(jobs, 'NOT_APPLICABLE', undefined)).toBeNull();
    expect(hiddenPriceNotice(getCategoryRules(catalog, '195/203'), 'FIXED', 40)).toBeNull();
    expect(hiddenPriceNotice(null, 'FIXED', 40)).toBeNull();
  });

  it('rejects a price reduction without a price in the schema', () => {
    const base = { ...ok, price_type: 'GIVE_AWAY', auto_price_reduction: apr };
    const r = adCreateSchema.safeParse(base);
    expect(r.error?.issues[0].message).toBe('Preisreduktion braucht einen Preis: bei „Zu verschenken“ oder ohne Preis nicht möglich');
    expect(adCreateSchema.safeParse({ ...ok, price_type: 'FIXED', price: 5, auto_price_reduction: apr }).success).toBe(true);
  });

  it('switches an enabled price reduction off for price-less ads on save', () => {
    const checked = checkedFormValues({ ...ok, price_type: 'FIXED', price: 40, auto_price_reduction: apr }, jobs);
    expect(checked.auto_price_reduction?.enabled).toBe(false);
    expect(adCreateSchema.safeParse(checked).success).toBe(true);
  });
});

describe('rules applied to a generated ad', () => {
  const jobs = getCategoryRules(catalog, '102/118');
  const fish = getCategoryRules(catalog, '130/138');

  it('turns a job ad into NOT_APPLICABLE without price', () => {
    expect(applyCategoryRules({ type: 'OFFER', price_type: 'FIXED', price: 40, title: 'x' }, jobs))
      .toEqual({ type: 'OFFER', price_type: 'NOT_APPLICABLE', title: 'x' });
    expect(applyCategoryRules({ price_type: 'NOT_APPLICABLE', price: 7 }, jobs)).toEqual({ price_type: 'NOT_APPLICABLE' });
  });

  it('leaves a job ad that already has no price untouched', () => {
    expect(categoryRulePatch(jobs, { type: 'OFFER', price_type: 'NOT_APPLICABLE' })).toEqual({});
  });

  it('makes an offer-only pet ad an offer and replaces a disallowed price type', () => {
    expect(applyCategoryRules({ type: 'WANTED', price_type: 'GIVE_AWAY' }, fish)).toEqual({ type: 'OFFER', price_type: 'NEGOTIABLE' });
    expect(applyCategoryRules({ type: 'OFFER', price_type: 'GIVE_AWAY', price: 5 }, fish)).toEqual({ type: 'OFFER', price_type: 'NEGOTIABLE' });
    expect(applyCategoryRules({ type: 'OFFER', price_type: 'FIXED', price: 5 }, { ...fish!, adTypeOfferOnly: false })).toEqual({ type: 'OFFER', price_type: 'FIXED', price: 5 });
    expect(applyCategoryRules({ type: 'OFFER', price_type: 'FIXED', price: 5 }, fish)).toEqual({ type: 'OFFER', price_type: 'FIXED', price: 5 });
  });

  it('takes the first allowed type when NEGOTIABLE is not offered', () => {
    const onlyFixed = { priceConfig: { enabled: true, label: null, priceTypeOptions: [{ value: 'FIXED', text: 'Festpreis' }] } } as unknown as CategoryRules;
    expect(categoryRulePatch(onlyFixed, { price_type: 'GIVE_AWAY' })).toEqual({ price_type: 'FIXED', clearPrice: true });
  });

  it('changes nothing without rules or without a price type', () => {
    expect(categoryRulePatch(null, { type: 'WANTED', price_type: 'GIVE_AWAY' })).toEqual({});
    expect(categoryRulePatch(fish, {})).toEqual({});
  });
});

describe('priced type without price', () => {
  it('is missing for a priced type, also by default; never for price-less types', () => {
    expect(isPriceMissing({ price_type: 'NEGOTIABLE' })).toBe(true);
    expect(isPriceMissing({})).toBe(true);
    expect(isPriceMissing({ price_type: 'FIXED', price: 0 })).toBe(false);
    expect(isPriceMissing({ price_type: 'FIXED', price: 40 })).toBe(false);
    expect(isPriceMissing({ price_type: 'GIVE_AWAY' })).toBe(false);
    expect(isPriceMissing({ price_type: 'NOT_APPLICABLE' })).toBe(false);
  });

  it('is what the rules leave of a free ad in a category without free offers', () => {
    const rules = {
      adTypeMap: [], adTypeOfferOnly: false, shippable: true, eligibleForBuyNow: true, packageSize: null,
      priceConfig: { enabled: true, label: '', readonly: false, priceTypeOptions: [{ value: 'FIXED', text: 'Festpreis' }] },
    } as CategoryRules;
    const fitted = applyCategoryRules({ price_type: 'GIVE_AWAY', price: 0 }, rules);
    expect(fitted.price_type).toBe('FIXED');
    expect(isPriceMissing(fitted)).toBe(true);
  });
});

describe('category without „Direkt kaufen“ (eligibleForBuyNow: false)', () => {
  const tickets = getCategoryRules(catalog, '231/286');

  it('shows the switch everywhere else', () => {
    expect(isBuyNowShown(tickets)).toBe(false);
    expect(isBuyNowShown(getCategoryRules(catalog, '161/173/apple'))).toBe(true);
    expect(isBuyNowShown(null)).toBe(true);
  });

  it('saves sell_directly false in form and generator, and announces it for a stored true', () => {
    expect(checkedFormValues({ sell_directly: true, shipping_type: 'SHIPPING' }, tickets).sell_directly).toBe(false);
    expect(checkedFormValues({ sell_directly: true, shipping_type: 'SHIPPING' }, getCategoryRules(catalog, '161/173/apple')).sell_directly).toBe(true);
    expect(categoryRulePatch(tickets, { sell_directly: true })).toEqual({ sell_directly: false });
    expect(categoryRulePatch(tickets, { sell_directly: false })).toEqual({});
    expect(applyCategoryRules({ sell_directly: true, shipping_type: 'SHIPPING' }, tickets)).toEqual({ sell_directly: false, shipping_type: 'SHIPPING' });
    expect(hiddenBuyNowNotice(tickets, true)).toContain('kein „Direkt kaufen“');
    expect(hiddenBuyNowNotice(tickets, false)).toBeNull();
    expect(hiddenBuyNowNotice(null, true)).toBeNull();
  });
});

describe('offer-only category', () => {
  const pets = getCategoryRules(catalog, '130/138');

  it('turns a stored wanted ad into an offer on save and says so', () => {
    expect(checkedFormValues({ type: 'WANTED' }, pets).type).toBe('OFFER');
    expect(checkedFormValues({ type: 'WANTED' }, getCategoryRules(catalog, '161/173/apple')).type).toBe('WANTED');
    expect(hiddenWantedNotice(pets, 'WANTED')).toContain('nur Angebote');
    expect(hiddenWantedNotice(pets, 'OFFER')).toBeNull();
    expect(hiddenWantedNotice(null, 'WANTED')).toBeNull();
  });
});

describe('price type names of the catalog', () => {
  const priced = getCategoryRules(catalog, '195/203');

  it('lists the types with the catalog text („VB“)', () => {
    const all = [{ value: 'FIXED', label: 'Festpreis' }, { value: 'NEGOTIABLE', label: 'Verhandlungsbasis' }, { value: 'GIVE_AWAY', label: 'Zu verschenken' }];
    expect(priceTypeOptions(priced, all).map((o) => o.label)).toEqual(['Festpreis', 'VB', 'Zu verschenken']);
    expect(priceTypeOptions(null, all).map((o) => o.label)).toEqual(['Festpreis', 'Verhandlungsbasis', 'Zu verschenken']);
    expect(priceTypeName(priced, 'NEGOTIABLE')).toBe('VB');
    expect(priceTypeName(null, 'NEGOTIABLE')).toBe('Verhandlungsbasis');
  });
});
