import fs from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';

const API_DIR = path.resolve(__dirname, '..');

function routeFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return e.name === '__tests__' ? [] : routeFiles(p);
    return e.name === 'route.ts' ? [p] : [];
  });
}

const ENGLISH = /\b(not|required|invalid|failed|already|cannot|unable|expired|denied|forbidden|unauthorized|provided|must|found|created|updated|deleted|the|please|too many)\b/i;
const LITERAL = /\b(?:detail|error|message)\s*:\s*(['"`])((?:(?!\1)[^\\]|\\.)*)\1/g;

describe('API messages are German', () => {
  it('has no English user-facing literals in route handlers', () => {
    const offenders: string[] = [];
    for (const file of routeFiles(API_DIR)) {
      const src = fs.readFileSync(file, 'utf8');
      for (const m of src.matchAll(LITERAL)) {
        if (ENGLISH.test(m[2])) offenders.push(`${path.relative(API_DIR, file)}: ${m[2]}`);
      }
    }
    expect(offenders).toEqual([]);
  });
});
