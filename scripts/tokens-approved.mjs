#!/usr/bin/env node
// Design token freeze. `src/styles/tokens.approved.json` lists every custom property of src/styles/tokens.css (name and
// value per theme / breakpoint block); src/__tests__/token-freeze.test.ts fails on any difference.
//
//   node scripts/tokens-approved.mjs --write   regenerate the list from tokens.css (only after the user approved the change)
//   node scripts/tokens-approved.mjs           print the current tokens as JSON
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
export const TOKENS_FILE = 'src/styles/tokens.css';
export const APPROVED_FILE = 'src/styles/tokens.approved.json';

/** Every `--name: value` of the stylesheet, keyed by its block chain (`:root`, `[data-theme="light"]`, `@media (max-width: 560px) > :root`). */
export function parseTokens(css) {
  const source = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const out = {};
  const stack = [];
  let buf = '';
  const flush = () => {
    const text = buf.trim().replace(/\s+/g, ' ');
    buf = '';
    const m = text.match(/^(--[\w-]+)\s*:\s*(.+)$/);
    if (m) (out[stack.join(' > ')] ??= {})[m[1]] = m[2].trim();
  };
  for (const ch of source) {
    if (ch === '{') {
      stack.push(buf.trim().replace(/\s+/g, ' '));
      buf = '';
    } else if (ch === '}') {
      flush();
      stack.pop();
    } else if (ch === ';') flush();
    else buf += ch;
  }
  return out;
}

export function currentTokens() {
  return parseTokens(readFileSync(new URL(`../${TOKENS_FILE}`, import.meta.url), 'utf8'));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const json = `${JSON.stringify(currentTokens(), null, 2)}\n`;
  if (process.argv.includes('--write')) {
    writeFileSync(`${ROOT}${APPROVED_FILE}`, json);
    console.log(`wrote ${APPROVED_FILE}`);
  } else process.stdout.write(json);
}
