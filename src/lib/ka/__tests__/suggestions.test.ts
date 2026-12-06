// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import type { Catalog, CatalogEntry } from '@/types/catalog';
import sampleCatalog from '@/types/__tests__/fixtures/catalog-sample.json';
import recorded from './fixtures/category-suggestions-iphone.json';
import recordedBmw from './fixtures/category-suggestions-bmw.json';

// No usable browser session: the action asks Node with the saved cookies (the fetch these tests stub).
vi.mock('@/lib/messaging/gateway', () => ({ kaSessionFetch: async () => null }));

import {
  fetchKaSuggestions,
  loadKaSuggestionChips,
  mapKaSuggestions,
  parseKaSuggestions,
} from '../suggestions';
import { writeSessionFile } from '../management-api';

const categories = (sampleCatalog as unknown as Catalog).categories;
const COOKIES = 'access_token=SECRET-COOKIE-VALUE; other=1';

let workspace: string;
beforeEach(() => {
  workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'ka-suggestions-'));
});
afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(workspace, { recursive: true, force: true });
});

const answer = (body: unknown, status = 200) =>
  vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(JSON.stringify(body), { status }));

describe('parseKaSuggestions', () => {
  it('decodes the recorded answer into three suggestions', () => {
    expect(parseKaSuggestions(recorded)).toEqual([
      { categoryId: 173, breadcrumbName: 'Elektronik → Smartphones → Apple', attributesAsString: 'handy_telekom.art:apple' },
      { categoryId: 278, breadcrumbName: 'Elektronik → Laptops & Notebooks', attributesAsString: null },
      { categoryId: 409, breadcrumbName: 'Elektronik → Smartphone Zubehör → Anderes Zubehör', attributesAsString: 'smartphone_zubehoer.typ:sonstige' },
    ]);
  });

  it('[null] means no suggestion', () => {
    expect(parseKaSuggestions([null])).toEqual([]);
  });

  it('rejects other shapes', () => {
    expect(parseKaSuggestions({ categories: [] })).toBeNull();
    expect(parseKaSuggestions([])).toBeNull();
    expect(parseKaSuggestions([{ categories: 1 }, 'x'])).toBeNull();
    expect(parseKaSuggestions([{ categories: 1 }, [2], { categoryId: '173', breadcrumbName: 'x' }])).toBeNull();
  });
});

describe('mapKaSuggestions', () => {
  const raw = parseKaSuggestions(recorded)!;

  it('attributesAsString leads to the leaf', () => {
    const [apple] = mapKaSuggestions(categories, raw);
    expect(apple).toEqual({ id: '161/173/apple', level: null, label: 'Elektronik → Smartphones → Apple' });
  });

  it('suggestion without attributes stays a non-leaf with its level', () => {
    // 278 is a category with children: it is not applied, the picker opens at its level.
    const withLaptops: Record<string, CatalogEntry> = {
      ...categories,
      '161/278': { ...categories['161/173'], category_name: 'Elektronik > Laptops' },
      '161/278/laptop': { ...categories['161/173'], category_name: 'Elektronik > Laptops > Laptop' },
    };
    expect(mapKaSuggestions(withLaptops, raw)[1]).toEqual({ id: null, level: '161/278', label: 'Elektronik → Laptops & Notebooks' });
    // Not in the catalog at all: shown, without a level to open.
    expect(mapKaSuggestions(categories, raw)[1]).toEqual({ id: null, level: null, label: 'Elektronik → Laptops & Notebooks' });
  });

  it('works with the old flat file (no parent entries)', () => {
    const flat = { '102/110/barkeeper': categories['161/173/apple'] };
    expect(mapKaSuggestions(flat, [{ categoryId: 110, breadcrumbName: 'Barkeeper', attributesAsString: 'x.y:barkeeper' }]))
      .toEqual([{ id: '102/110/barkeeper', level: null, label: 'Barkeeper' }]);
  });

  it('shows at most three suggestions', () => {
    const many = Array.from({ length: 5 }, (_, i) => ({ categoryId: i, breadcrumbName: `c${i}`, attributesAsString: null }));
    expect(mapKaSuggestions(categories, many)).toHaveLength(3);
  });
});

describe('mapKaSuggestions with the real catalog', () => {
  it('a comma-joined attribute string leads to the depth-4 leaf (BMW 320)', () => {
    const real = (JSON.parse(fs.readFileSync('public/data/category_attributes.json', 'utf8')) as Catalog).categories;
    const raw = parseKaSuggestions(recordedBmw)!;
    expect(raw[0]).toMatchObject({ categoryId: 216, attributesAsString: 'autos.marke:bmw,autos.model:320' });
    expect(mapKaSuggestions(real, raw)[0]).toEqual({ id: '210/216/bmw/320', level: null, label: 'Auto, Rad & Boot → Autos → BMW → 320' });
  });
});

describe('fetchKaSuggestions', () => {
  it('decodes the recorded answer into three suggestions', async () => {
    writeSessionFile(workspace, COOKIES, 1);
    const spy = answer(recorded);
    const result = await fetchKaSuggestions(workspace, 'iPhone 13 Pro 256 GB Graphit');
    expect(result.status).toBe('ok');
    if (result.status === 'ok') expect(result.suggestions).toHaveLength(3);
    const [url, init] = spy.mock.calls[0];
    expect(String(url)).toBe('https://www.kleinanzeigen.de/_actions/postListingWeb.suggestions.getCategorySuggestions/');
    expect(init?.method).toBe('POST');
    expect(init?.body).toBe(JSON.stringify({ title: 'iPhone 13 Pro 256 GB Graphit' }));
    expect((init?.headers as Record<string, string>).Cookie).toBe(COOKIES);
  });

  it('[null] means no suggestion', async () => {
    writeSessionFile(workspace, COOKIES, 1);
    answer([null]);
    expect(await fetchKaSuggestions(workspace, 'x')).toEqual({ status: 'ok', suggestions: [] });
  });

  it('changed shape is format-changed, not an error', async () => {
    writeSessionFile(workspace, COOKIES, 1);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    answer({ suggestions: [] });
    expect(await fetchKaSuggestions(workspace, 'x')).toEqual({ status: 'format-changed' });
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('no session file is no-session', async () => {
    const spy = vi.spyOn(globalThis, 'fetch');
    expect(await fetchKaSuggestions(workspace, 'x')).toEqual({ status: 'no-session' });
    expect(spy).not.toHaveBeenCalled();
  });

  it('maps refusals and network errors to a status (a refusal starts a cooldown, so it comes last)', async () => {
    writeSessionFile(workspace, COOKIES, 1);
    answer({}, 401);
    expect(await fetchKaSuggestions(workspace, 'x')).toEqual({ status: 'expired' });
    vi.restoreAllMocks();
    answer({}, 500);
    expect(await fetchKaSuggestions(workspace, 'x')).toEqual({ status: 'unreachable' });
    vi.restoreAllMocks();
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('offline'));
    expect(await fetchKaSuggestions(workspace, 'x')).toEqual({ status: 'unreachable' });
    vi.restoreAllMocks();
    answer({}, 403);
    expect(await fetchKaSuggestions(workspace, 'x')).toEqual({ status: 'blocked' });
  });

  it('cookies never appear in logs', async () => {
    writeSessionFile(workspace, COOKIES, 1);
    const logs = (['log', 'info', 'warn', 'error', 'debug'] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => {}));
    answer({ suggestions: [] });
    await fetchKaSuggestions(workspace, 'x');
    vi.restoreAllMocks();
    const again = (['log', 'info', 'warn', 'error', 'debug'] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => {}));
    answer({}, 403);
    await fetchKaSuggestions(workspace, 'x');
    for (const spy of [...logs, ...again]) {
      expect(JSON.stringify(spy.mock.calls)).not.toContain('SECRET-COOKIE-VALUE');
    }
  });
});

describe('loadKaSuggestionChips', () => {
  it('maps the answer onto the catalog', async () => {
    writeSessionFile(workspace, COOKIES, 1);
    answer(recorded);
    const chips = await loadKaSuggestionChips(workspace, 'iPhone', categories);
    expect(chips.status).toBe('ok');
    expect(chips.suggestions.map((s) => s.id)).toEqual(['161/173/apple', null, null]);
  });

  it('keeps the status and no chips when Kleinanzeigen cannot be asked', async () => {
    expect(await loadKaSuggestionChips(workspace, 'x', categories)).toEqual({ status: 'no-session', suggestions: [] });
    expect(await loadKaSuggestionChips(undefined, 'x', categories)).toEqual({ status: 'not-asked', suggestions: [] });
  });
});
