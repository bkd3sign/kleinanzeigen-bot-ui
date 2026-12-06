import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import yaml from 'js-yaml';

// The category catalog is missing (no file, or a corrupt one): the fee check has nothing to go by.
vi.mock('@/lib/ads/normalize-attributes', async (importOriginal) => ({ ...(await importOriginal<Record<string, unknown>>()), loadCatAttrsData: () => null }));

import { publishGate } from '../publish-gate';

let ws: string;
beforeEach(() => {
  ws = fs.mkdtempSync(path.join(os.tmpdir(), 'publish-gate-'));
  fs.mkdirSync(path.join(ws, 'ads'), { recursive: true });
  fs.writeFileSync(path.join(ws, 'ads', 'ad_porsche.yaml'), yaml.dump({ title: 'porsche', category: '210/216', price: 35_000 }));
});
afterEach(() => fs.rmSync(ws, { recursive: true, force: true }));

describe('publishGate without a category catalog', () => {
  it('lets the run go, and says in the job log that the fees were not checked', async () => {
    const gate = await publishGate(ws, { ads: 'new' }, { fees: false, quota: false });
    expect(gate).toEqual({ log: ['[Gebühren] nicht geprüft – Kategoriekatalog fehlt'], overrode: { fees: false, quota: false } });
  });

  it('stores no override: nothing was overridden', async () => {
    const gate = await publishGate(ws, { ads: 'new' }, { fees: true, quota: true });
    expect('overrode' in gate && gate.overrode).toEqual({ fees: false, quota: false });
  });
});
