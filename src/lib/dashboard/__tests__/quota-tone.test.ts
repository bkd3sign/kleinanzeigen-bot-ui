import { describe, it, expect } from 'vitest';
import { quotaTone } from '../quota-tone';

describe('quotaTone', () => {
  it('gives the parts their own colours while the quota is fine, wrapping after the third', () => {
    expect([0, 1, 2, 3].map((i) => quotaTone(i, 'ok'))).toEqual(['accent', 'blue', 'purple', 'accent']);
  });

  it('colours every part with the stage colour from the first warning on', () => {
    expect([0, 1].map((i) => quotaTone(i, 'hint'))).toEqual(['yellow', 'yellow']);
    expect(quotaTone(0, 'warn')).toBe('orange');
    expect(quotaTone(1, 'full')).toBe('red');
  });
});
