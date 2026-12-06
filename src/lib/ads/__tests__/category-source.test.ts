import { describe, it, expect } from 'vitest';
import { categorySourceLabel, categoryWithSource } from '../category-source';

describe('category source texts', () => {
  it('labels who chose the category', () => {
    expect(categorySourceLabel('ai')).toBe('von KI gewählt');
    expect(categorySourceLabel(null)).toBeNull();
  });

  it('appends the source to the category name', () => {
    expect(categoryWithSource('Elektronik › Smartphones › Apple', 'ai')).toBe('Elektronik › Smartphones › Apple – von KI gewählt');
    expect(categoryWithSource('Elektronik', null)).toBe('Elektronik');
    expect(categoryWithSource(null, 'ai')).toBeNull();
  });
});
