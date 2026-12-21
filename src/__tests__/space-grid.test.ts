// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, extname, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { excludeIgnored } from './guard-scope';

/* The spacing scale is a 4px-multiplier grid: every --space-* token is a multiple of 4
   (micro steps and the named tap/large steps are allowlisted with a reason), and retired
   off-grid steps are gone from src/ everywhere. Run by `verify.sh fast` as part of vitest. */

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const SRC = join(ROOT, 'src');
const TOKENS = readFileSync(join(SRC, 'styles/tokens.css'), 'utf-8');
const rel = (file: string) => relative(ROOT, file).split(sep).join('/');

/** Steps that may sit off the 4px grid: each with the reason it is a kept scale step. */
const OFF_GRID_ALLOW: Record<string, string> = {
  '--space-0': 'zero step of the scale.',
  '--space-px': '1px hairline step (matches --border-width).',
  '--space-0-5': '2px micro step for optical nudges.',
  '--space-0-75': '3px micro step for optical nudges.',
  '--space-11': '44px tap-area step (3× the 4px grid would leave no room for 40 and 48 both).',
  '--space-22': '88px large layout step, a doubled 44.',
  '--space-40': '160px large layout step, a doubled 80.',
};

/** Steps retired by the grid consolidation: none of these may appear anywhere in src/. */
const RETIRED = ['--space-1-75', '--space-2-5', '--space-3-5', '--space-4-5', '--space-7', '--space-8-5', '--space-9'];

function spaceTokens(): { name: string; value: string }[] {
  const out: { name: string; value: string }[] = [];
  for (const m of TOKENS.matchAll(/(--space-[\w-]+)\s*:\s*([^;]+);/g)) {
    out.push({ name: m[1], value: m[2].trim() });
  }
  return out;
}

function pxOf(value: string): number | null {
  const m = value.match(/^([\d.]+)px$/);
  return m ? Number(m[1]) : null;
}

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      if (entry === 'node_modules' || entry === '__tests__' || entry.startsWith('.') || entry === 'dev') continue;
      walk(full, out);
    } else if (['.scss', '.css', '.ts', '.tsx'].includes(extname(full)) && existsSync(full)) {
      out.push(full);
    }
  }
  return out;
}

/** Guardable files, gitignored paths excluded in one batched git call. */
const SRC_FILES = excludeIgnored(walk(SRC), rel);

describe('space grid', () => {
  it('defines only 4px-multiples or allowlisted steps', () => {
    const violations: string[] = [];
    for (const { name, value } of spaceTokens()) {
      if (name in OFF_GRID_ALLOW) continue;
      const px = pxOf(value);
      if (px === null) continue; // var() references resolve to another step; the target is checked itself
      if (px % 4 !== 0) violations.push(`${name}: ${value}`);
    }
    expect(violations).toEqual([]);
  });

  it('references no retired step anywhere in src', () => {
    const hits: string[] = [];
    for (const file of SRC_FILES) {
      const source = readFileSync(file, 'utf-8');
      for (const token of RETIRED) {
        if (source.includes(token)) hits.push(`${rel(file)}: ${token}`);
      }
    }
    expect(hits).toEqual([]);
  });
});
