// @vitest-environment node
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { describe, expect, it } from 'vitest';
import { REGISTRY } from '@/lib/store/registry';
import { EXTRA_READS } from '@/lib/store/views/reads';
import { VIEWS } from '@/lib/store/views/registry';
import { sourceOf, WIDGET_META } from '../widget-meta';
import type { DataRef, LiveData } from '../widget-types';

const WIDGETS_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../components/dashboard/widgets');

// Every widget folder with a meta.ts, also one the board does not list yet: a folder is a family named like its first look.
const WIDGET_FAMILIES = new Set(
  fs.readdirSync(WIDGETS_DIR, { withFileTypes: true }).filter((d) => d.isDirectory() && fs.existsSync(path.join(WIDGETS_DIR, d.name, 'meta.ts'))).map((d) => d.name),
);

const viewRef = (dataset: string, view: string): DataRef => `${dataset}/${view}`;
const isLive = (ref: DataRef): ref is `live:${LiveData}` => ref.startsWith('live:');
const key = (v: { dataset: string; view: string }) => `${v.dataset}/${v.view}`;

describe('view registry', () => {
  it('names only real widgets as consumers, and every view has one', () => {
    for (const view of VIEWS) {
      expect(view.consumers.length, key(view)).toBeGreaterThan(0);
      for (const consumer of view.consumers) expect(WIDGET_FAMILIES.has(consumer), `${key(view)}: ${consumer}`).toBe(true);
    }
  });

  it('lists a view once and only for a dataset that exists', () => {
    const keys = VIEWS.map(key);
    expect(new Set(keys).size).toBe(keys.length);
    for (const view of VIEWS) expect(REGISTRY.some((e) => e.name === view.dataset), view.dataset).toBe(true);
  });

  it('reads the extra datasets of a view from datasets that exist', () => {
    for (const [name, reads] of Object.entries(EXTRA_READS)) {
      expect(VIEWS.some((v) => key(v) === name), name).toBe(true);
      for (const read of reads) expect(REGISTRY.some((e) => e.name === read), `${name} reads ${read}`).toBe(true);
    }
  });
});

describe('widget data', () => {
  const registrySource = fs.readFileSync(path.join(WIDGETS_DIR, 'registry.tsx'), 'utf8');
  const families = [...new Set(WIDGET_META.map((w) => w.family))];

  /** The code a family consists of: its own files without tests and meta. */
  const sourceOfFamily = (family: string): string => {
    const dir = path.join(WIDGETS_DIR, family);
    return fs.readdirSync(dir, { recursive: true, encoding: 'utf8' })
      .filter((file) => /\.tsx?$/.test(file) && !file.includes('__tests__') && path.basename(file) !== 'meta.ts')
      .map((file) => fs.readFileSync(path.join(dir, file), 'utf8'))
      .join('\n');
  };

  /** What the board hands the family's cards: the adapter lines of the registry. */
  const adapterOfFamily = (family: string): string => {
    const ids = WIDGET_META.filter((w) => w.family === family).map((w) => w.id);
    return registrySource.split('\n').filter((line) => ids.some((id) => line.startsWith(`  '${id}':`) || line.startsWith(`  ${id}:`))).join('\n');
  };

  const USES_HOOK: Record<LiveData, RegExp> = {
    jobs: /\buseJobs\(/,
    schedules: /\buseSchedules\(/,
    responder: /\buseResponderStatus\(/,
    'buyer-activity': /\buseBuyerActivity\(/,
    'ka-profile': /\buseKaProfile\(/,
    'ad-history': /\bloadAdHistory\(/,
  };

  const useDataCalls = (source: string): Set<DataRef> => new Set(
    [...source.matchAll(/\buseData(?:<[^()]*>)?\(\s*'([^']+)',\s*'([^']+)'/g)].map((m) => viewRef(m[1], m[2])),
  );

  it('lists only known inputs: the ad list, live hooks and stored views of the registry', () => {
    for (const widget of WIDGET_META) {
      expect(widget.data.length, widget.id).toBeGreaterThan(0);
      expect(new Set(widget.data).size, widget.id).toBe(widget.data.length);
      for (const ref of widget.data) {
        expect(() => sourceOf(ref), `${widget.id}: ${ref}`).not.toThrow();
        if (ref === 'ads' || isLive(ref)) continue;
        expect(VIEWS.some((v) => key(v) === ref), `${widget.id}: ${ref}`).toBe(true);
      }
    }
  });

  it('is named by the views it reads, and reads the views it is a consumer of', () => {
    for (const widget of WIDGET_META) {
      for (const ref of widget.data) {
        const view = VIEWS.find((v) => key(v) === ref);
        if (view) expect(view.consumers, `${ref} lacks ${widget.family}`).toContain(widget.family);
      }
    }
    // A consumer the board does not list yet (no member here) states its views itself.
    for (const view of VIEWS) {
      for (const consumer of view.consumers) {
        for (const member of WIDGET_META.filter((w) => w.family === consumer)) expect(member.data, `${consumer} reads ${key(view)}`).toContain(key(view));
      }
    }
  });

  it.each(families)('%s: data matches what the code reads', (family) => {
    const meta = WIDGET_META.find((w) => w.id === family)!;
    const source = sourceOfFamily(family);
    const adapter = adapterOfFamily(family);
    const called = useDataCalls(source);
    const viaBoard = /\bdata\.(counted|plan|stats)\b/.test(adapter);
    const readsAds = /\bdata\.(ads|counted|plan)\b/.test(adapter);

    for (const ref of meta.data) {
      if (ref === 'ads') expect(readsAds, `${ref} is passed by the board`).toBe(true);
      else if (isLive(ref)) expect(USES_HOOK[ref.slice('live:'.length) as LiveData].test(source), ref).toBe(true);
      else if (ref === 'quota/current') expect(/\buseQuota\(/.test(source), ref).toBe(true);
      else if (ref === 'ad-stats/current') expect(called.has(ref) || viaBoard, ref).toBe(true);
      else expect(called.has(ref), ref).toBe(true);
    }

    // The other way round: nothing the code reads may be missing from the list.
    for (const ref of called) expect(meta.data, `${family} calls ${ref}`).toContain(ref);
    for (const [live, pattern] of Object.entries(USES_HOOK)) {
      if (pattern.test(source)) expect(meta.data, `${family} uses ${live}`).toContain(`live:${live}`);
    }
    if (viaBoard) expect(meta.data, `${family} gets stats from the board`).toContain('ad-stats/current');
    if (readsAds) expect(meta.data, `${family} gets ads from the board`).toContain('ads');
    if (/\buseQuota\(/.test(source)) expect(meta.data).toContain('quota/current');
  });
});
