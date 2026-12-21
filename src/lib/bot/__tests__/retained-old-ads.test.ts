import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { addPendingReplacements, dueReminders, parseRetainedOldAds, prunePendingReplacements, readPendingReplacements, type KnownKaAds } from '../retained-old-ads';

const AT = '2026-12-05T10:00:00.000Z';

describe('parseRetainedOldAds', () => {
  it('reads the console line, the log-file line and the English line', async () => {
    const output = [
      '2026-12-05 10:00:00,000 [WARNUNG] Alte Anzeige 11 für [Fahrrad [rot]] bleibt erhalten: Ersatzanzeige 21 ist nicht als aktiv bestätigt.',
      "[WARNUNG] Alte Anzeige 12 für 'Lampe' bleibt erhalten: Ersatzanzeige 22 ist nicht als aktiv bestätigt.",
      "[WARNING] Keeping old ad 13 for 'Desk': replacement ad 23 is not confirmed active.",
      '[WARNUNG] Alte Anzeige 14 für [Stuhl] bleibt erhalten: Ersatzanzeige None ist nicht als aktiv bestätigt.',
      '[WARNUNG] Alte Anzeige 15 für [Sofa] bleibt erhalten: Ersatzanzeige 15 ist nicht als aktiv bestätigt.',
    ].join('\n');
    expect(parseRetainedOldAds(output, AT)).toEqual([
      { old_id: 11, new_id: 21, title: 'Fahrrad [rot]', at: AT },
      { old_id: 12, new_id: 22, title: 'Lampe', at: AT },
      { old_id: 13, new_id: 23, title: 'Desk', at: AT },
    ]);
  });
});

describe('reminders', () => {
  const item = { old_id: 11, new_id: 21, title: 'Fahrrad', at: AT };
  const known = (ads: KnownKaAds['ads'], syncedAt: string | null = '2026-12-05T12:00:00.000Z'): KnownKaAds => ({ syncedAt, ads });

  it('is due once the new ad is active while the old one is still listed, with the old link', async () => {
    const due = dueReminders([item], known({ 11: { state: 'active', url: 'https://ka/s-anzeige/11' }, 21: { state: 'active' } }));
    expect(due).toEqual([{ ...item, old_url: 'https://ka/s-anzeige/11' }]);
  });

  it('is not due while the new ad is under review or unknown', async () => {
    expect(dueReminders([item], known({ 11: { state: 'active' }, 21: { state: 'inactive' } }))).toEqual([]);
    expect(dueReminders([item], known({ 11: { state: 'active' } }))).toEqual([]);
  });

  it('drops an entry whose old id a later sync no longer lists, keeps it before such a sync', async () => {
    expect(prunePendingReplacements([item], known({ 21: { state: 'active' } }))).toEqual([]);
    expect(prunePendingReplacements([item], known({ 21: { state: 'active' } }, '2026-12-05T09:00:00.000Z'))).toEqual([item]);
    expect(prunePendingReplacements([item], known({}, null))).toEqual([item]);
  });
});

describe('pending replacements file', () => {
  let ws: string;
  beforeEach(() => { ws = fs.mkdtempSync(path.join(os.tmpdir(), 'retained-')); });
  afterEach(() => fs.rmSync(ws, { recursive: true, force: true }));

  it('adds per workspace and replaces an entry for the same old ad', async () => {
    await addPendingReplacements(ws, [{ old_id: 11, new_id: 21, title: 'A', at: AT }]);
    await addPendingReplacements(ws, [{ old_id: 11, new_id: 31, title: 'A', at: AT }, { old_id: 12, new_id: 22, title: 'B', at: AT }]);
    expect(readPendingReplacements(ws).map((i) => [i.old_id, i.new_id])).toEqual([[11, 31], [12, 22]]);
    expect(readPendingReplacements(path.join(ws, 'other'))).toEqual([]);
  });
});
