import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import yaml from 'js-yaml';
import { ApiError } from '@/lib/security/validation';
import { validatePublishFiles } from '../publish-files';
import { adFilesPatterns, adFilesMismatch } from '../partial-publish';

let ws: string;

function writeAd(rel: string, fields: Record<string, unknown> = {}): string {
  const file = path.join(ws, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, yaml.dump({ title: 'T', category: '161/173', ...fields }));
  return rel;
}

const rejects = (files: string[], message: RegExp) => {
  try {
    validatePublishFiles(ws, files);
  } catch (e) {
    expect(e).toBeInstanceOf(ApiError);
    expect((e as ApiError).statusCode).toBe(400);
    expect((e as ApiError).message).toMatch(message);
    return;
  }
  throw new Error('expected a 400');
};

beforeEach(() => { ws = fs.mkdtempSync(path.join(os.tmpdir(), 'partial-')); });
afterEach(() => fs.rmSync(ws, { recursive: true, force: true }));

describe('validatePublishFiles', () => {
  it('returns the workspace-relative paths of new ad files, deduplicated', () => {
    const a = writeAd('ads/ad_a/ad_a.yaml');
    const b = writeAd('ad_b.yml');
    expect(validatePublishFiles(ws, [a, b, a])).toEqual([a, b]);
  });

  it('refuses an empty list', () => rejects([], /Keine Anzeigendatei/));

  it('refuses paths outside the workspace and traversal', () => {
    rejects(['../x/ad_a.yaml'], /ungültiger Dateipfad/);
    rejects(['ads/../../ad_a.yaml'], /ungültiger Dateipfad/);
    rejects(['/etc/ad_passwd.yaml'], /ungültiger Dateipfad/);
    rejects([path.join(ws, 'ads/ad_a.yaml')], /ungültiger Dateipfad/);
    rejects(['ads\\..\\ad_a.yaml'], /ungültiger Dateipfad/);
    rejects(['ads/ad_a.yaml\0.png'], /ungültiger Dateipfad/);
  });

  // The 400 names the position of the entry, never the raw input.
  it('does not echo the raw path in the error', () => {
    const secret = '../../etc/ad_geheim-Passwort.yaml';
    try {
      validatePublishFiles(ws, ['ads/ad_ok.yaml', secret]);
    } catch (e) {
      expect((e as ApiError).message).toBe('Anzeigendatei 1: nicht gefunden');
    }
    try {
      validatePublishFiles(ws, [secret]);
    } catch (e) {
      expect((e as ApiError).message).toBe('Anzeigendatei 1: ungültiger Dateipfad');
      expect((e as ApiError).message).not.toContain('Passwort');
    }
  });

  it('refuses a file that is not named ad_*.yaml', () => {
    writeAd('ads/config.yaml');
    writeAd('ads/other.yaml');
    rejects(['ads/config.yaml'], /keine Anzeigendatei/);
    rejects(['ads/other.yaml'], /keine Anzeigendatei/);
    rejects(['ads/ad_.yaml'], /keine Anzeigendatei/);
  });

  it('refuses an ad file the ads list does not know (missing file, dot folder, templates)', () => {
    rejects(['ads/ad_missing.yaml'], /nicht gefunden/);
    writeAd('.hidden/ad_h.yaml');
    rejects(['.hidden/ad_h.yaml'], /nicht gefunden/);
    writeAd('ads/templates/ad_t.yaml');
    rejects(['ads/templates/ad_t.yaml'], /nicht gefunden/);
  });

  it('refuses inactive, published and archived ads', () => {
    writeAd('ads/ad_off.yaml', { active: false });
    writeAd('ads/ad_live.yaml', { id: 123 });
    writeAd('archive/ads/ad_arch.yaml');
    rejects(['ads/ad_off.yaml'], /inaktive/);
    rejects(['ads/ad_live.yaml'], /bereits veröffentlicht/);
    rejects(['archive/ads/ad_arch.yaml'], /archivierte/);
  });

  it('refuses the whole request when one file is bad', () => {
    const ok = writeAd('ads/ad_ok.yaml');
    rejects([ok, 'ads/ad_nope.yaml'], /nicht gefunden/);
  });

  it('accepts a path the client sends with a different Unicode normalization', () => {
    const nfd = writeAd('ads/ad_Küche.yaml'.normalize('NFD'));
    const sent = 'ads/ad_Küche.yaml'.normalize('NFC');
    expect(validatePublishFiles(ws, [sent])).toEqual([nfd]);
  });
});

describe('adFilesPatterns', () => {
  it('makes one literal ./ pattern per file', () => {
    expect(adFilesPatterns(['ads/ad_a/ad_a.yaml', 'ad_b.yml'])).toEqual(['./ads/ad_a/ad_a.yaml', './ad_b.yml']);
  });

  it('escapes every glob character so a title cannot widen the match', () => {
    expect(adFilesPatterns(['ads/ad_[x]*?{a,b}(1)!|+@.yaml'])).toEqual([
      './ads/ad_\\[x\\]\\*\\?\\{a,b\\}\\(1\\)\\!\\|\\+\\@.yaml',
    ]);
    expect(adFilesPatterns(['a\\b.yaml'])).toEqual(['./a\\\\b.yaml']);
  });
});

describe('adFilesMismatch', () => {
  it('is null when the bot found exactly the chosen files (German and English log)', () => {
    expect(adFilesMismatch(['a', 'b'], '[INFO] -> 2 Anzeigendateien gefunden\n')).toBeNull();
    expect(adFilesMismatch(['a'], '-> 1 Anzeigendatei gefunden')).toBeNull();
    expect(adFilesMismatch(['a', 'b'], ' -> found 2 ad config files')).toBeNull();
    expect(adFilesMismatch(['a'], ' -> found 1 ad config file')).toBeNull();
  });

  it('fails loudly when the count differs, also when nothing matched', () => {
    expect(adFilesMismatch(['a', 'b', 'c'], '-> 2 Anzeigendateien gefunden')).toContain('2 statt der 3');
    expect(adFilesMismatch(['a'], '-> 0 Anzeigendateien gefunden\nFERTIG: Keine neuen/veralteten Anzeigen gefunden.')).toContain('0 statt der 1');
    expect(adFilesMismatch(['a'], '-> 5 Anzeigendateien gefunden')).toMatch(/^\[Teilveröffentlichung\]/);
  });

  it('is null without chosen files or when the bot never reached the loading step', () => {
    expect(adFilesMismatch(undefined, '-> 9 Anzeigendateien gefunden')).toBeNull();
    expect(adFilesMismatch([], '-> 9 Anzeigendateien gefunden')).toBeNull();
    expect(adFilesMismatch(['a'], 'Login fehlgeschlagen')).toBeNull();
  });
});
