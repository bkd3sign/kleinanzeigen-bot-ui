import { describe, it, expect } from 'vitest';
import { BOT_MANAGED_AD_FIELDS, stripBotManagedFields } from '../bot-managed-fields';

describe('stripBotManagedFields', () => {
  it('drops every bot-managed field, including images_hash, online_state and expires_on', () => {
    const ad = {
      title: 'Sofa',
      price: 50,
      id: '1',
      created_on: 'a',
      updated_on: 'b',
      content_hash: 'c',
      images_hash: 'x',
      repost_count: 1,
      price_reduction_count: 2,
      online_state: 'active',
      expires_on: '2026-12-25',
      file: 'ad.yaml',
    };
    expect(stripBotManagedFields(ad)).toEqual({ title: 'Sofa', price: 50 });
    expect(BOT_MANAGED_AD_FIELDS.size).toBe(10);
  });
});
