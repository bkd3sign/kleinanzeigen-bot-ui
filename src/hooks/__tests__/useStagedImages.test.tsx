import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

const mocks = vi.hoisted(() => ({ toast: vi.fn(), normalizeImages: vi.fn() }));

vi.mock('@/components/ui', () => ({ useToast: () => ({ toast: mocks.toast }) }));
vi.mock('@/lib/images/normalize-client', () => ({ normalizeImages: mocks.normalizeImages }));
vi.mock('@/lib/images/resize-client', () => ({ resizeImagesForAi: vi.fn() }));

import { useStagedImages, type UseStagedImages } from '../useStagedImages';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let root: Root;
let host: HTMLElement;
let hook: UseStagedImages;

function Harness() {
  hook = useStagedImages();
  return null;
}

const makeFile = (name: string, type = 'image/jpeg') => new File([new Uint8Array(8)], name, { type });
const flush = () => act(async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); });

beforeEach(async () => {
  mocks.toast.mockReset();
  mocks.normalizeImages.mockReset();
  URL.createObjectURL = vi.fn(() => 'blob:x');
  URL.revokeObjectURL = vi.fn();
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => { root.render(<Harness />); });
});

afterEach(async () => {
  await act(async () => { root.unmount(); });
  host.remove();
});

describe('useStagedImages.addFiles', () => {
  it('serializes batches: a second add never decodes beside the first', async () => {
    let inFlight = 0;
    let maxInFlight = 0;
    mocks.normalizeImages.mockImplementation(async (files: File[]) => {
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await Promise.resolve();
      await Promise.resolve();
      inFlight--;
      return { files, errors: [] };
    });
    await act(async () => {
      void hook.addFiles([makeFile('a.jpg')]);
      void hook.addFiles([makeFile('b.jpg')]);
    });
    await flush();
    expect(mocks.normalizeImages).toHaveBeenCalledTimes(2);
    expect(maxInFlight).toBe(1);
    expect(hook.stagedFiles.map((f) => f.name)).toEqual(['a.jpg', 'b.jpg']);
  });

  it('the cap counts the previous queued batch', async () => {
    mocks.normalizeImages.mockImplementation(async (files: File[]) => ({ files, errors: [] }));
    const first = Array.from({ length: 19 }, (_, i) => makeFile(`a${i}.jpg`));
    await act(async () => {
      void hook.addFiles(first);
      void hook.addFiles([makeFile('x.jpg'), makeFile('y.jpg')]);
    });
    await flush();
    expect(hook.stagedFiles).toHaveLength(20);
    expect(mocks.toast).toHaveBeenCalledWith('error', 'Maximal 20 Bilder pro Anzeige.');
  });

  it('exposes progress while normalizing and clears it afterwards', async () => {
    let finish: (v: { files: File[]; errors: string[] }) => void = () => undefined;
    mocks.normalizeImages.mockImplementation((files: File[], onProgress: (d: number, t: number) => void) => {
      onProgress(1, files.length);
      return new Promise((resolve) => { finish = resolve; });
    });
    await act(async () => { void hook.addFiles([makeFile('a.heic', 'image/heic'), makeFile('b.heic', 'image/heic')]); });
    await flush();
    expect(hook.preparing).toEqual({ done: 1, total: 2 });
    await act(async () => { finish({ files: [makeFile('a.jpg')], errors: [] }); });
    await flush();
    expect(hook.preparing).toBeNull();
    expect(hook.stagedFiles.map((f) => f.name)).toEqual(['a.jpg']);
  });

  it('names stay unique across batches and against sent files', async () => {
    // photo.png and photo.jpg both normalize to photo.jpg, in different batches.
    mocks.normalizeImages.mockImplementation(async () => ({ files: [makeFile('photo.jpg')], errors: [] }));
    await act(async () => { void hook.addFiles([makeFile('photo.png', 'image/png')]); });
    await flush();
    await act(async () => { void hook.addFiles([makeFile('photo.jpg')]); });
    await flush();
    expect(hook.stagedFiles.map((f) => f.name)).toEqual(['photo.jpg', 'photo_2.jpg']);

    await act(async () => { hook.markSent(hook.stagedFiles); hook.clearStaged(); });
    await act(async () => { void hook.addFiles([makeFile('photo.jpg')]); });
    await flush();
    expect(hook.stagedFiles.map((f) => f.name)).toEqual(['photo_3.jpg']);
  });
});
