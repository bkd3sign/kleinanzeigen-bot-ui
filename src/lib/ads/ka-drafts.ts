import fs from 'fs';
import path from 'path';
import type { KaDraftMark } from '@/types/ad';
import { toNFC } from '@/lib/images/normalize';
import { writePrivateFileSync } from '@/lib/security/private-file';
import { BOT_LINE_START, BOT_NAME } from '@/lib/bot/batch-result';

// Ads the bot saved as drafts on Kleinanzeigen. The bot never writes the ad file for a draft and cannot delete drafts, so the GUI keeps
// this note per workspace: it warns before a second run (which would create a duplicate draft) and tells the user to delete the draft
// once the ad is published.
const SIDECAR = path.join('.temp', 'ka-drafts.json');

const sidecarPath = (workspace: string): string => path.join(workspace, SIDECAR);

const isMark = (value: unknown): value is KaDraftMark => {
  if (typeof value !== 'object' || value === null) return false;
  const mark = value as Record<string, unknown>;
  return typeof mark.saved_at === 'string' && typeof mark.title === 'string'
    && (mark.uncertain === undefined || typeof mark.uncertain === 'boolean');
};

/** The draft marks of a workspace by NFC workspace-relative ad file; empty when the note is missing or unreadable. */
export function readKaDrafts(workspace: string): Record<string, KaDraftMark> {
  let raw: string;
  try {
    raw = fs.readFileSync(sidecarPath(workspace), 'utf-8');
  } catch {
    return {};
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return {};
    const out: Record<string, KaDraftMark> = {};
    for (const [file, mark] of Object.entries(parsed)) if (isMark(mark)) out[toNFC(file)] = mark;
    return out;
  } catch {
    return {};
  }
}

function write(workspace: string, marks: Record<string, KaDraftMark>): void {
  fs.mkdirSync(path.dirname(sidecarPath(workspace)), { recursive: true });
  writePrivateFileSync(sidecarPath(workspace), JSON.stringify(marks, null, 2));
}

/** Add or replace marks (keys are workspace-relative ad files). */
export function markKaDrafts(workspace: string, marks: Record<string, KaDraftMark>): void {
  if (Object.keys(marks).length === 0) return;
  const next = readKaDrafts(workspace);
  for (const [file, mark] of Object.entries(marks)) next[toNFC(file)] = mark;
  write(workspace, next);
}

/** Remove the marks of these ad files; the note is only rewritten when something was removed. */
export function clearKaDrafts(workspace: string, files: string[]): void {
  const current = readKaDrafts(workspace);
  let changed = false;
  for (const file of files) {
    if (toNFC(file) in current) {
      delete current[toNFC(file)];
      changed = true;
    }
  }
  if (changed) write(workspace, current);
}

// Console lines name the ad as [title], the log file as 'title'; German and English wording are read.
const NAME = BOT_NAME;
const TS = BOT_LINE_START;
const SAVED = new RegExp(`${TS}-> (?:ERFOLG|SUCCESS): (?:Entwurf für ${NAME} gespeichert|draft saved for ${NAME})\\s*$`);
const UNCERTAIN = new RegExp(`${TS}(?:Der Entwurf für|Draft for) ${NAME} (?:wurde möglicherweise gespeichert|may have been saved)`);
const FAILED = new RegExp(`${TS}(?:Entwurf für ${NAME} konnte nicht gespeichert werden|Could not save draft for ${NAME}): (?<reason>.*)$`);

/** What one bot line says about a single draft, or undefined for any other line. */
export function parseDraftLine(line: string): { kind: 'saved' | 'uncertain' | 'failed'; title: string; reason: string } | undefined {
  const saved = SAVED.exec(line);
  if (saved) return { kind: 'saved', title: saved[1] ?? saved[2], reason: '' };
  const uncertain = UNCERTAIN.exec(line);
  if (uncertain) return { kind: 'uncertain', title: uncertain[1] ?? uncertain[2], reason: '' };
  const failed = FAILED.exec(line);
  if (failed) return { kind: 'failed', title: failed[1] ?? failed[2], reason: (failed.groups?.reason ?? '').trim() };
  return undefined;
}
