import fs from 'fs';
import path from 'path';
import { z } from 'zod';
import { writePrivateFileSync } from '@/lib/security/private-file';
import type { CategoryField, CategoryFieldsEntry } from '@/types/category-fields';
import { BOT_LINE_START, RUNNER_TIMESTAMP } from '@/lib/bot/batch-result';

// The bot's `fields` command prints the fields as an indented JSON array; the runner puts its timestamp in front of every line.
// stdout is block-buffered, so a log line from stderr (e.g. the closing of the browser) can land inside the block: log lines are dropped.
const RUNNER_TS = new RegExp(`^${RUNNER_TIMESTAMP}`);
const LOG_LINE = new RegExp(BOT_LINE_START);
const TRUNCATED = '--- Output truncated';

const fieldSchema = z.object({
  key: z.string(),
  attribute: z.string(),
  label: z.string(),
  required: z.boolean(),
  preset: z.string().nullish().transform((v) => v ?? ''),
  options: z.array(z.object({ value: z.string().nullish().transform((v) => v ?? ''), label: z.string() })).default([]),
});

/** Fields of a finished `fields` run; null when the output was cut, holds no JSON block or the block does not parse. */
export function parseFieldsOutput(output: string): CategoryField[] | null {
  if (output.includes(TRUNCATED)) return null;
  const lines = output.split('\n').map((line) => line.replace(RUNNER_TS, '').replace(/\r$/, '')).filter((line) => !LOG_LINE.test(line));
  const start = lines.findIndex((line) => line === '[' || line === '[]');
  if (start < 0) return null;
  if (lines[start] === '[]') return [];
  const end = lines.findIndex((line, i) => i > start && line === ']');
  if (end < 0) return null;
  try {
    const parsed = z.array(fieldSchema).safeParse(JSON.parse(lines.slice(start, end + 1).join('\n')));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

const cachePath = (workspace: string): string => path.join(workspace, '.temp', 'category-fields.json');

function readAll(workspace: string): Record<string, CategoryFieldsEntry> {
  // Null prototype: a category named like "__proto__" stays a plain key.
  const all: Record<string, CategoryFieldsEntry> = Object.create(null);
  try {
    const parsed: unknown = JSON.parse(fs.readFileSync(cachePath(workspace), 'utf-8'));
    if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) Object.assign(all, parsed);
  } catch {
    // Missing or broken cache: start empty.
  }
  return all;
}

/** The last `fields` result of this workspace for the category, or null. */
export function readCategoryFields(workspace: string, category: string): CategoryFieldsEntry | null {
  const entry = readAll(workspace)[category];
  return entry && typeof entry.fetched_at === 'string' && Array.isArray(entry.fields) ? entry : null;
}

/** Store a `fields` result for the category (per workspace; other categories stay). */
export function writeCategoryFields(workspace: string, category: string, fields: CategoryField[]): void {
  const all = readAll(workspace);
  all[category] = { fetched_at: new Date().toISOString(), fields };
  fs.mkdirSync(path.dirname(cachePath(workspace)), { recursive: true });
  writePrivateFileSync(cachePath(workspace), JSON.stringify(all, null, 2));
}

/** The `--category=` value of a `fields` command, or null. */
export function categoryOfFieldsCommand(command: string): string | null {
  const match = /^\s*fields\b.*?\s--category=(\S+)/.exec(command);
  return match ? match[1] : null;
}
