import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import yaml from 'js-yaml';
import { NextRequest } from 'next/server';
import { POST } from '@/app/api/ads/reset-counters/[...filename]/route';
import { computeContentHash } from '@/lib/ads/content-hash';
import { getCurrentPrice } from '@/lib/ads/pricing';
import { adPriceDisplay } from '@/lib/ads/price-display';
const { currentUser } = vi.hoisted(() => ({ currentUser: { workspace: '' as string, isNull: false } }));
vi.mock('@/lib/auth/middleware', () => ({
  getCurrentUser: async () => (currentUser.isNull ? null : { id: 'u1', email: 'u1@example.com', role: 'admin', display_name: 'U1', workspace: currentUser.workspace }),
}));

let ws: string;

function adFile(): string {
  return path.join(ws, 'downloaded-ads/ad_1/ad_1.yaml');
}

/** A reduced ad with APR active, 2 past reductions from 100 € (10 € fixed, min 50 €). */
function writeAd(): void {
  const ad = {
    id: 1,
    title: 'Testanzeige',
    active: true,
    type: 'OFFER',
    category: '161/279/nintendo',
    price: 100,
    price_type: 'FIXED',
    shipping_type: 'SHIPPING',
    repost_count: 13,
    price_reduction_count: 12,
    auto_price_reduction: { enabled: true, strategy: 'FIXED', amount: 10, min_price: 50 },
  };
  fs.mkdirSync(path.dirname(adFile()), { recursive: true });
  fs.writeFileSync(adFile(), yaml.dump(ad), 'utf-8');
}

async function post(body: object): Promise<Response> {
  return POST(
    new NextRequest('http://localhost/api/ads/by-file/downloaded-ads/ad_1/ad_1.yaml/reset-counters', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ filename: 'downloaded-ads/ad_1/ad_1.yaml'.split('/') }) },
  );
}

describe('POST /api/ads/by-file/.../reset-counters', () => {
  beforeEach(() => {
    currentUser.isNull = false;
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'reset-counters-'));
    process.env.BOT_DIR = root;
    ws = root;
    currentUser.workspace = ws;
    writeAd();
  });

  afterEach(() => {
    fs.rmSync(ws, { recursive: true, force: true });
    delete process.env.BOT_DIR;
  });

  it('writes 0 into the YAML for both counters (what the bot reads at the next publish)', async () => {
    const res = await post({ priceReductions: true, reposts: true });
    expect(res.status).toBe(200);
    const onDisk = yaml.load(fs.readFileSync(adFile(), 'utf-8')) as Record<string, unknown>;
    expect(onDisk.repost_count).toBe(0);
    expect(onDisk.price_reduction_count).toBe(0);
  });

  it('keeps every other field and the content hash untouched (bot-managed: no "changed" flag)', async () => {
    const before = fs.readFileSync(adFile(), 'utf-8');
    const hashBefore = (yaml.load(before) as Record<string, unknown>).content_hash;
    const res = await post({ priceReductions: true, reposts: true });
    expect(res.status).toBe(200);
    const after = yaml.load(fs.readFileSync(adFile(), 'utf-8')) as Record<string, unknown>;
    expect(after.title).toBe('Testanzeige');
    expect(after.price).toBe(100);
    // The counters are excluded from the hash, so the stored hash stays valid after the reset.
    expect(after.content_hash).toBe(hashBefore ?? undefined);
    expect(computeContentHash(after)).toBe(computeContentHash(yaml.load(before) as Record<string, unknown>));
  });

  it('returns the workspace-relative file path, never an absolute server path', async () => {
    const res = await post({ reposts: true });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { file: string };
    expect(body.file).toBe('downloaded-ads/ad_1/ad_1.yaml');
    expect(path.isAbsolute(body.file)).toBe(false);
  });

  it('resets only the selected counter', async () => {
    const res = await post({ reposts: true });
    expect(res.status).toBe(200);
    const onDisk = yaml.load(fs.readFileSync(adFile(), 'utf-8')) as Record<string, unknown>;
    expect(onDisk.repost_count).toBe(0);
    expect(onDisk.price_reduction_count).toBe(12);
  });

  it('refuses when the selected counters are already 0', async () => {
    await post({ reposts: true });
    const res = await post({ reposts: true });
    expect(res.status).toBe(400);
  });

  it('refuses without a selection', async () => {
    const res = await post({});
    expect(res.status).toBe(400);
  });

  it('requires authentication (401 without a session)', async () => {
    currentUser.isNull = true;
    const res = await POST(
      new NextRequest('http://localhost/api/ads/by-file/downloaded-ads/ad_1/ad_1.yaml/reset-counters', { method: 'POST' }),
      { params: Promise.resolve({ filename: 'downloaded-ads/ad_1/ad_1.yaml'.split('/') }) },
    );
    expect(res.status).toBe(401);
  });

  it('consumer consistency after the reset: no struck-through price, no reduced price, base price shown', async () => {
    const res = await post({ priceReductions: true, reposts: true });
    expect(res.status).toBe(200);
    const onDisk = yaml.load(fs.readFileSync(adFile(), 'utf-8')) as {
      price: number;
      price_reduction_count: number;
      auto_price_reduction: { enabled: boolean; strategy: 'FIXED'; amount: number; min_price: number };
    };
    // What every GUI consumer derives from the list data after the refetch:
    expect(getCurrentPrice(onDisk)).toBeNull();                       // no reduced price
    expect(adPriceDisplay(onDisk).was).toBeNull();                    // no struck-through old price
    expect(adPriceDisplay(onDisk).price).toBe(100);                   // base price shown
  });
});
