import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';

vi.mock('@/lib/stats/sync-flight', () => ({ syncKaState: vi.fn(async () => ({ status: 'ok', ads: [] })) }));
import { categoryOfFieldsCommand, parseFieldsOutput, readCategoryFields, writeCategoryFields } from '../category-fields';
import { isEditableField } from '../category-fields-client';
import { onJobCompleted } from '../hooks';
import { jobs } from '../jobs';
import type { Job } from '@/types/bot';
import type { CategoryField } from '@/types/category-fields';

const ts = '2026-12-05 14:00:00,000';
const FIELD: CategoryField = {
  key: 'fahrraeder.type', attribute: 'type_s', label: 'Typ', required: true, preset: '',
  options: [{ value: 'city', label: 'Cityräder' }],
};
/** The bot's indented JSON as the runner stores it: every non-empty line gets the timestamp. */
const stamped = (text: string) => text.split('\n').map((line) => (line ? `${ts} ${line}` : line)).join('\n');
const block = (fields: unknown) => stamped(JSON.stringify(fields, null, 2));

describe('parseFieldsOutput', () => {
  it('reads the JSON block after log lines that contain brackets', async () => {
    const out = [`${ts} [INFO] Lese die Felder der Kategorie [210/217/zubehoer]...`, block([FIELD]), `${ts} [INFO] FERTIG`].join('\n');
    expect(parseFieldsOutput(out)).toEqual([FIELD]);
  });

  it('reads an empty list', async () => {
    expect(parseFieldsOutput(`${ts} [INFO] Lese...\n${ts} []`)).toEqual([]);
  });

  it('reads a block with PTY line ends (\\r\\n)', async () => {
    expect(parseFieldsOutput(block([FIELD]).replace(/\n/g, '\r\n'))).toEqual([FIELD]);
  });

  // Large JSON: stdout is flushed before its last newline, the browser-close log line from stderr comes in between.
  it('reads a block with a log line between the body and the closing bracket', async () => {
    const lines = block([FIELD]).split('\n');
    const out = [...lines.slice(0, -1), `${ts} [DEBUG] Schließe Browser-Sitzung...`, lines.at(-1)].join('\n');
    expect(parseFieldsOutput(out)).toEqual([FIELD]);
  });

  it('fills a missing preset or option value with an empty string', async () => {
    const raw = [{ ...FIELD, preset: null, options: [{ value: null, label: 'Ohne Wert' }] }];
    expect(parseFieldsOutput(block(raw))).toEqual([{ ...FIELD, preset: '', options: [{ value: '', label: 'Ohne Wert' }] }]);
  });

  it('refuses a cut output, a missing block, broken JSON and a wrong shape', async () => {
    expect(parseFieldsOutput(`${block([FIELD])}\n\n--- Output truncated (exceeded 5 MB limit) ---\n`)).toBeNull();
    expect(parseFieldsOutput(`${ts} [INFO] nichts`)).toBeNull();
    expect(parseFieldsOutput(stamped('[\n  {\n    "key": "x",\n]'))).toBeNull();
    expect(parseFieldsOutput(block([{ key: 'x' }]))).toBeNull();
    expect(parseFieldsOutput(stamped('[\n  {\n    "key": "x"'))).toBeNull();
  });
});

describe('isEditableField', () => {
  it('needs options that all carry an API value', async () => {
    expect(isEditableField(FIELD)).toBe(true);
    expect(isEditableField({ ...FIELD, options: [] })).toBe(false);
    expect(isEditableField({ ...FIELD, options: [...FIELD.options, { value: '', label: 'x' }] })).toBe(false);
  });
});

describe('categoryOfFieldsCommand', () => {
  it('returns the category of a fields command only', async () => {
    expect(categoryOfFieldsCommand('fields --category=210/217/zubehoer --verbose')).toBe('210/217/zubehoer');
    expect(categoryOfFieldsCommand('fields')).toBeNull();
    expect(categoryOfFieldsCommand('publish --ads=new')).toBeNull();
  });
});

describe('category fields cache and post-job hook', () => {
  let root: string;
  beforeEach(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), 'category-fields-')); });
  afterEach(() => { fs.rmSync(root, { recursive: true, force: true }); jobs.clear(); });

  const finished = (workspace: string, command: string, output: string, exitCode = 0): Job => {
    const job: Job = { job_id: `f-${jobs.size}`, command, status: 'completed', started_at: '', exit_code: exitCode, output, user_id: '', workspace };
    jobs.set(job.job_id, job);
    return job;
  };

  it('keeps the results per workspace and per category', async () => {
    const a = path.join(root, 'a');
    const b = path.join(root, 'b');
    fs.mkdirSync(a);
    await writeCategoryFields(a, '210/217', [FIELD]);
    await writeCategoryFields(a, '161/173', []);
    expect(readCategoryFields(a, '210/217')?.fields).toEqual([FIELD]);
    expect(readCategoryFields(a, '161/173')?.fields).toEqual([]);
    expect(readCategoryFields(b, '210/217')).toBeNull();
    expect(fs.statSync(path.join(a, '.data', 'category-fields.json')).mode & 0o777).toBe(0o600);
  });

  it('keeps a category named like an object key as a plain entry', async () => {
    await writeCategoryFields(root, '__proto__', [FIELD]);
    await writeCategoryFields(root, '210/217', []);
    expect(readCategoryFields(root, '__proto__')?.fields).toEqual([FIELD]);
    expect(readCategoryFields(root, '210/217')?.fields).toEqual([]);
    expect(readCategoryFields(root, 'constructor')).toBeNull();
  });

  it('stores the fields of a finished run and marks the job', async () => {
    const ws = path.join(root, 'users', 'u1');
    fs.mkdirSync(ws, { recursive: true });
    const job = finished(ws, 'fields --category=210/217 --verbose', block([FIELD]));
    await onJobCompleted(job.job_id, job.command, ws);
    expect(job.fields_saved).toBe(true);
    expect(readCategoryFields(ws, '210/217')?.fields).toEqual([FIELD]);
    expect(job.output).toContain('Merkmale für Kategorie 210/217 gespeichert: 1 Feld');
  });

  it('marks an unreadable answer and stores nothing', async () => {
    const job = finished(root, 'fields --category=210/217', stamped('[\n  {'));
    await onJobCompleted(job.job_id, job.command, root);
    expect(job.fields_saved).toBe(false);
    expect(readCategoryFields(root, '210/217')).toBeNull();
    expect(job.output).toContain('Merkmale konnten nicht gelesen werden');
  });

  it('marks a failed run without a warning line', async () => {
    const job = finished(root, 'fields --category=210/217', `${ts} [FEHLER] Login fehlgeschlagen`, 1);
    await onJobCompleted(job.job_id, job.command, root);
    expect(job.fields_saved).toBe(false);
    expect(job.output).not.toContain('Merkmale konnten nicht gelesen werden');
  });

  it('stores the fields of a category whose name contains a command word', async () => {
    const job = finished(root, 'fields --category=zubehoer/reserve-activate', block([FIELD]));
    await onJobCompleted(job.job_id, job.command, root);
    expect(job.fields_saved).toBe(true);
    expect(readCategoryFields(root, 'zubehoer/reserve-activate')?.fields).toEqual([FIELD]);
  });
});
