// @vitest-environment node
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it, expect } from 'vitest';
import { CACHE_CATALOG_MESSAGE } from '../catalog-cache';

describe('sw-main.js catalog message', () => {
  it('uses the message type the page sends', () => {
    const source = readFileSync(path.join(process.cwd(), 'public', 'pwa', 'sw-main.js'), 'utf8');
    expect(source).toContain(`const CACHE_CATALOG_MESSAGE = '${CACHE_CATALOG_MESSAGE}';`);
  });
});
