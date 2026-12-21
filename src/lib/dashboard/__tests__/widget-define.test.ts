import { describe, it, expect } from 'vitest';
import { anotherLook, firstLook } from '../widget-define';

const base = firstLook({
  id: 'quota', title: 'Kontingent', category: 'account', description: 'd', helps: 'h', sizes: ['s', 'm'], defaultSize: 's',
  sizeNotes: { s: 's', m: 'm' }, data: ['quota/current'], formerIds: ['quota-old'],
});

describe('widget-define', () => {
  it('another look shares the family but never the first look\'s former ids', () => {
    const gauge = anotherLook(base, { look: 'gauge', lookLabel: 'Tacho', sizeNotes: { s: 's', m: 'm' } });
    expect(gauge).toMatchObject({ id: 'quota-gauge', family: 'quota', title: 'Kontingent' });
    expect(gauge.formerIds).toBeUndefined();
    expect(anotherLook(base, { look: 'bars', lookLabel: 'Balken', sizeNotes: { s: 's' }, formerIds: ['quota-meter'] }).formerIds).toEqual(['quota-meter']);
  });
});
