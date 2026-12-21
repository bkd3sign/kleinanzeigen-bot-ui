// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, extname, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { KINDS, UI_ALLOW } from '../../eslint.ui-allowlist.mjs';
import { excludeIgnored } from './guard-scope';

// Windows, notices, text roles and surfaces come from src/components/ui and src/styles/mixins.scss. ESLint blocks the
// rebuilt TSX (eslint.ui-allowlist.mjs); this test blocks the rebuilt styling: an own overlay, a hand-written text role,
// a hand-written box surface. Run by `verify.sh fast` as part of vitest.

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const SRC = join(ROOT, 'src');
const rel = (file: string) => relative(ROOT, file).split(sep).join('/');

type Rule = 'overlay' | 'text-role' | 'surface' | 'badge' | 'empty-state' | 'notice' | 'card' | 'chip';

/** A justified exception: the blocks of `file` whose selector matches. One list for all rules; every entry names why. */
interface Allow { rule: Rule; file: string; selector: RegExp; reason: string }

const ALLOW: Allow[] = [
  { rule: 'overlay', file: 'src/components/ads/AdFilterPopover.module.scss', selector: /./, reason: 'Popover sheet anchored to its trigger (see eslint.ui-allowlist.mjs).' },
  { rule: 'overlay', file: 'src/components/layout/Header.module.scss', selector: /./, reason: 'Blur strip and drawer backdrop of the header (see eslint.ui-allowlist.mjs).' },
  { rule: 'badge', file: 'src/components/ads/ImageGallery/ImageGallery.module.scss', selector: /^\.badgeMain$/, reason: 'Main-photo marker pinned to the corner of a gallery tile (absolute position over the image); to move onto Badge with a corner placement.' },
  { rule: 'badge', file: 'src/components/automation/AutomationPage.module.scss', selector: /^\.scheduleCommand$/, reason: 'Command line shown as a mono capsule; a code token, not a status badge.' },
  { rule: 'empty-state', file: 'src/components/ads/CategoryPicker/CategoryPicker.module.scss', selector: /^\.notice$/, reason: 'Category dialog status text (loading, error), user decision item 15 (20.12.2026).' },
  { rule: 'chip', file: 'src/components/automation/AutomationPage.module.scss', selector: /^\.scheduleCommand$/, reason: 'Command line shown as a mono capsule; a code token, not a chip.' },
  { rule: 'badge', file: 'src/components/layout/MobileTabBar.module.scss', selector: /^\.badge$/, reason: 'Unread dot pinned to a tab icon with a ring in the bar colour; positioned over an icon, to move onto CountBadge with a placement.' },
  { rule: 'badge', file: 'src/components/messages/Messages.module.scss', selector: /dayDividerLabel/, reason: 'Day divider and system line of the chat: a text separator in the message flow, not a status badge.' },
];

interface Block { file: string; line: number; selector: string; decls: Record<string, string>; includes: string[] }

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

/** Stylesheets that may declare recipes: the shared building blocks themselves. */
const isShared = (file: string) => file.startsWith('src/components/ui/') || file.startsWith('src/styles/');
const STYLE_FILES = excludeIgnored(walk(SRC), rel).filter((f) => ['.scss', '.css'].includes(extname(f)) && !isShared(rel(f)));
/** Guardable source files, gitignored paths excluded in one batched git call. */
const SRC_FILES = excludeIgnored(walk(SRC), rel);
const TSX_FILES = SRC_FILES.filter((f) => extname(f) === '.tsx');

function clean(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ''))
    .replace(/(^|\s)\/\/.*$/gm, '$1')
    .replace(/#\{[^}]*\}/g, '_I_');
}

/** Every rule block with its own declarations (nested blocks are blocks of their own) and its `@include`s. */
function blocks(file: string): Block[] {
  const out: Block[] = [];
  const stack: Block[] = [];
  let buf = '';
  let line = 1;
  let start = 1;
  const statement = (text: string) => {
    const top = stack[stack.length - 1];
    const t = text.trim().replace(/\s+/g, ' ');
    if (!top || !t) return;
    if (t.startsWith('@include')) top.includes.push(t);
    else if (!t.startsWith('@')) {
      const i = t.indexOf(':');
      if (i > 0) top.decls[t.slice(0, i).trim()] = t.slice(i + 1).trim();
    }
  };
  for (const ch of clean(readFileSync(join(ROOT, file), 'utf8'))) {
    if (ch === '{') {
      stack.push({ file, line: start, selector: buf.trim().replace(/\s+/g, ' '), decls: {}, includes: [] });
      buf = '';
    } else if (ch === ';') {
      statement(buf);
      buf = '';
    } else if (ch === '}') {
      statement(buf);
      buf = '';
      out.push(stack.pop() as Block);
    } else {
      if (!buf.trim() && !/\s/.test(ch)) start = line;
      buf += ch;
    }
    if (ch === '\n') line++;
  }
  return out;
}

/** Size step a block gets from a text-role include (text-micro, text-caption, text-role(<size>, …)). */
const roleSize = (b: Block) => {
  for (const i of b.includes) {
    if (/^@include text-micro\b/.test(i)) return '2xs';
    if (/^@include text-caption\b/.test(i)) return 'xs';
    const m = i.match(/^@include text-role\(\s*([\w-]+)/);
    if (m) return m[1];
  }
  return undefined;
};
const token = (value: string | undefined, name: string) => value?.match(new RegExp(`^var\\(--${name}-([\\w-]+)\\)$`))?.[1];

/** A fill tinted with a tone colour (warning, danger, info, success or the accent): the surface of a notice box. */
const TONE_FILL = /^var\(--(yellow|red|blue|green|orange|accent|warning|danger|info|success)(-[\w-]+)?\)$|^color-mix\(.*var\(--(yellow|red|blue|green|orange|accent)\b/;

function findings(rule: Rule, b: Block): boolean {
  const d = b.decls;
  if (rule === 'notice') {
    // A tinted box with border, radius and padding is a Notice
    // (a full-radius capsule is the badge rule's business)
    return TONE_FILL.test(d.background ?? d['background-color'] ?? '') && !!d.border && !!d['border-radius'] && d['border-radius'] !== 'var(--radius-full)' && !!d.padding;
  }
  if (rule === 'overlay') return d.position === 'fixed' && (d.inset === '0' || ['top', 'right', 'bottom', 'left'].every((k) => d[k] === '0'));
  if (rule === 'text-role') {
    if (b.includes.some((i) => /^@include (text-|field-label|truncate)/.test(i))) return false;
    const size = token(d['font-size'], 'font-size');
    const tone = token(d.color, 'text');
    // Any size step with a tone colour is a text role: the `text-role` engine or one of its named roles
    return !!size && !!tone;
  }
  if (rule === 'badge') {
    // A small filled capsule with text: Badge, Chip, CountBadge or the count-pill / eyebrow-pill mixins
    if (b.includes.some((i) => /count-pill|eyebrow-pill|badge|chip|pill/.test(i))) return false;
    const size = token(d['font-size'], 'font-size') ?? roleSize(b);
    return d['border-radius'] === 'var(--radius-full)' && !!d.padding && ['2xs', 'xs'].includes(size ?? '')
      && !!d.background && !/^(transparent|none)$/.test(d.background);
  }
  if (rule === 'empty-state') {
    // Centered muted message in a roomy box: EmptyState or the text-empty mixin
    if (b.includes.some((i) => /text-empty|empty/.test(i))) return false;
    const muted = /^var\(--text-(muted|secondary)\)$/.test(d.color ?? '') || b.includes.some((i) => /^@include text-(note|caption|micro)\((muted|secondary)?\)/.test(i) || /^@include text-(note|caption|micro)$/.test(i));
    return d['text-align'] === 'center' && /^var\(--space-(4|6|8|10|12)\)/.test(d.padding ?? '') && muted;
  }
  if (rule === 'card') {
    // A hairline-bordered, rounded, filled box with a shadow is a card: card-surface, Panel or Section
    if (b.includes.some((i) => /card-surface|box-surface|popover-surface|panel|surface/.test(i))) return false;
    return !!d['box-shadow'] && d['box-shadow'] !== 'none' && /^(1px|var\(--border-width\)) solid/.test(d.border ?? '')
      && !!d['border-radius'] && /^var\(--bg-(elevated|tertiary|secondary|field)\)$/.test(d.background ?? '');
  }
  if (rule === 'chip') {
    // A bordered pill with padding and its own text role is a Chip (a filled one is the badge rule's business; a bar or
    // container that merely has pill corners carries no text role)
    if (b.includes.some((i) => /count-pill|eyebrow-pill|badge|chip|pill/.test(i))) return false;
    const text = !!d['font-size'] || b.includes.some((i) => /^@include text-/.test(i));
    return text && d['border-radius'] === 'var(--radius-full)' && !!d.padding && /^(1px|var\(--border-width\)) solid/.test(d.border ?? '');
  }
  if (b.includes.some((i) => /box-surface|card-surface/.test(i))) return false;
  return /^(1px|var\(--border-width\)) solid var\(--border-color\)$/.test(d.border ?? '') && !!d['border-radius'] && /^var\(--bg-(elevated|tertiary|secondary)\)$/.test(d.background ?? '');
}

const allowed = (rule: Rule, b: Block) => ALLOW.some((a) => a.rule === rule && a.file === b.file && a.selector.test(b.selector));
const ALL_BLOCKS = STYLE_FILES.flatMap((f) => blocks(rel(f)));
const RULES: Rule[] = ['overlay', 'text-role', 'surface', 'badge', 'empty-state', 'notice', 'card', 'chip'];
const HINT: Record<Rule, string> = {
  overlay: 'a fixed full-screen layer is a window: use <Modal> (src/components/ui/Modal)',
  'text-role': 'font-size + colour set by hand: `@include text-micro | text-caption | text-note | text-desc | text-hint | text-title(-sm)` or `text-role($size, $tone, $weight)`',
  badge: 'a small filled capsule: <Badge>, <Chip>, <CountBadge>, `@include count-pill` or `eyebrow-pill`',
  'empty-state': 'a centered muted message in a roomy box: <EmptyState> or `@include text-empty`',
  card: 'a bordered, rounded, filled box with a shadow is a card: `@include card-surface`, <Panel> or <Section>',
  chip: 'a bordered pill with padding is a chip: <Chip> or `@include count-pill`',
  notice: 'a tinted box with border, radius and padding is a notice: <Notice> (src/components/ui/Notice), `silent` for the quiet variants',
  surface: 'background + hairline border + radius: `@include box-surface` or `card-surface`, or a ui component (Panel, Notice, Section)',
};

describe('ui guards: stylesheets', () => {
  for (const rule of RULES) {
    it(`no own ${rule} outside src/components/ui and mixins.scss`, () => {
      const hits = ALL_BLOCKS.filter((b) => findings(rule, b) && !allowed(rule, b)).map((b) => `${b.file}:${b.line} ${b.selector}`);
      expect(hits, `${HINT[rule]}\n${hits.join('\n')}`).toEqual([]);
    });
  }

  it('every allowlist entry has a reason and still matches a block', () => {
    const stale = ALLOW.filter((a) => !a.reason.trim() || !ALL_BLOCKS.some((b) => findings(a.rule, b) && b.file === a.file && a.selector.test(b.selector)));
    expect(stale.map((a) => `${a.rule} ${a.file}`)).toEqual([]);
  });
});

describe('ui guards: icon sizes', () => {
  it('takes a named step, never a number: size="xs", not size={14}', () => {
    const hits = TSX_FILES
      .flatMap((f) => readFileSync(f, 'utf-8').split('\n').map((text, i) => ({ text, at: `${rel(f)}:${i + 1}` })))
      .filter(({ text }) => /\b(?:size|iconSize)=\{\s*-?\d/.test(text))
      .map(({ at, text }) => `${at} ${text.trim()}`);
    expect(hits, `UiIcon size is a named step of IconSize (--icon-* tokens)\n${hits.join('\n')}`).toEqual([]);
  });
});

describe('ui guards: animations', () => {
  it('declares keyframes only in src/styles/animations.css', () => {
    const hits = SRC_FILES
      .filter((f) => ['.scss', '.css'].includes(extname(f)) && rel(f) !== 'src/styles/animations.css')
      .filter((f) => /@keyframes\s/.test(clean(readFileSync(f, 'utf8'))))
      .map(rel);
    expect(hits, `keyframes live in src/styles/animations.css\n${hits.join('\n')}`).toEqual([]);
  });
});

describe('ui guards: eslint allowlist', () => {
  it('every entry names a reason and a kind its file still builds itself', () => {
    const problems: string[] = [];
    for (const { file, kinds, reason } of UI_ALLOW as { file: string; kinds: (keyof typeof KINDS)[]; reason: string }[]) {
      if (!reason.trim()) problems.push(`${file}: no reason`);
      if (!existsSync(join(ROOT, file))) { problems.push(`${file}: file is gone`); continue; }
      const source = readFileSync(join(ROOT, file), 'utf8');
      for (const kind of kinds) if (!KINDS[kind].source.test(source)) problems.push(`${file}: no longer builds a ${kind}`);
    }
    expect(problems).toEqual([]);
  });

  it('lists a file once', () => {
    const files = (UI_ALLOW as { file: string }[]).map((a) => a.file);
    expect(files.filter((f, i) => files.indexOf(f) !== i)).toEqual([]);
  });
});
