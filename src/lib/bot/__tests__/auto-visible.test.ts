// @vitest-environment node
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { autoVisibleUntil, recordHeadlessRejection, clearAutoVisible, AUTO_VISIBLE_DAYS } from '../auto-visible';

const DAY = 24 * 60 * 60 * 1000;
let ws: string;
beforeEach(() => { ws = fs.mkdtempSync(path.join(os.tmpdir(), 'auto-visible-')); });
afterEach(() => { fs.rmSync(ws, { recursive: true, force: true }); });

describe('learned auto-visible preference', () => {
  const now = new Date('2026-11-22T10:00:00Z');

  it('is off for a workspace that was never turned away', () => {
    expect(autoVisibleUntil(ws, now)).toBeNull();
  });

  it(`a headless rejection makes Auto start visible for ${AUTO_VISIBLE_DAYS} days`, async () => {
    const until = await recordHeadlessRejection(ws, now);
    expect(until.getTime() - now.getTime()).toBe(AUTO_VISIBLE_DAYS * DAY);
    expect(autoVisibleUntil(ws, new Date(now.getTime() + DAY))?.toISOString()).toBe(until.toISOString());
  });

  // After the window Auto tries invisible again (less RAM/CPU); a new rejection renews it.
  it('expires, then a new rejection renews it', async () => {
    await recordHeadlessRejection(ws, now);
    const later = new Date(now.getTime() + AUTO_VISIBLE_DAYS * DAY + 1);
    expect(autoVisibleUntil(ws, later)).toBeNull();
    const renewed = await recordHeadlessRejection(ws, later);
    expect(autoVisibleUntil(ws, later)?.toISOString()).toBe(renewed.toISOString());
  });

  it('can be cleared, and ignores a malformed stored value', async () => {
    await recordHeadlessRejection(ws, now);
    await clearAutoVisible(ws);
    expect(autoVisibleUntil(ws, now)).toBeNull();
    await clearAutoVisible(ws); // nothing stored: no throw
    fs.mkdirSync(path.join(ws, '.data'), { recursive: true });
    fs.writeFileSync(path.join(ws, '.data', 'settings.json'), JSON.stringify({ version: 1, values: { 'browser.autoVisibleUntil': 42 }, revisions: {} }));
    expect(autoVisibleUntil(ws, now)).toBeNull();
  });
});
