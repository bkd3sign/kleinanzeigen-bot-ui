// @vitest-environment node
import { execFileSync, spawnSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { describe, expect, it, vi } from 'vitest';
import { anonymizeText, countRemaining, createAnonymizer, run } from '../../../../scripts/anonymize-legacy.mjs';

const sample = {
  last_updated: '2026-12-01T16:26:15.293Z',
  schema_version: 1,
  ads: {
    '2234567890': {
      current: { title: 'Fahrrad Marke Rot', state: 'active', views: 7, url: 'https://www.kleinanzeigen.de/s-anzeige/x/2234567890-1-2' },
      history: { '2026-11-30': { views: 3, state: 'active' }, '2026-12-01': { views: 4, state: 'active' } },
    },
    '3234567891': {
      current: { title: 'Sofa', state: 'paused', views: 1, url: 'https://www.kleinanzeigen.de/s-anzeige/y/3234567891-1-2' },
      history: { '2026-12-01': { views: 1, state: 'paused' } },
    },
  },
  quota: { buckets: [{ bucket: 'CONSUMER_GOODS', newAds: 3, liveAds: 4 }], fetched_at: '2026-12-01T16:26:15.293Z' },
};

describe('anonymize-legacy', () => {
  it('replaces ids consistently, also as keys, and keeps dates, numbers and structure', () => {
    const { output, counters } = anonymizeText(JSON.stringify(sample));
    const doc = JSON.parse(output);
    const ids = Object.keys(doc.ads);
    expect(ids).toHaveLength(2);
    expect(ids.every(id => /^\d{10}$/.test(id) && !(id in sample.ads))).toBe(true);
    expect(Object.keys(doc.ads[ids[0]].history)).toEqual(['2026-11-30', '2026-12-01']);
    expect(doc.ads[ids[0]].current.views).toBe(7);
    expect(doc.ads[ids[0]].current.state).toBe('active');
    expect(doc.ads[ids[1]].current.state).toBe('paused');
    expect(doc.quota.buckets[0]).toEqual({ bucket: 'CONSUMER_GOODS', newAds: 3, liveAds: 4 });
    expect(counters).toMatchObject({ entries: 3, ads: 2, remaining: 0 });
    expect(counters.replaced).toBeGreaterThanOrEqual(4);
  });

  it('leaves no real title, e-mail address or URL behind', () => {
    const { output } = anonymizeText(JSON.stringify(sample));
    for (const real of ['Fahrrad', 'Sofa', 'kleinanzeigen.de', '2234567890']) {
      expect(output).not.toContain(real);
    }
  });

  it('gives the same input value the same replacement', () => {
    const a = createAnonymizer();
    const out = a.anonymize({ ads: { x: { current: { title: 'Gleich' } }, y: { current: { title: 'Gleich' } }, z: { current: { title: 'Anders' } } } });
    const [x, y, z] = Object.values(out.ads) as { current: { title: string } }[];
    expect(x.current.title).toBe(y.current.title);
    expect(x.current.title).not.toBe(z.current.title);
  });

  it('replaces a lowercase title under a known key: only known enum values stay', () => {
    const { output, counters } = anonymizeText(JSON.stringify({ ads: { '2234567890': { current: { title: 'fahrrad', state: 'active' } } } }));
    expect(output).not.toContain('fahrrad');
    expect(JSON.parse(output).ads[Object.keys(JSON.parse(output).ads)[0]].current.state).toBe('active');
    expect(counters.remaining).toBe(0);
  });

  it('keeps Kleinanzeigen dates (d.m.yyyy) but replaces other date-like text', () => {
    const { output, counters } = anonymizeText(JSON.stringify({ current: { expires_at: '5.1.2027', title: '12.12.2026 Sofa' } }));
    expect(JSON.parse(output).current.expires_at).toBe('5.1.2027');
    expect(output).not.toContain('Sofa');
    expect(counters.remaining).toBe(0);
  });

  it('replaces an unknown lowercase status word and an unknown key name', () => {
    const { output, counters } = anonymizeText(JSON.stringify({ current: { state: 'geheim', hans_mueller: 1 } }));
    expect(output).not.toContain('geheim');
    expect(output).not.toContain('hans_mueller');
    expect(counters.replaced).toBe(2);
    expect(counters.remaining).toBe(0);
  });

  it('countRemaining finds a real value that slipped through', () => {
    expect(countRemaining({ title: 'Fahrrad' }, new Set(['Fahrrad']), new Set())).toBeGreaterThan(0);
    expect(countRemaining({ title: 'Fahrrad' }, new Set(), new Set())).toBe(1);
    expect(countRemaining({ title: 'fahrrad' }, new Set(), new Set())).toBe(1);
    expect(countRemaining({ a: 'x' }, new Set(), new Set())).toBe(2);
    expect(countRemaining({ title: 'Text 1', state: 'active', last_updated: '2026-12-01T10:00:00Z' }, new Set(['Fahrrad']), new Set(['Text 1']))).toBe(0);
  });

  it('remaps an e-mail address used as an object key', () => {
    const { output, counters } = anonymizeText(JSON.stringify({ 'max@mail.example': { views: 2 }, 'Anna Beispiel': 1 }));
    expect(output).not.toContain('max@');
    expect(output).not.toContain('Anna');
    expect(Object.values(JSON.parse(output)).sort()).toEqual([1, { views: 2 }].sort());
    expect(counters).toMatchObject({ replaced: 2, remaining: 0 });
  });

  it('writes no output file when real values remain', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'anon-'));
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    try {
      const input = path.join(dir, 'legacy.json');
      const out = path.join(dir, 'out.json');
      fs.writeFileSync(input, JSON.stringify(sample));
      const leaky = () => ({ output: '{}', counters: { entries: 0, ads: 0, replaced: 0, remaining: 2 } });
      expect(run(input, out, leaky)).toBe(1);
      expect(fs.existsSync(out)).toBe(false);
      expect(log).toHaveBeenCalledWith('entries=0 ads=0 replaced=0 remaining=2');
      expect(run(input, out)).toBe(0);
      expect(fs.existsSync(out)).toBe(true);
    } finally {
      log.mockRestore();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('the CLI prints counters only and never a value', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'anon-'));
    try {
      const input = path.join(dir, 'legacy.json');
      fs.writeFileSync(input, JSON.stringify(sample));
      const script = path.resolve(__dirname, '../../../../scripts/anonymize-legacy.mjs');
      const stdout = execFileSync('node', [script, input], { encoding: 'utf-8' });
      expect(stdout.trim()).toMatch(/^entries=\d+ ads=\d+ replaced=\d+ remaining=0$/);
      expect(fs.existsSync(path.join(dir, 'legacy.anon.json'))).toBe(true);

      fs.writeFileSync(input, '{"title": "Geheimer Titel", ');
      const broken = spawnSync('node', [script, input], { encoding: 'utf-8' });
      expect(broken.status).toBe(1);
      expect(`${broken.stdout}${broken.stderr}`).not.toContain('Geheimer');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
