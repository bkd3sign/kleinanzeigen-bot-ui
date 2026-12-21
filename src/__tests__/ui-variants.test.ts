// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, extname, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { excludeIgnored } from './guard-scope';

// A variant, size or tone that exactly one place uses is a one-off, not a step of the system: it is either a design
// decision nobody repeated or a value that should be an existing step. This test counts the literal values of the
// `variant`, `size` and `tone` props of the shared components over src and flags every value used once, unless the
// allowlist names why it is a legitimate single use. Run by `verify.sh fast` as part of vitest.

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const SRC = join(ROOT, 'src');
const rel = (file: string) => relative(ROOT, file).split(sep).join('/');

const COMPONENTS = ['Button', 'LinkButton', 'Section', 'Notice', 'IconTile', 'Badge', 'ChoiceItem'];
const PROPS = ['variant', 'size', 'tone'];

/** A value that is used once on purpose: `Component.prop=value` and why. */
const OPEN = 'Single literal use found when this guard was introduced; open item for the pending component-variant review (keep or fold into an existing step).';
const DYNAMIC = 'Only one literal use; the value can also arrive through a computed prop, which this count cannot see.';
const ALLOW: Record<string, string> = {
  'Notice.tone=accent': OPEN,
  'Section.size=choice': OPEN,
  'Button.variant=darkDanger': OPEN,
  'Button.variant=success': OPEN,
  'Button.variant=default': OPEN,
  'Button.variant=dark': OPEN,
  'Button.size=md': OPEN,
  'Button.variant=warning': OPEN,
  'IconTile.tone=neutral': OPEN,
  'Badge.variant=running': DYNAMIC,
  'Notice.tone=success': DYNAMIC,
  'IconTile.size=lg': 'EmptyState is the only caller of the large tile by design.',
  'Button.variant=raised': OPEN,
  'IconTile.size=md': OPEN,
};

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      if (entry === 'node_modules' || entry === '__tests__' || entry.startsWith('.')) continue;
      walk(full, out);
    } else if (extname(full) === '.tsx') out.push(full);
  }
  return out;
}

/** Index after the quoted string or balanced `{…}` that starts at `i`. */
function skip(source: string, i: number): number {
  if (source[i] === '"' || source[i] === "'") return source.indexOf(source[i], i + 1) + 1;
  let depth = 0;
  for (; i < source.length; i++) {
    const ch = source[i];
    if (ch === '"' || ch === "'" || ch === '`') {
      i = ch === '`' ? source.indexOf('`', i + 1) : source.indexOf(ch, i + 1);
    } else if (ch === '{') depth++;
    else if (ch === '}' && --depth === 0) return i + 1;
  }
  return i;
}

/** Top-level attributes of every `<Name …>` tag: attribute name → source text of its value (props of nested JSX are not included). */
function tags(source: string, name: string): Record<string, string>[] {
  const out: Record<string, string>[] = [];
  const open = new RegExp(`<${name}(?=[\\s/>])`, 'g');
  for (let m = open.exec(source); m; m = open.exec(source)) {
    const attrs: Record<string, string> = {};
    let i = m.index + m[0].length;
    while (i < source.length) {
      while (/\s/.test(source[i])) i++;
      if (source[i] === '>' || source[i] === '/') break;
      if (source[i] === '{') { i = skip(source, i); continue; }
      const word = source.slice(i).match(/^[\w:-]+/)?.[0];
      if (!word) break;
      i += word.length;
      if (source[i] !== '=') { attrs[word] = ''; continue; }
      i++;
      const end = source[i] === '"' || source[i] === "'" || source[i] === '{' ? skip(source, i) : i + 1;
      attrs[word] = source.slice(i, end);
      i = end;
    }
    out.push(attrs);
  }
  return out;
}

/** The literal values of one attribute: `"a"` or every `'string'` inside `{…}`. */
function values(text: string | undefined): string[] {
  if (!text) return [];
  if (text.startsWith('"')) return [text.slice(1, -1)];
  // Strings compared against (`x === 'a'`) or passed to a function (`f('a')`) are inputs, not values
  return [...text.matchAll(/(?<![=!]==?\s*)(?<!\(\s*)'([\w-]+)'/g)].map((s) => s[1]);
}

function usage(): Map<string, string[]> {
  const counts = new Map<string, string[]>();
  for (const file of excludeIgnored(walk(SRC), rel)) {
    const source = readFileSync(file, 'utf8');
    for (const name of COMPONENTS) {
      for (const attrs of tags(source, name)) {
        for (const prop of PROPS) {
          for (const value of values(attrs[prop])) {
            const key = `${name}.${prop}=${value}`;
            counts.set(key, [...(counts.get(key) ?? []), rel(file)]);
          }
        }
      }
    }
  }
  return counts;
}

describe('ui variants', () => {
  const counts = usage();

  it('uses no variant, size or tone of a shared component exactly once', () => {
    const once = [...counts].filter(([key, files]) => files.length === 1 && !(key in ALLOW)).map(([key, files]) => `${key}  (${files[0]})`);
    expect(once, `Used once: use an existing step, or add the value to ALLOW with the reason it is a real single use\n${once.join('\n')}`).toEqual([]);
  });

  it('every allowlist entry has a reason and is still used exactly once', () => {
    const stale = Object.entries(ALLOW).filter(([key, reason]) => !reason.trim() || counts.get(key)?.length !== 1).map(([key]) => key);
    expect(stale).toEqual([]);
  });
});
