import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { readPublishLimit, autoRestartOn, autoRestartDelay } from '../settings';
import { configUpdateSchema } from '@/validation/schemas';

let dir: string;
const prevBotDir = process.env.BOT_DIR;

const writeRoot = (yamlText: string) => fs.writeFileSync(path.join(dir, 'config.yaml'), yamlText);

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'publish-limit-'));
  process.env.BOT_DIR = dir;
});

afterEach(() => {
  if (prevBotDir === undefined) delete process.env.BOT_DIR;
  else process.env.BOT_DIR = prevBotDir;
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('readPublishLimit', () => {
  it('returns the defaults when the key or the file is missing: the protection is off', () => {
    const defaults = { enabled: false, perWindow: null, windowHours: 3, scope: 'account', resumeAtPercent: 100, captchaResumeHours: 6 };
    expect(readPublishLimit()).toEqual(defaults);
    writeRoot('browser:\n  mode: auto\n');
    expect(readPublishLimit()).toEqual(defaults);
  });

  it('is off for a block written before the switch existed, and keeps its limit', () => {
    writeRoot('publish_limit:\n  per_window: 10\n  window_hours: 6\n  scope: account\n  resume_at_percent: 50\n');
    expect(readPublishLimit()).toEqual({ enabled: false, perWindow: 10, windowHours: 6, scope: 'account', resumeAtPercent: 50, captchaResumeHours: 6 });
  });

  it('maps a stored block to camelCase settings', () => {
    writeRoot('publish_limit:\n  enabled: true\n  per_window: 10\n  window_hours: 6\n  scope: account\n  resume_at_percent: 50\n  captcha_resume_hours: 24\n');
    expect(readPublishLimit()).toEqual({ enabled: true, perWindow: 10, windowHours: 6, scope: 'account', resumeAtPercent: 50, captchaResumeHours: 24 });
  });

  it('keeps null as "no limit" and falls back to defaults for a hand-edited invalid block', () => {
    writeRoot('publish_limit:\n  enabled: true\n  per_window: null\n  window_hours: 2\n  scope: shared\n  resume_at_percent: 90\n');
    expect(readPublishLimit().perWindow).toBeNull();
    writeRoot('publish_limit:\n  enabled: true\n  per_window: 30\n  window_hours: 24\n  scope: shared\n  resume_at_percent: 90\n');
    expect(readPublishLimit()).toEqual({ enabled: true, perWindow: null, windowHours: 3, scope: 'account', resumeAtPercent: 100, captchaResumeHours: 6 });
  });

  it('reads 0 (never) and falls back to the defaults for an hours value that is not offered', () => {
    writeRoot('publish_limit:\n  enabled: true\n  per_window: null\n  window_hours: 3\n  scope: shared\n  resume_at_percent: 100\n  captcha_resume_hours: 0\n');
    expect(readPublishLimit().captchaResumeHours).toBe(0);
    writeRoot('publish_limit:\n  enabled: true\n  per_window: null\n  window_hours: 3\n  scope: shared\n  resume_at_percent: 100\n  captcha_resume_hours: 5\n');
    expect(readPublishLimit()).toMatchObject({ enabled: true, perWindow: null, captchaResumeHours: 6 });
  });

  it('keeps the admin\'s switch for a hand-edited invalid block, and is off when it was not set or not a plain true', () => {
    writeRoot('publish_limit:\n  enabled: true\n  per_window: 15\n  window_hours: 3\n  scope: shared\n  resume_at_percent: 100\n');
    expect(readPublishLimit()).toEqual({ enabled: true, perWindow: null, windowHours: 3, scope: 'account', resumeAtPercent: 100, captchaResumeHours: 6 });
    writeRoot('publish_limit:\n  enabled: "yes"\n  per_window: 15\n');
    expect(readPublishLimit().enabled).toBe(false);
  });
});

describe('publish_limit schema', () => {
  const ok = { per_window: 20, window_hours: 3, scope: 'shared', resume_at_percent: 100 };

  it('accepts a valid block and null per_window', () => {
    expect(configUpdateSchema.safeParse({ publish_limit: ok }).success).toBe(true);
    expect(configUpdateSchema.safeParse({ publish_limit: { ...ok, per_window: null } }).success).toBe(true);
  });

  it('rejects per_window 30 and window_hours 24', () => {
    expect(configUpdateSchema.safeParse({ publish_limit: { ...ok, per_window: 30 } }).success).toBe(false);
    expect(configUpdateSchema.safeParse({ publish_limit: { ...ok, window_hours: 24 } }).success).toBe(false);
  });

  it('rejects an unknown scope and resume threshold', () => {
    expect(configUpdateSchema.safeParse({ publish_limit: { ...ok, scope: 'both' } }).success).toBe(false);
    expect(configUpdateSchema.safeParse({ publish_limit: { ...ok, resume_at_percent: 70 } }).success).toBe(false);
  });

  it('rejects a cooldown that is not 0, 6, 12 or 24 and fills the new keys with their defaults', () => {
    expect(configUpdateSchema.safeParse({ publish_limit: { ...ok, captcha_resume_hours: 8 } }).success).toBe(false);
    expect(configUpdateSchema.parse({ publish_limit: ok }).publish_limit).toMatchObject({ enabled: false, captcha_resume_hours: 6 });
  });
});

describe('captcha auto restart', () => {
  it('is off by default and when set to false', () => {
    expect(autoRestartOn()).toBe(false);
    writeRoot('captcha:\n  auto_restart: false\n');
    expect(autoRestartOn()).toBe(false);
  });

  it('is on for the values the bot parses as true and reports the configured delay (default 6h)', () => {
    writeRoot('captcha:\n  auto_restart: true\n');
    expect(autoRestartOn()).toBe(true);
    expect(autoRestartDelay()).toBe('6h');
    writeRoot('captcha:\n  auto_restart: true\n  restart_delay: 2h\n');
    expect(autoRestartDelay()).toBe('2h');
    for (const on of ['1', '"yes"', '" On "', '"T"', '"y"', '"true"']) {
      writeRoot(`captcha:\n  auto_restart: ${on}\n`);
      expect(autoRestartOn(), on).toBe(true);
    }
    for (const off of ['0', '"no"', '"off"', '"false"', '"maybe"', 'null']) {
      writeRoot(`captcha:\n  auto_restart: ${off}\n`);
      expect(autoRestartOn(), off).toBe(false);
    }
  });
});
