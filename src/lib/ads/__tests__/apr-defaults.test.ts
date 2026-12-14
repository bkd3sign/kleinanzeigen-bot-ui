import { describe, it, expect } from 'vitest';
import { aprDefaultsError } from '../apr-defaults';

describe('aprDefaultsError', () => {
  it('accepts a switched-off reduction with empty fields', () => {
    expect(aprDefaultsError({ enabled: false, amount: '', minPrice: '' })).toBeNull();
  });

  it('asks for the step and the floor of an active reduction, like the ad form', () => {
    expect(aprDefaultsError({ enabled: true, amount: '', minPrice: '10' })).toBe('Betrag ist erforderlich, wenn die Preisreduktion aktiv ist');
    expect(aprDefaultsError({ enabled: true, amount: '5', minPrice: '' })).toBe('Mindestpreis ist erforderlich, wenn die Preisreduktion aktiv ist');
  });

  it('accepts an active reduction with both values, also a floor of 0', () => {
    expect(aprDefaultsError({ enabled: true, amount: '5', minPrice: '0' })).toBeNull();
  });
});
