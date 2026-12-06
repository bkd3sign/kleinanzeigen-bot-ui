import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import yaml from 'js-yaml';
import { copyAppDraftImages, findAppDraft, listAppDrafts, retireAppDraft } from '../app-drafts';

let ws: string;
let downloadDir: string;

function writeDraft(id: string, data: object, images: string[] = []): string {
  const dir = path.join(downloadDir, 'drafts', id);
  fs.mkdirSync(dir, { recursive: true });
  for (const img of images) fs.writeFileSync(path.join(dir, img), 'img');
  const file = path.join(dir, `ad_${id}.yaml.draft`);
  fs.writeFileSync(file, yaml.dump({ active: false, images, ...data }));
  return file;
}

beforeEach(() => {
  ws = fs.mkdtempSync(path.join(os.tmpdir(), 'app-drafts-'));
  downloadDir = path.join(ws, 'downloaded-ads');
});

afterEach(() => {
  fs.rmSync(ws, { recursive: true, force: true });
});

describe('listAppDrafts', () => {
  it('lists pending drafts with workspace-relative paths; skips retired, staging and empty folders', () => {
    writeDraft('3170000001', { title: 'Fahrrad', category: '210/217', price: 50 }, ['ad_3170000001__img1.jpg']);
    const retired = writeDraft('3170000002', { title: 'Alt' });
    retireAppDraft(retired, null);
    fs.mkdirSync(path.join(downloadDir, 'drafts', '.staging-3170000003'), { recursive: true });
    fs.writeFileSync(path.join(downloadDir, 'drafts', '.staging-3170000003', 'ad_3170000003.yaml.draft'), 'title: halb');

    const items = listAppDrafts(ws, downloadDir);

    expect(items).toEqual([{
      draft_id: '3170000001',
      file: path.join('downloaded-ads', 'drafts', '3170000001', 'ad_3170000001.yaml.draft'),
      title: 'Fahrrad',
      category: '210/217',
      price: 50,
      images: 1,
      first_image: 'ad_3170000001__img1.jpg',
    }]);
  });

  it('works with a custom download.dir (path relative to the workspace)', () => {
    downloadDir = path.join(ws, 'meine', 'downloads');
    writeDraft('1', { title: 'X' });
    expect(listAppDrafts(ws, downloadDir)[0].file).toBe(path.join('meine', 'downloads', 'drafts', '1', 'ad_1.yaml.draft'));
  });

  it('returns [] when no drafts were imported', () => {
    expect(listAppDrafts(ws, downloadDir)).toEqual([]);
  });
});

describe('findAppDraft', () => {
  it('resolves a draft path', () => {
    const file = writeDraft('7', { title: 'T' });
    expect(findAppDraft(ws, downloadDir, path.relative(ws, file)).ad.title).toBe('T');
  });

  it('rejects anything outside <drafts>/<id>/*.yaml.draft', () => {
    writeDraft('7', { title: 'T' });
    fs.mkdirSync(path.join(downloadDir, 'ad_1'), { recursive: true });
    fs.writeFileSync(path.join(downloadDir, 'ad_1', 'ad_1.yaml'), 'title: echt');
    fs.writeFileSync(path.join(ws, 'config.yaml'), 'login: {}');

    expect(() => findAppDraft(ws, downloadDir, 'config.yaml')).toThrow(/ungültiger Pfad/);
    expect(() => findAppDraft(ws, downloadDir, 'downloaded-ads/drafts/../ad_1/ad_1.yaml')).toThrow(/ungültiger Pfad/);
    expect(() => findAppDraft(ws, downloadDir, 'downloaded-ads/drafts/7/../../../config.yaml')).toThrow(/ungültiger Pfad/);
    expect(() => findAppDraft(ws, downloadDir, 'downloaded-ads/drafts/8/ad_8.yaml.draft')).toThrow(/nicht gefunden/);
  });
});

describe('takeover', () => {
  it('copies the listed images and retires the draft, keeping the folder so the bot does not re-import it', () => {
    const file = writeDraft('9', { title: 'Lampe' }, ['ad_9__img1.jpg', 'ad_9__img2.jpg']);
    const dest = path.join(ws, 'ads', 'ad_lampe');
    fs.mkdirSync(dest, { recursive: true });

    // The user removed one image in the form → only the remaining one is copied.
    expect(copyAppDraftImages(file, dest, ['ad_9__img2.jpg'])).toEqual(['ad_9__img2.jpg']);
    retireAppDraft(file, 'ads/ad_lampe/ad_lampe.yaml');

    expect(fs.readdirSync(dest)).toEqual(['ad_9__img2.jpg']);
    const draftDir = path.dirname(file);
    expect(fs.readdirSync(draftDir)).toEqual(['.gui-imported.json']);
    expect(JSON.parse(fs.readFileSync(path.join(draftDir, '.gui-imported.json'), 'utf-8')).ad_file).toBe('ads/ad_lampe/ad_lampe.yaml');
    expect(listAppDrafts(ws, downloadDir)).toEqual([]);
  });
});
