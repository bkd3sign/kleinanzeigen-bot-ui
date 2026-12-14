import { describe, it, expect } from 'vitest';
import { toFormDefaults } from '../TemplateForm';

describe('toFormDefaults: republication interval', () => {
  it('keeps a missing or cleared interval empty (ads from the template get the bot default)', () => {
    expect(toFormDefaults({ republication_interval: null }).republication_interval).toBeNull();
    expect(toFormDefaults({}).republication_interval).toBeNull();
  });

  it('keeps a stored value', () => {
    expect(toFormDefaults({ republication_interval: 14 }).republication_interval).toBe(14);
  });
});
