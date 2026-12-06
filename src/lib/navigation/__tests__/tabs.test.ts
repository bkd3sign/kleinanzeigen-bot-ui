import { describe, it, expect } from 'vitest';
import { tabForPath } from '../tabs';

describe('tabForPath', () => {
  it.each([
    ['/ads', 'ads'],
    ['/ads/edit/x', 'ads'],
    ['/dashboard', 'dashboard'],
    ['/messages', 'messages'],
    ['/settings', 'system'],
    ['/logs', null],
    ['/adsx', null],
  ])('%s → %s', (path, tab) => {
    expect(tabForPath(path)).toBe(tab);
  });
});
