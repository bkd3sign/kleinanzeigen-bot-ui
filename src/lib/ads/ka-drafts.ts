import type { KaDraftMark } from '@/types/ad';
import { toNFC } from '@/lib/images/normalize';
import { dataset } from '@/lib/store/dataset';
import { BOT_LINE_START, BOT_NAME } from '@/lib/bot/batch-result';

// Ads the bot saved as drafts on Kleinanzeigen. The bot never writes the ad file for a draft and cannot delete drafts, so the GUI keeps
// this note per workspace: it warns before a second run (which would create a duplicate draft) and tells the user to delete the draft
// once the ad is published.

/** The draft marks of a workspace by NFC workspace-relative ad file; empty when nothing is stored. */
export function readKaDrafts(workspace: string): Record<string, KaDraftMark> {
  return { ...dataset<Record<string, KaDraftMark>>('ka-drafts', workspace).read() };
}

/** Add or replace marks (keys are workspace-relative ad files). */
export async function markKaDrafts(workspace: string, marks: Record<string, KaDraftMark>): Promise<void> {
  if (Object.keys(marks).length === 0) return;
  await dataset<Record<string, KaDraftMark>>('ka-drafts', workspace).update((cur) => {
    const next = { ...cur };
    for (const [file, mark] of Object.entries(marks)) next[toNFC(file)] = mark;
    return next;
  });
}

/** Remove the marks of these ad files; the note is only rewritten when something was removed. */
export async function clearKaDrafts(workspace: string, files: string[]): Promise<void> {
  const current = readKaDrafts(workspace);
  if (!files.some((file) => toNFC(file) in current)) return;
  await dataset<Record<string, KaDraftMark>>('ka-drafts', workspace).update((cur) => {
    const next = { ...cur };
    for (const file of files) delete next[toNFC(file)];
    return next;
  });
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
