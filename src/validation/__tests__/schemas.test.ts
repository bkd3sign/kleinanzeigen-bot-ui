import { describe, it, expect } from 'vitest';
import {
  loginSchema,
  registerSchema,
  adCreateSchema,
  setupSchema,
  publishOptionsSchema,
  templateCreateSchema,
  configUpdateSchema,
  adUpdateSchema,
} from '../schemas';

describe('adUpdateSchema (partial update)', () => {
  it('keeps only the sent fields — no defaults filled in (zod 4 applies defaults inside .partial())', () => {
    expect(adUpdateSchema.parse({ active: false })).toEqual({ active: false });
    expect(adUpdateSchema.parse({ title: 'Neuer Titel für die Anzeige' })).toEqual({ title: 'Neuer Titel für die Anzeige' });
  });

  it('still validates the fields that are sent', () => {
    expect(adUpdateSchema.safeParse({ title: 'kurz' }).success).toBe(false);
    expect(adUpdateSchema.safeParse({ price: -1 }).success).toBe(false);
  });

  it('rejects an unknown shipping option only when the options are sent', () => {
    expect(adUpdateSchema.safeParse({ shipping_options: ['Standard Shipping'] }).success).toBe(false);
    expect(adUpdateSchema.safeParse({ shipping_options: ['DHL_2'] }).success).toBe(true);
    expect(adUpdateSchema.safeParse({ active: false }).success).toBe(true);
  });

  it('lets a pickup or wanted ad drop its options without checking them', () => {
    expect(adUpdateSchema.safeParse({ shipping_type: 'PICKUP', shipping_options: ['Standard Shipping'] }).success).toBe(true);
    expect(adUpdateSchema.safeParse({ type: 'WANTED', shipping_options: ['Standard Shipping'] }).success).toBe(true);
  });
});

describe('loginSchema', () => {
  it('accepts valid login', () => {
    const result = loginSchema.safeParse({ email: 'test@example.de', password: 'pass123' });
    expect(result.success).toBe(true);
  });

  it('rejects invalid email', () => {
    const result = loginSchema.safeParse({ email: 'notanemail', password: 'pass123' });
    expect(result.success).toBe(false);
  });

  it('rejects empty password', () => {
    const result = loginSchema.safeParse({ email: 'test@example.de', password: '' });
    expect(result.success).toBe(false);
  });
});

describe('registerSchema', () => {
  it('accepts valid registration', () => {
    const result = registerSchema.safeParse({
      email: 'new@example.de',
      password: 'securepass123',
      invite_token: 'abc123',
    });
    expect(result.success).toBe(true);
  });

  it('rejects short password', () => {
    const result = registerSchema.safeParse({
      email: 'new@example.de',
      password: 'short',
      invite_token: 'abc123',
    });
    expect(result.success).toBe(false);
  });

  it('rejects missing invite token', () => {
    const result = registerSchema.safeParse({
      email: 'new@example.de',
      password: 'securepass123',
      invite_token: '',
    });
    expect(result.success).toBe(false);
  });
});

describe('adCreateSchema', () => {
  it('accepts valid ad', () => {
    const result = adCreateSchema.safeParse({
      type: 'OFFER',
      title: 'Deuter Trail 24L Wanderrucksack',
      description: 'Ein toller Rucksack für Wanderungen.',
      shipping_type: 'SHIPPING',
      shipping_options: ['DHL_2'],
      price: 45,
      contact_name: 'Test',
      contact_zipcode: '10115',
      contact_location: 'Berlin',
      category: '210/241',
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.price_type).toBe('NEGOTIABLE');
      expect(result.data.active).toBe(true);
      expect(result.data.type).toBe('OFFER');
    }
  });

  it.each(['../x.jpg', 'a/../../b.jpg', '/etc/x.jpg', '..\\x.jpg', 'C:/x.jpg', 'a\0.jpg'])('rejects image entry %j', (img) => {
    const result = adCreateSchema.safeParse({
      type: 'OFFER', title: 'Deuter Trail 24L Wanderrucksack', description: 'Ein toller Rucksack für Wanderungen.',
      shipping_type: 'PICKUP', price: 1, category: '210/241', images: [img],
    });
    expect(result.success).toBe(false);
  });

  it('accepts relative image entries and globs', () => {
    const result = adCreateSchema.safeParse({
      type: 'OFFER', title: 'Deuter Trail 24L Wanderrucksack', description: 'Ein toller Rucksack für Wanderungen.',
      shipping_type: 'PICKUP', price: 1, category: '210/241', images: ['foo.jpg', 'images/*.jpg', './x.png', 'a..b.jpg'],
    });
    expect(result.success).toBe(true);
  });

  it('rejects title shorter than 10 chars', () => {
    const result = adCreateSchema.safeParse({
      title: 'Short',
      description: 'Description',
    });
    expect(result.success).toBe(false);
  });

  it('rejects empty description', () => {
    const result = adCreateSchema.safeParse({
      title: 'Valid Title Here 123',
      description: '',
    });
    expect(result.success).toBe(false);
  });

  it('validates special_attributes max entries', () => {
    const tooMany: Record<string, string> = {};
    for (let i = 0; i < 51; i++) {
      tooMany[`key${i}`] = `value${i}`;
    }
    const result = adCreateSchema.safeParse({
      title: 'Valid Title Here 123',
      description: 'Description',
      special_attributes: tooMany,
    });
    expect(result.success).toBe(false);
  });

  it('validates special_attributes max key length', () => {
    const result = adCreateSchema.safeParse({
      title: 'Valid Title Here 123',
      description: 'Description',
      special_attributes: { ['x'.repeat(201)]: 'value' },
    });
    expect(result.success).toBe(false);
  });

  // An empty attribute value would reach the bot's form handler and fail; a missing key is skipped.
  it('drops empty special_attributes values (e.g. Zustand left unset)', () => {
    const result = adCreateSchema.safeParse({
      type: 'OFFER',
      title: 'Valid Title Here 123',
      description: 'Valid description text here',
      shipping_type: 'PICKUP',
      price: 10,
      contact_name: 'Test',
      contact_zipcode: '12345',
      contact_location: 'Berlin',
      category: '161',
      special_attributes: { art_s: 'sonstige', condition_s: '', versand_s: false },
    });
    expect(result.success).toBe(true);
    expect(result.success && result.data.special_attributes).toEqual({ art_s: 'sonstige', versand_s: 'false' });
  });

  it('accepts valid price types', () => {
    for (const pt of ['FIXED', 'NEGOTIABLE', 'GIVE_AWAY']) {
      const result = adCreateSchema.safeParse({
        type: 'OFFER',
        title: 'Valid Title Here 123',
        description: 'Valid description text here',
        shipping_type: 'SHIPPING',
        shipping_options: ['DHL_2'],
        price: 10,
        contact_name: 'Test',
        contact_zipcode: '12345',
        contact_location: 'Berlin',
        category: '161',
        price_type: pt,
      });
      expect(result.success).toBe(true);
    }
  });

  it('rejects invalid price type', () => {
    const result = adCreateSchema.safeParse({
      title: 'Valid Title Here 123',
      description: 'Description',
      price_type: 'INVALID',
    });
    expect(result.success).toBe(false);
  });

  it('rejects SHIPPING without predefined shipping_options', () => {
    const result = adCreateSchema.safeParse({
      type: 'OFFER',
      title: 'Valid Title Here 123',
      description: 'Valid description text here',
      shipping_type: 'SHIPPING',
      shipping_costs: 4.5,
      price: 10,
      contact_name: 'Test',
      contact_zipcode: '12345',
      contact_location: 'Berlin',
      category: '161',
    });
    expect(result.success).toBe(false);
  });

  it('accepts SHIPPING with predefined shipping_options', () => {
    const result = adCreateSchema.safeParse({
      type: 'OFFER',
      title: 'Valid Title Here 123',
      description: 'Valid description text here',
      shipping_type: 'SHIPPING',
      shipping_options: ['DHL_2'],
      price: 10,
      contact_name: 'Test',
      contact_zipcode: '12345',
      contact_location: 'Berlin',
      category: '161',
    });
    expect(result.success).toBe(true);
  });

  it('rejects an unknown shipping option with the reason the list shows', () => {
    const result = adCreateSchema.safeParse({
      type: 'OFFER', title: 'Valid Title Here 123', description: 'Valid description text here',
      shipping_type: 'SHIPPING', shipping_options: ['DHL_2', 'Standard Shipping'], price: 10,
      contact_name: 'Test', contact_zipcode: '12345', contact_location: 'Berlin', category: '161',
    });
    expect(result.success).toBe(false);
    const issue = result.error!.issues.find((i) => i.path[0] === 'shipping_options');
    expect(issue?.message).toBe('Unbekannte Versandoption „Standard Shipping“ – der Bot kennt sie nicht');
  });

  it('ignores leftover options of a wanted ad', () => {
    const result = adCreateSchema.safeParse({
      type: 'WANTED', title: 'Valid Title Here 123', description: 'Valid description text here',
      shipping_type: 'SHIPPING', shipping_options: ['Standard Shipping'], price: 10,
      contact_name: 'Test', contact_zipcode: '12345', contact_location: 'Berlin', category: '161',
    });
    expect(result.success).toBe(true);
  });
});

describe('adCreateSchema empty optional numbers', () => {
  const base = {
    type: 'OFFER', title: 'Deuter Trail 24L Wanderrucksack', description: 'Ein toller Rucksack für Wanderungen.',
    shipping_type: 'PICKUP', price: 10, price_type: 'FIXED', category: '210/241',
  };
  const issues = (extra: Record<string, unknown>) => {
    const result = adCreateSchema.safeParse({ ...base, ...extra });
    return result.success ? [] : result.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message }));
  };

  it('accepts a cleared republication interval', () => {
    expect(issues({ republication_interval: null })).toEqual([]);
  });

  it('requires the amount while the price reduction is on', () => {
    expect(issues({ auto_price_reduction: { enabled: true, strategy: 'FIXED', amount: null, min_price: 5 } }))
      .toEqual([{ path: 'auto_price_reduction.amount', message: 'Betrag ist erforderlich, wenn die Preisreduktion aktiv ist' }]);
  });

  it('requires the minimum price while the price reduction is on', () => {
    expect(issues({ auto_price_reduction: { enabled: true, strategy: 'FIXED', amount: 1, min_price: null } }))
      .toEqual([{ path: 'auto_price_reduction.min_price', message: 'Mindestpreis ist erforderlich, wenn die Preisreduktion aktiv ist' }]);
  });

  it('accepts empty reduction fields while the price reduction is off', () => {
    expect(issues({ auto_price_reduction: { enabled: false, amount: null, min_price: null, delay_reposts: 0, delay_days: 0 } })).toEqual([]);
  });

  it('names invalid delays in German', () => {
    const apr = { enabled: true, strategy: 'FIXED', amount: 1, min_price: 5 };
    expect(issues({ auto_price_reduction: { ...apr, delay_reposts: -1 } }))
      .toEqual([{ path: 'auto_price_reduction.delay_reposts', message: 'Darf nicht negativ sein' }]);
    expect(issues({ auto_price_reduction: { ...apr, delay_days: 1.5 } }))
      .toEqual([{ path: 'auto_price_reduction.delay_days', message: 'Muss eine ganze Zahl sein' }]);
  });
});

describe('setupSchema', () => {
  it('accepts valid setup data', () => {
    const result = setupSchema.safeParse({
      username: 'user@test.de',
      password: 'kleinanzeigen-pass',
      email: 'admin@test.de',
      web_password: 'securepass123',
    });
    expect(result.success).toBe(true);
  });

  it('rejects short web_password', () => {
    const result = setupSchema.safeParse({
      username: 'user@test.de',
      password: 'pass',
      email: 'admin@test.de',
      web_password: 'short',
    });
    expect(result.success).toBe(false);
  });
});

describe('publishOptionsSchema', () => {
  it('uses default values', () => {
    const result = publishOptionsSchema.safeParse({});
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.ads).toBe('due');
      expect(result.data.force).toBe(false);
      expect(result.data.keep_old).toBe(false);
      expect(result.data.verbose).toBe(false);
    }
  });
});

describe('templateCreateSchema', () => {
  it('accepts valid template', () => {
    const result = templateCreateSchema.safeParse({
      name: 'Electronics Template',
      ad_data: { category: '161', price_type: 'NEGOTIABLE' },
    });
    expect(result.success).toBe(true);
  });

  it('rejects empty name', () => {
    const result = templateCreateSchema.safeParse({
      name: '',
      ad_data: {},
    });
    expect(result.success).toBe(false);
  });
});

describe('configUpdateSchema', () => {
  it('accepts partial config update', () => {
    const result = configUpdateSchema.safeParse({
      ad_defaults: { price_type: 'FIXED' },
    });
    expect(result.success).toBe(true);
  });

  it('accepts empty object', () => {
    const result = configUpdateSchema.safeParse({});
    expect(result.success).toBe(true);
  });

  it('accepts a diagnostics capture_on update', () => {
    const result = configUpdateSchema.safeParse({
      diagnostics: { capture_on: { login_detection: true, publish: false } },
    });
    expect(result.success).toBe(true);
    expect(result.success && (result.data as Record<string, unknown>).diagnostics).toEqual({
      capture_on: { login_detection: true, publish: false },
    });
  });
});
