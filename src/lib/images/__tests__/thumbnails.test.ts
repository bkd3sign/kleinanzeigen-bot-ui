// @vitest-environment node
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import sharp from 'sharp';
import { getThumbnail, thumbCacheDir, THUMB_WIDTHS } from '../thumbnails';

let root: string;

async function writeJpeg(file: string, width = 1200, height = 800) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const buf = await sharp({ create: { width, height, channels: 3, background: '#3366cc' } }).jpeg().toBuffer();
  fs.writeFileSync(file, buf);
}

function listDir(dir: string): string[] {
  return fs.existsSync(dir) ? fs.readdirSync(dir).sort() : [];
}

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'thumbs-test-'));
});

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

describe('getThumbnail', () => {
  it('exposes the allowed widths', () => {
    expect([...THUMB_WIDTHS]).toEqual([160, 320, 640]);
  });

  it('creates 320px jpeg thumbnail in <ws>/.cache/thumbs and reuses it', async () => {
    const src = path.join(root, 'ads', 'a', 'main.jpg');
    await writeJpeg(src);
    const first = await getThumbnail(root, src, 320);
    expect(first.mime).toBe('image/jpeg');
    expect(path.dirname(first.path)).toBe(thumbCacheDir(root));
    const meta = await sharp(first.path).metadata();
    expect(meta.width).toBe(320);
    expect(meta.format).toBe('jpeg');

    const mtime = fs.statSync(first.path).mtimeMs;
    const second = await getThumbnail(root, src, 320);
    expect(second.path).toBe(first.path);
    expect(fs.statSync(second.path).mtimeMs).toBe(mtime);
    expect(listDir(thumbCacheDir(root))).toHaveLength(1);
  });

  it('does not enlarge small sources', async () => {
    const src = path.join(root, 'ads', 'a', 'small.jpg');
    await writeJpeg(src, 100, 80);
    const thumb = await getThumbnail(root, src, 320);
    expect((await sharp(thumb.path).metadata()).width).toBe(100);
  });

  it('new key when source is newer or moved', async () => {
    const src = path.join(root, 'ads', 'a', 'main.jpg');
    await writeJpeg(src);
    const first = await getThumbnail(root, src, 320);

    const later = new Date(Date.now() + 60_000);
    fs.utimesSync(src, later, later);
    const touched = await getThumbnail(root, src, 320);
    expect(touched.path).not.toBe(first.path);

    const moved = path.join(root, 'ads', 'b', 'main.jpg');
    fs.mkdirSync(path.dirname(moved), { recursive: true });
    fs.renameSync(src, moved);
    const afterMove = await getThumbnail(root, moved, 320);
    expect(afterMove.path).not.toBe(touched.path);
    expect(afterMove.path).not.toBe(first.path);

    const otherWidth = await getThumbnail(root, moved, 160);
    expect(otherWidth.path).not.toBe(afterMove.path);
  });

  it('deleted cache → thumbnail regenerated', async () => {
    const src = path.join(root, 'ads', 'a', 'main.jpg');
    await writeJpeg(src);
    const first = await getThumbnail(root, src, 320);
    fs.rmSync(thumbCacheDir(root), { recursive: true, force: true });
    const again = await getThumbnail(root, src, 320);
    expect(again.path).toBe(first.path);
    expect(fs.existsSync(again.path)).toBe(true);
  });

  it('touches a cache hit older than a day, not a fresh one', async () => {
    const src = path.join(root, 'ads', 'a', 'main.jpg');
    await writeJpeg(src);
    const first = await getThumbnail(root, src, 320);
    const old = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000);
    fs.utimesSync(first.path, old, old);
    await getThumbnail(root, src, 320);
    expect(Date.now() - fs.statSync(first.path).mtimeMs).toBeLessThan(60_000);
  });

  it('gif returns original', async () => {
    const src = path.join(root, 'ads', 'a', 'anim.gif');
    fs.mkdirSync(path.dirname(src), { recursive: true });
    fs.writeFileSync(src, 'GIF89a');
    const thumb = await getThumbnail(root, src, 320);
    expect(thumb).toEqual({ path: src, mime: 'image/gif' });
    expect(fs.existsSync(thumbCacheDir(root))).toBe(false);
  });

  it('corrupt source falls back to original', async () => {
    const src = path.join(root, 'ads', 'a', 'broken.jpg');
    fs.mkdirSync(path.dirname(src), { recursive: true });
    fs.writeFileSync(src, 'not an image');
    const thumb = await getThumbnail(root, src, 320);
    expect(thumb.path).toBe(src);
    expect(listDir(thumbCacheDir(root)).filter((f) => f.endsWith('.tmp'))).toEqual([]);
  });

  it('missing source falls back to original path', async () => {
    const src = path.join(root, 'ads', 'a', 'gone.jpg');
    const thumb = await getThumbnail(root, src, 320);
    expect(thumb.path).toBe(src);
  });

  it('two workspaces never share a cache file', async () => {
    const wsA = path.join(root, 'users', 'a');
    const wsB = path.join(root, 'users', 'b');
    const srcA = path.join(wsA, 'ads', 'x', 'main.jpg');
    const srcB = path.join(wsB, 'ads', 'x', 'main.jpg');
    await writeJpeg(srcA);
    await writeJpeg(srcB);
    const a = await getThumbnail(wsA, srcA, 320);
    const b = await getThumbnail(wsB, srcB, 320);
    expect(a.path.startsWith(thumbCacheDir(wsA))).toBe(true);
    expect(b.path.startsWith(thumbCacheDir(wsB))).toBe(true);
    expect(a.path).not.toBe(b.path);
  });

  it('ad folder unchanged after thumbnail generation', async () => {
    const src = path.join(root, 'ads', 'a', 'main.jpg');
    await writeJpeg(src);
    const adDir = path.dirname(src);
    const before = listDir(adDir);
    await getThumbnail(root, src, 640);
    expect(listDir(adDir)).toEqual(before);
  });
});
