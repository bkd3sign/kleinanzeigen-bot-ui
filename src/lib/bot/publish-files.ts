import path from 'path';
import { ApiError } from '@/lib/security/validation';
import { buildAdList, type ListedAd } from '@/lib/ads/ad-list';
import { toNFC } from '@/lib/images/normalize';
import { readKaDrafts } from '@/lib/ads/ka-drafts';

const AD_FILE_NAME = /^ad_.+\.(ya?ml|json)$/i;

// The 400 messages name the position of the entry, never the raw input.
const bad = (index: number, reason: string) => new ApiError(400, `Anzeigendatei ${index + 1}: ${reason}`);

/**
 * Check the `files` of a partial publish or draft run and return them as workspace-relative on-disk paths. Each must be an ad file the bot would load:
 * inside the workspace, no `..`, named `ad_*.yaml|yml|json`, listed by the ads list, not archived, `active` not false, never published (no `id`).
 * `listed`: the ad list of this request; read here when the caller has none. `command` only selects the wording of the 400 messages.
 */
export function validatePublishFiles(workspace: string, files: string[], listed?: ListedAd[], command: 'publish' | 'draft' = 'publish'): string[] {
  const verb = command === 'draft' ? 'als Entwurf gespeichert' : 'veröffentlicht';
  if (files.length === 0) throw new ApiError(400, 'Keine Anzeigendatei ausgewählt');
  const local = new Map((listed ?? buildAdList(workspace, { migrate: false }).ads).map((ad) => [ad.item.file, ad]));
  const out = new Set<string>();
  files.forEach((raw, i) => {
    if (typeof raw !== 'string' || raw === '' || raw.includes('\0') || raw.startsWith('/') || raw.startsWith('\\') || /^[A-Za-z]:/.test(raw)) {
      throw bad(i, 'ungültiger Dateipfad');
    }
    if (raw.split(/[\\/]/).includes('..')) throw bad(i, 'ungültiger Dateipfad');
    const name = raw.split(/[\\/]/).pop() ?? '';
    if (!AD_FILE_NAME.test(name)) throw bad(i, 'keine Anzeigendatei');
    const ad = local.get(toNFC(raw.replace(/\\/g, '/')));
    if (!ad) throw bad(i, 'nicht gefunden');
    if (ad.item.is_archived) throw bad(i, `archivierte Anzeige kann nicht ${verb} werden`);
    if (ad.data.active === false) throw bad(i, `inaktive Anzeige kann nicht ${verb} werden`);
    if (ad.data.id !== undefined && ad.data.id !== null) throw bad(i, command === 'draft' ? 'Anzeige hat schon eine Kleinanzeigen-ID' : 'Anzeige ist bereits veröffentlicht');
    out.add(path.relative(workspace, ad.abs).split(path.sep).join('/'));
  });
  return [...out];
}

/**
 * The stored `files` of a partial publish or draft run for repeat, re-checked: an archived ad is a 400 naming its title. With `ads=new` or
 * `ads=all` (a batch the queue started), ads that got an id meanwhile, gone files and deactivated ads are dropped (nothing left: a 400 saying so).
 * With other selectors (scheduled due runs) the files are published ads and a gone file is a 400. `command` only selects the wording of the 400 messages.
 */
export function validateRepeatFiles(workspace: string, files: string[], selector: string, listed?: ListedAd[], command: 'publish' | 'draft' = 'publish'): string[] {
  const local = new Map((listed ?? buildAdList(workspace, { migrate: false }).ads).map((ad) => [ad.item.file, ad]));
  const out = new Set<string>();
  let dropped = 0;
  for (const raw of files) {
    const ad = local.get(toNFC(raw.replace(/\\/g, '/')));
    if (!ad) {
      if (selector === 'new') continue;
      if (selector === 'all') { dropped++; continue; }
      throw new ApiError(400, `Anzeige „${path.posix.basename(toNFC(raw))}“ gibt es nicht mehr`);
    }
    const title = ad.item.title || path.posix.basename(ad.item.file);
    if (ad.item.is_archived) throw new ApiError(400, `Anzeige „${title}“ ist archiviert und kann nicht erneut ${command === 'draft' ? 'als Entwurf gespeichert' : 'veröffentlicht'} werden`);
    if (selector === 'new') {
      if (ad.data.active === false) { dropped++; continue; }
      if (ad.data.id !== undefined && ad.data.id !== null) continue;
    }
    out.add(path.relative(workspace, ad.abs).split(path.sep).join('/'));
  }
  if (out.size === 0) {
    const verb = command === 'draft' ? 'als Entwurf zu speichern' : 'zu veröffentlichen';
    throw new ApiError(400, dropped > 0 ? `Keine Anzeige dieses Laufs ist mehr ${verb}` : command === 'draft'
      ? 'Alle Anzeigen dieses Laufs haben inzwischen eine Kleinanzeigen-ID'
      : 'Alle Anzeigen dieses Laufs sind inzwischen veröffentlicht');
  }
  return [...out];
}

/**
 * Files of a draft run without a confirmed choice (bot panel, repeated job): the given files, or every new ad now, checked like a repeat,
 * minus the ads that already lie as a draft on Kleinanzeigen — the bot cannot delete drafts, so another run would make a second one.
 * Uncertain drafts stay: finding out is what the run is for. Nothing left: 400.
 */
export function draftRunFiles(workspace: string, files: string[] | undefined): string[] {
  const listed = buildAdList(workspace, { migrate: false }).ads;
  const candidates = files ?? listed.filter((ad) => (ad.data.id === undefined || ad.data.id === null) && ad.data.active !== false && !ad.item.is_archived).map((ad) => ad.item.file);
  if (candidates.length === 0) throw new ApiError(400, 'Keine neue Anzeige zum Speichern als Entwurf');
  const open = validateRepeatFiles(workspace, candidates, 'new', listed, 'draft');
  const marks = readKaDrafts(workspace);
  const left = open.filter((file) => { const mark = marks[toNFC(file)]; return !mark || mark.uncertain === true; });
  if (left.length === 0) {
    throw new ApiError(400, files ? 'Alle Anzeigen dieses Laufs liegen schon als Entwurf bei Kleinanzeigen' : 'Alle neuen Anzeigen liegen schon als Entwurf bei Kleinanzeigen');
  }
  return left;
}
