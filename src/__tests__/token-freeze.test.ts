// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { currentTokens, APPROVED_FILE } from '../../scripts/tokens-approved.mjs';

// The design system is a small, chosen set of tokens. Any added, changed or removed
// custom property in src/styles/tokens.css fails here until the list is regenerated, which needs the user's approval
// with a concrete reason (role, why no existing step fits, affected places, before/after shot).

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
type Tokens = Record<string, Record<string, string>>;

function differences(approved: Tokens, current: Tokens): string[] {
  const out: string[] = [];
  for (const block of new Set([...Object.keys(approved), ...Object.keys(current)])) {
    const a = approved[block] ?? {};
    const c = current[block] ?? {};
    for (const name of new Set([...Object.keys(a), ...Object.keys(c)])) {
      if (!(name in a)) out.push(`added   ${name}: ${c[name]}   [${block}]`);
      else if (!(name in c)) out.push(`removed ${name}   [${block}]`);
      else if (a[name] !== c[name]) out.push(`changed ${name}: ${a[name]} -> ${c[name]}   [${block}]`);
    }
  }
  return out;
}

describe('token freeze', () => {
  it('tokens.css equals the approved list', () => {
    const approved = JSON.parse(readFileSync(join(ROOT, APPROVED_FILE), 'utf8')) as Tokens;
    const diff = differences(approved, currentTokens() as Tokens);
    expect(
      diff,
      `Never create a value because it is possible: take the nearest existing step. A new, changed or removed token needs the user's approval with a concrete reason (role, why no existing step fits, affected places, before/after shot). After approval run \`node scripts/tokens-approved.mjs --write\`.\n${diff.join('\n')}`,
    ).toEqual([]);
  });
});
