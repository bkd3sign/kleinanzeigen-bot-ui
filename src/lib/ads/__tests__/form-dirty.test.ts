import { describe, it, expect } from 'vitest';
import { changedFields } from '../form-dirty';

describe('changedFields', () => {
  it('lists a field whose value differs from its default', () => {
    expect(changedFields({ title: 'Alt' }, { title: 'Neu' }, { title: true })).toEqual(['title']);
  });

  it('ignores fields RHF flags only because an unset default became an empty input', () => {
    expect(changedFields({ price: undefined, contact_name: null }, { price: NaN, contact_name: '' }, { price: true, contact_name: true })).toEqual([]);
    expect(changedFields({ price: undefined }, { price: '' }, { price: true })).toEqual([]);
  });

  it('treats a number typed as text as unchanged', () => {
    expect(changedFields({ price: 12 }, { price: '12' }, { price: true })).toEqual([]);
    expect(changedFields({ price: 12 }, { price: '13' }, { price: true })).toEqual(['price']);
  });

  it('compares nested values without blank members and arrays by order', () => {
    expect(changedFields({ special_attributes: {} }, { special_attributes: { farbe: '' } }, { special_attributes: true })).toEqual([]);
    expect(changedFields({ special_attributes: {} }, { special_attributes: { farbe: 'rot' } }, { special_attributes: true })).toEqual(['special_attributes']);
    expect(changedFields({ images: ['a.jpg', 'b.jpg'] }, { images: ['b.jpg', 'a.jpg'] }, { images: [true, true] })).toEqual(['images']);
    expect(changedFields({ images: ['a.jpg', 'b.jpg'] }, { images: ['a.jpg'] }, { images: [true] })).toEqual(['images']);
  });

  it('only looks at fields RHF marked dirty and tolerates missing defaults', () => {
    expect(changedFields({ title: 'Alt' }, { title: 'Neu' }, {})).toEqual([]);
    expect(changedFields(undefined, { title: 'Neu' }, { title: true })).toEqual(['title']);
  });
});
