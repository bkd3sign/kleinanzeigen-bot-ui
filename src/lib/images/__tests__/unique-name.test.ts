import { describe, it, expect } from 'vitest';
import { withUniqueName } from '../unique-name';
import { isMarkedNormalized, markNormalized } from '../normalized-mark';

const file = (name: string) => new File(['x'], name, { type: 'image/jpeg' });

describe('withUniqueName', () => {
  it('keeps the file when the name is free and remembers the name', () => {
    const used = new Set<string>();
    const f = file('a.jpg');
    expect(withUniqueName(f, used)).toBe(f);
    expect(used.has('a.jpg')).toBe(true);
  });

  it('renames on a collision', () => {
    const used = new Set(['a.jpg', 'a_2.jpg']);
    expect(withUniqueName(file('a.jpg'), used).name).toBe('a_3.jpg');
  });

  it('a renamed photo keeps its „already converted“ mark (no second JPEG pass)', () => {
    const original = markNormalized(file('a.jpg'));
    const renamed = withUniqueName(original, new Set(['a.jpg']));
    expect(renamed).not.toBe(original);
    expect(isMarkedNormalized(renamed)).toBe(true);
  });

  it('an unmarked photo stays unmarked after a rename', () => {
    expect(isMarkedNormalized(withUniqueName(file('a.jpg'), new Set(['a.jpg'])))).toBe(false);
  });
});
