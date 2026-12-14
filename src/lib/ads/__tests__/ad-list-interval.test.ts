import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';

let ws: string;

beforeEach(() => {
  ws = fs.mkdtempSync(path.join(os.tmpdir(), 'ad-list-interval-'));
  vi.stubEnv('BOT_DIR', ws);
  vi.stubEnv('BOT_CMD', path.join(ws, 'no-bot')); // the config falls back to built-in defaults, never the real bot
  vi.resetModules();
});
afterEach(() => {
  vi.unstubAllEnvs();
  fs.rmSync(ws, { recursive: true, force: true });
});

async function intervalOf(title: string): Promise<number | null | undefined> {
  const { buildAdList } = await import('../ad-list');
  return buildAdList(ws, { migrate: false }).ads.find((ad) => ad.item.title === title)?.item.republication_interval;
}

function writeAd(name: string, body: string) {
  fs.mkdirSync(path.join(ws, 'ads'), { recursive: true });
  fs.writeFileSync(path.join(ws, 'ads', `ad_${name}.yaml`), body);
}

describe('buildAdList: republication interval', () => {
  it('lists the config default for an ad without its own interval, like the bot uses it', async () => {
    fs.writeFileSync(path.join(ws, 'config.yaml'), 'ad_defaults:\n  republication_interval: 5\n');
    writeAd('ohne', 'title: ohne\ncategory: 161/173\n');
    expect(await intervalOf('ohne')).toBe(5);
  });

  it('keeps the own interval of an ad', async () => {
    fs.writeFileSync(path.join(ws, 'config.yaml'), 'ad_defaults:\n  republication_interval: 5\n');
    writeAd('eigen', 'title: eigen\ncategory: 161/173\nrepublication_interval: 12\n');
    expect(await intervalOf('eigen')).toBe(12);
  });
});
