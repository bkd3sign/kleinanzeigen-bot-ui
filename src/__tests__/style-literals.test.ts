// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, extname, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { excludeIgnored } from './guard-scope';

// Keeps styling on the design tokens (src/styles/tokens.css): a literal length, time or colour in a stylesheet or an
// inline style is a new value that no token change can reach. Run by `verify.sh fast` as part of vitest.

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const SRC = join(ROOT, 'src');
const TOKENS_FILE = 'src/styles/tokens.css';

interface Violation {
  file: string;
  line: number;
  rule: string;
  text: string;
}

/** A justified exception: declarations of `file` whose `property: value` text matches `match`. */
interface Allow {
  file: string;
  match: RegExp;
  reason: string;
}

/** The one place for exceptions. Every entry names why a token would not make sense. */
const ALLOW: Allow[] = [
  {
    file: 'src/components/ads/AdTable.module.scss',
    match: /^(width|min-width):\s*\d+px$/,
    reason: 'Column widths of the fixed-layout ads table: fitted to each header text and cell content, they add up to the table width; no spacing scale applies.',
  },
  {
    file: 'src/components/dashboard/widgets/stats-table/StatsSection.module.scss',
    match: /^(width|min-width):\s*\d+px$/,
    reason: 'Column widths of the fixed-layout statistics table: fitted to header text and figures, they add up to the table width.',
  },
];

/** Viewport breakpoints. CSS cannot read custom properties inside a media query, so the set is pinned here instead:
 *  a new breakpoint has to be added on purpose. 560/561 phone, 767/768 tablet, the rest layout switches of single pages. */
const VIEWPORT_BREAKPOINTS = new Set([560, 561, 600, 640, 679, 720, 767, 768, 900, 960, 1023]);

/** Dashboard cell and container breakpoints (`cell-narrow(N)`, `@container`): the widget cells are size containers, a
 *  widget rearranges at these widths. 52/64 are the avatar container of the profile widget. */
const CELL_BREAKPOINTS = new Set([52, 64, 300, 320, 550, 560, 600, 640, 700, 820, 900]);

/** Literal length units; `1px` hairlines, `0` and the full viewport extents are not magic numbers. */
const LENGTH = /(?<![\w.#$-])-?(?:\d+\.?\d*|\.\d+)(px|rem|em|ch|vh|vw|dvh|svh|vmin|vmax)\b/g;
const TIME = /(?<![\w.#$-])(?:\d+\.?\d*|\.\d+)(ms|s)\b/g;
const COLOR = /#[0-9a-fA-F]{3,8}\b|\b(?:rgba?|hsla?)\(/;
const FLUID = /clamp\(var\([^)]*\),\s*[\d.]+vw,\s*var\([^)]*\)\)/g;
/** Border shorthands and widths: the hairline is `var(--border-width)`, never a `1px` literal. */
const BORDER_PROPERTY = /^border(-(top|bottom|left|right|inline|block)(-(start|end))?)?(-width)?$/;
const EXEMPT_LENGTHS = new Set(['1px', '0px', '-1px', '100vw', '100vh', '100dvh', '100svh']);
const TIME_PROPERTY = /transition|animation|duration|delay|^--/;
/** Properties whose bare numbers are tokens (`--leading-*`, `--font-*`, `--opacity-*`, border-width tokens). */
const BARE_NUMBER_EXEMPT: Record<string, (v: string) => boolean> = {
  'line-height': () => false,
  'font-weight': () => false,
  'stroke-width': (v) => v === '0',
  'z-index': (v) => v === '0' || v === '-1',
  opacity: (v) => v === '0' || v === '1',
  'fill-opacity': (v) => v === '0' || v === '1',
  'stroke-opacity': (v) => v === '0' || v === '1',
  'stop-opacity': (v) => v === '0' || v === '1',
};

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      if (entry === 'node_modules' || entry === '__tests__' || entry.startsWith('.')) continue;
      walk(full, out);
    } else out.push(full);
  }
  return out;
}

const rel = (file: string) => relative(ROOT, file).split(sep).join('/');
const ALL_FILES = excludeIgnored(walk(SRC), rel);
const STYLE_FILES = ALL_FILES.filter((f) => ['.scss', '.css'].includes(extname(f)) && rel(f) !== TOKENS_FILE);
const TSX_FILES = ALL_FILES.filter((f) => extname(f) === '.tsx');

/** Source without comments, url() payloads and `#{}` interpolation; line breaks are kept so line numbers stay true. */
function clean(source: string): string {
  return source
    .replace(/url\([^)]*\)/g, 'url()')
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ''))
    .replace(/(^|\s)\/\/.*$/gm, '$1')
    .replace(/#\{[^}]*\}/g, '_I_');
}

/** Statements split at `;`, `{` and `}`; `open` marks a statement that opens a block (a selector or at-rule). */
function statements(source: string): { line: number; text: string; open: boolean }[] {
  const out: { line: number; text: string; open: boolean }[] = [];
  let buf = '';
  let line = 1;
  let start = 1;
  for (const ch of clean(source)) {
    if (ch === ';' || ch === '{' || ch === '}') {
      const text = buf.trim();
      if (text) out.push({ line: start, text: text.replace(/\s+/g, ' '), open: ch === '{' });
      buf = '';
    } else {
      if (!buf.trim() && !/\s/.test(ch)) start = line;
      buf += ch;
    }
    if (ch === '\n') line++;
  }
  return out;
}

function allowed(file: string, declaration: string): boolean {
  return ALLOW.some((a) => a.file === file && a.match.test(declaration));
}

function scanStyles(file: string): Violation[] {
  const name = rel(file);
  const found: Violation[] = [];
  const add = (line: number, rule: string, text: string) => found.push({ file: name, line, rule, text });
  for (const { line, text, open } of statements(readFileSync(file, 'utf8'))) {
    if (open || text.startsWith('@include')) {
      const isMedia = text.startsWith('@media');
      const isCell = text.startsWith('@container') || text.startsWith('@include');
      if (!isMedia && !isCell) continue;
      for (const m of text.matchAll(/(\d+(?:\.\d+)?)(px|em|rem)\b/g)) {
        const value = Number(m[1]);
        const set = isMedia ? VIEWPORT_BREAKPOINTS : CELL_BREAKPOINTS;
        if (m[2] !== 'px' || !set.has(value)) add(line, isMedia ? 'breakpoint' : 'cell-breakpoint', text);
      }
      continue;
    }
    if (!text.includes(':') || text.startsWith('@')) continue;
    const colon = text.indexOf(':');
    const property = text.slice(0, colon).trim();
    const value = text.slice(colon + 1).trim();
    if (!/^-{0,2}[\w-]+$/.test(property)) continue;
    const declaration = `${property}: ${value}`;
    if (allowed(name, declaration)) continue;

    if (COLOR.test(value)) add(line, 'color', declaration);
    for (const m of value.replace(FLUID, '').matchAll(LENGTH)) {
      if (!EXEMPT_LENGTHS.has(m[0])) add(line, 'length', declaration);
    }
    if (BORDER_PROPERTY.test(property) && /(?<![\w.-])1px\b/.test(value)) add(line, 'border-width', declaration);
    if (TIME_PROPERTY.test(property)) {
      for (const m of value.matchAll(TIME)) if (m[0] !== '0s' && m[0] !== '0ms') add(line, 'time', declaration);
    }
    const bare = BARE_NUMBER_EXEMPT[property];
    if (bare && /^-?[\d.]+$/.test(value) && !bare(value)) add(line, `bare-number:${property}`, declaration);
  }
  return found;
}

/** Custom properties that exist: declared in a stylesheet or set from script (`'--x'`, `setProperty('--x')`). */
function definedProperties(): Set<string> {
  const defined = new Set<string>();
  for (const file of ALL_FILES) {
    if (!['.scss', '.css', '.ts', '.tsx'].includes(extname(file))) continue;
    const source = readFileSync(file, 'utf8');
    for (const m of source.matchAll(/(?<![\w-])(--[\w-]+)\s*:/g)) defined.add(m[1]);
    for (const m of source.matchAll(/['"`](--[\w-]+)['"`]/g)) defined.add(m[1]);
    for (const m of source.matchAll(/\$\{['"]?(--[\w-]+)/g)) defined.add(m[1]);
  }
  return defined;
}

function scanVariables(): Violation[] {
  const defined = definedProperties();
  const tokens = new Set<string>();
  for (const m of readFileSync(join(ROOT, TOKENS_FILE), 'utf8').matchAll(/(?<![\w-])(--[\w-]+)\s*:/g)) tokens.add(m[1]);
  const found: Violation[] = [];
  // tokens.css too: a token that points at a removed token is undefined and falls back to the inherited value
  for (const file of [...STYLE_FILES, join(ROOT, TOKENS_FILE)]) {
    const lines = clean(readFileSync(file, 'utf8')).split('\n');
    lines.forEach((text, i) => {
      for (const m of text.matchAll(/var\((--[\w-]+)\s*([,)])/g)) {
        if (m[1].includes('_I_')) continue; // name built by Sass interpolation, checked where the values are written
        if (!defined.has(m[1])) found.push({ file: rel(file), line: i + 1, rule: 'undefined-variable', text: m[1] });
        else if (m[2] === ',' && tokens.has(m[1])) found.push({ file: rel(file), line: i + 1, rule: 'token-fallback', text: text.trim() });
      }
    });
  }
  return found;
}

/** Bodies of `style={{ … }}` and `CSSProperties = { … }` with balanced braces. */
function styleObjects(source: string): { line: number; body: string }[] {
  const out: { line: number; body: string }[] = [];
  const open = /style=\{\{|CSSProperties\s*=\s*\{/g;
  for (let m = open.exec(source); m; m = open.exec(source)) {
    let depth = 1;
    let i = open.lastIndex;
    while (i < source.length && depth > 0) {
      if (source[i] === '{') depth++;
      else if (source[i] === '}') depth--;
      i++;
    }
    out.push({ line: source.slice(0, m.index).split('\n').length, body: source.slice(open.lastIndex, i - 1) });
  }
  return out;
}

function scanInlineStyles(file: string): Violation[] {
  const found: Violation[] = [];
  for (const { line, body } of styleObjects(readFileSync(file, 'utf8'))) {
    const text = body.replace(/\s+/g, ' ').trim();
    const literalLength = /(?<![\w.$}])-?\d+(?:\.\d+)?(px|rem|em|vh|vw|dvh|ms|s)\b/.test(text);
    const hex = /#[0-9a-fA-F]{3,8}\b|\b(?:rgba?|hsla?)\(/.test(text);
    const bareNumber = /\b\w+:\s*-?(?!0\b|1\b)\d+(?:\.\d+)?\s*(?:,|$)/.test(text);
    if (literalLength || hex || bareNumber) found.push({ file: rel(file), line, rule: 'inline-style', text });
  }
  return found;
}

const format = (v: Violation[]) => v.map((x) => `${x.file}:${x.line} [${x.rule}] ${x.text}`).join('\n');

describe('style literals', () => {
  it('keeps lengths, times, colours and bare numbers in stylesheets on tokens', () => {
    const violations = STYLE_FILES.flatMap(scanStyles);
    expect(violations, `Use a token from src/styles/tokens.css (or add one), or add a justified entry to ALLOW:\n${format(violations)}`).toEqual([]);
  });

  it('references only custom properties that exist and never falls back on a token', () => {
    const violations = scanVariables();
    expect(violations, format(violations)).toEqual([]);
  });

  it('keeps inline styles in components free of literal values', () => {
    const violations = TSX_FILES.flatMap(scanInlineStyles);
    expect(violations, `Move the value into a token or a class:\n${format(violations)}`).toEqual([]);
  });

  it('only allows exceptions that still match a declaration', () => {
    const stale = ALLOW.filter((a) => {
      const file = join(ROOT, a.file);
      return !statements(readFileSync(file, 'utf8')).some((s) => !s.open && a.match.test(s.text.replace(/\s*:\s*/, ': ')));
    });
    expect(stale.map((a) => `${a.file} ${a.match}`)).toEqual([]);
  });
});
