// @vitest-environment node
import fs from 'fs';
import os from 'os';
import path from 'path';
import { z } from 'zod';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SETTINGS } from '../registry';
import { getSetting, getSettingRevision, hasSetting, setSetting, setSettingIfAbsent, updateSetting } from '../settings';
import { StaleRevisionError, type SettingEntry } from '../types';

let root: string;
let ws: string;
let savedSettings: typeof SETTINGS;
const oldBotDir = process.env.BOT_DIR;

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'store-settings-'));
  ws = path.join(root, 'users', 'anna');
  fs.mkdirSync(ws, { recursive: true });
  process.env.BOT_DIR = root;
  savedSettings = [...SETTINGS];
  SETTINGS.push(
    { key: 'test.layout', scope: 'user', schema: z.array(z.string()), default: [], revisioned: true } as SettingEntry<unknown>,
    { key: 'test.plain', scope: 'user', schema: z.number(), default: 0 } as SettingEntry<unknown>,
    { key: 'test.channel', scope: 'global', schema: z.string(), default: 'latest' } as SettingEntry<unknown>,
  );
});
afterEach(() => {
  SETTINGS.splice(0, SETTINGS.length, ...savedSettings);
  if (oldBotDir === undefined) delete process.env.BOT_DIR;
  else process.env.BOT_DIR = oldBotDir;
  fs.rmSync(root, { recursive: true, force: true });
});

describe('settings', () => {
  it('returns the default until written, then the value', async () => {
    expect(getSetting<string[]>(ws, 'test.layout')).toEqual([]);
    expect(await setSetting(ws, 'test.layout', ['a'])).toEqual({ revision: 1 });
    expect(getSetting<string[]>(ws, 'test.layout')).toEqual(['a']);
    expect(getSettingRevision(ws, 'test.layout')).toBe(1);
  });

  it('keeps user scope in the workspace and global scope in BOT_DIR', async () => {
    await setSetting(ws, 'test.layout', ['a']);
    await setSetting(ws, 'test.channel', 'preview');
    expect(fs.existsSync(path.join(ws, '.data', 'settings.json'))).toBe(true);
    expect(fs.existsSync(path.join(root, '.data', 'settings.json'))).toBe(true);
    expect(getSetting<string>(path.join(root, 'users', 'bob'), 'test.channel')).toBe('preview');
    expect(getSetting<string[]>(path.join(root, 'users', 'bob'), 'test.layout')).toEqual([]);
  });

  it('setSetting with stale revision throws StaleRevisionError', async () => {
    await setSetting(ws, 'test.layout', ['a']);
    await setSetting(ws, 'test.layout', ['b'], 1);
    await expect(setSetting(ws, 'test.layout', ['c'], 1)).rejects.toThrow(StaleRevisionError);
    expect(getSetting<string[]>(ws, 'test.layout')).toEqual(['b']);
  });

  it('rejects a value the schema refuses and an unknown key', async () => {
    await expect(setSetting(ws, 'test.layout', 5)).rejects.toThrow();
    expect(() => getSetting(ws, 'nope')).toThrow('Unknown setting');
  });

  it('sees an external change through the mtime cache', async () => {
    await setSetting(ws, 'test.layout', ['a']);
    expect(getSetting<string[]>(ws, 'test.layout')).toEqual(['a']);
    const file = path.join(ws, '.data', 'settings.json');
    const doc = JSON.parse(fs.readFileSync(file, 'utf-8'));
    doc.values['test.layout'] = ['changed-externally'];
    fs.writeFileSync(file, JSON.stringify(doc));
    fs.utimesSync(file, new Date(), new Date(Date.now() + 5000));
    expect(getSetting<string[]>(ws, 'test.layout')).toEqual(['changed-externally']);
  });

  it('journals a stored value that fails its schema once per file change and returns the default', async () => {
    await setSetting(ws, 'test.layout', ['a']);
    const file = path.join(ws, '.data', 'settings.json');
    const doc = JSON.parse(fs.readFileSync(file, 'utf-8'));
    doc.values['test.layout'] = 42;
    fs.writeFileSync(file, JSON.stringify(doc));
    fs.utimesSync(file, new Date(), new Date(Date.now() + 5000));
    expect(getSetting<string[]>(ws, 'test.layout')).toEqual([]);
    expect(getSetting<string[]>(ws, 'test.layout')).toEqual([]);
    const lines = fs.readFileSync(path.join(ws, '.data', 'journal.jsonl'), 'utf-8').trim().split('\n');
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('"event":"invalid-setting"');
    expect(lines[0]).toContain('test.layout');
  });

  it('keeps revisions only for revisioned keys and rejects expectedRevision on others', async () => {
    expect(await setSetting(ws, 'test.plain', 1)).toEqual({ revision: 0 });
    await expect(setSetting(ws, 'test.plain', 2, 0)).rejects.toThrow('not revisioned');
    const doc = JSON.parse(fs.readFileSync(path.join(ws, '.data', 'settings.json'), 'utf-8'));
    expect(doc.revisions).toEqual({});
    await setSetting(ws, 'test.layout', ['a']);
    expect(getSettingRevision(ws, 'test.layout')).toBe(1);
  });

  it('updateSetting reads the current value inside the lock: 50 parallel updates of one key keep all of them', async () => {
    await Promise.all(Array.from({ length: 50 }, (_, i) => updateSetting<string[]>(ws, 'test.layout', (current) => [...current, String(i)])));
    expect(getSetting<string[]>(ws, 'test.layout')).toHaveLength(50);
    expect(getSettingRevision(ws, 'test.layout')).toBe(50);
  });

  it('updateSetting stores nothing when the function answers undefined, and a default is never shared between callers', async () => {
    await updateSetting<string[]>(ws, 'test.layout', () => undefined);
    expect(fs.existsSync(path.join(ws, '.data', 'settings.json'))).toBe(false);
    getSetting<string[]>(ws, 'test.layout').push('mutated');
    expect(getSetting<string[]>(ws, 'test.layout')).toEqual([]);
  });

  it('setSettingIfAbsent writes once, hasSetting tells whether a key was ever written', async () => {
    expect(hasSetting(ws, 'test.plain')).toBe(false);
    expect(await setSettingIfAbsent(ws, 'test.plain', 7)).toBe(true);
    expect(await setSettingIfAbsent(ws, 'test.plain', 9)).toBe(false);
    expect(getSetting<number>(ws, 'test.plain')).toBe(7);
    expect(hasSetting(ws, 'test.plain')).toBe(true);
  });
});
