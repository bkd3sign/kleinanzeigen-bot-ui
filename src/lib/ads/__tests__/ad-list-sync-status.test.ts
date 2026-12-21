import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { buildAdList } from '../ad-list';
import { seedAdStats } from '@/lib/store/__tests__/seed';

let ws: string;

const writeRaw = (name: string, body: string): string => {
  fs.mkdirSync(path.join(ws, 'ads'), { recursive: true });
  const abs = path.join(ws, 'ads', `ad_${name}.yaml`);
  fs.writeFileSync(abs, body);
  return abs;
};

const item = (title: string) => buildAdList(ws, { migrate: false }).ads.find((ad) => ad.item.title === title)?.item;

beforeEach(() => { ws = fs.mkdtempSync(path.join(os.tmpdir(), 'ad-list-sync-status-')); });
afterEach(() => fs.rmSync(ws, { recursive: true, force: true }));

describe('buildAdList: values the bot sync-status wrote', () => {
  it('lists online_state and expires_on as the bot writes them (quoted date) without touching the file', () => {
    const body = "title: quoted\ncategory: 161/173\nid: 7\nonline_state: paused\nexpires_on: '2027-01-30'\n";
    const abs = writeRaw('quoted', body);
    expect(item('quoted')).toMatchObject({ online_state: 'paused', expires_on: '2027-01-30' });
    expect(fs.readFileSync(abs, 'utf-8')).toBe(body);
  });

  it('reads an unquoted date (parsed as a Date) as the same ISO day', () => {
    writeRaw('plain', 'title: plain\ncategory: 161/173\nid: 8\nonline_state: active\nexpires_on: 2027-01-30\n');
    expect(item('plain')).toMatchObject({ online_state: 'active', expires_on: '2027-01-30' });
  });

  it('adds neither field to ads the bot never synced', () => {
    writeRaw('none', 'title: none\ncategory: 161/173\nid: 9\n');
    const listed = item('none');
    expect(listed).toBeDefined();
    expect(listed).not.toHaveProperty('online_state');
    expect(listed).not.toHaveProperty('expires_on');
  });
});

describe('buildAdList: once the own KA sync ran', () => {
  it('drops online_state (a stale state must not mark a deleted ad online) but keeps expires_on as a per-ad fallback', () => {
    writeRaw('stale', "title: stale\ncategory: 161/173\nid: 7\nonline_state: active\nexpires_on: '2027-01-30'\n");
    seedAdStats(ws, { last_updated: '2026-12-05T10:00:00.000Z', ads: {} });
    const listed = item('stale');
    expect(listed).not.toHaveProperty('online_state');
    expect(listed).toMatchObject({ expires_on: '2027-01-30' });
  });
});
