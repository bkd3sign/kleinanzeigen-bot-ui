import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

const mocks = vi.hoisted(() => ({
  toast: vi.fn(),
  normalizeImages: vi.fn(),
  camera: null as null | { open: boolean; onDone: (files: File[]) => void },
}));

vi.mock('@/components/ui', async () => {
  const { TileRemoveButton } = await import('@/components/ui/TileRemoveButton/TileRemoveButton');
  const { FieldLabel } = await import('@/components/ui/FieldLabel/FieldLabel');
  return {
    FieldLabel,
    Button: ({ children, variant: _variant, size: _size, ...rest }: React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: string; size?: string }) => <button {...rest}>{children}</button>,
    ImagePreview: () => null,
    Spinner: () => <span data-testid="spinner" />,
    TileRemoveButton,
    UiIcon: () => <svg />,
    useToast: () => ({ toast: mocks.toast }),
  };
});
vi.mock('@/lib/api/client', () => ({ api: { upload: vi.fn(), delete: vi.fn() } }));
vi.mock('@/lib/images/normalize-client', () => ({ normalizeImages: mocks.normalizeImages }));
vi.mock('@/components/ads/CameraModal/CameraModal', () => ({
  CameraModal: (p: { open: boolean; onDone: (files: File[]) => void }) => { mocks.camera = p; return null; },
}));

import { ImageGallery } from '../ImageGallery';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let root: Root;
let host: HTMLElement;

const makeFile = (name: string, type: string) => new File([new Uint8Array(8)], name, { type });
const jpgOf = (f: File) => new File([f], f.name.replace(/\.[^.]+$/, '.jpg'), { type: 'image/jpeg' });

function pasteEvent(files: File[], text = '', html = ''): Event {
  const event = new Event('paste', { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'clipboardData', {
    value: { files, getData: (type: string) => (type === 'text/html' ? html : type === 'text/plain' ? text : '') },
  });
  return event;
}

async function renderGallery(props: Partial<React.ComponentProps<typeof ImageGallery>> = {}) {
  const onChange = vi.fn();
  const pendingFilesRef = { current: [] as File[] };
  await act(async () => {
    root.render(
      <form data-testid="form">
        <textarea aria-label="Beschreibung" />
        <ImageGallery images={[]} onChange={onChange} pendingFilesRef={pendingFilesRef} {...props} />
      </form>,
    );
  });
  return { onChange, pendingFilesRef };
}

async function pick(files: File[]) {
  const input = host.querySelector<HTMLInputElement>('input[type="file"]')!;
  Object.defineProperty(input, 'files', { value: files, configurable: true });
  await act(async () => { input.dispatchEvent(new Event('change', { bubbles: true })); });
}

const settle = () => act(async () => { await Promise.resolve(); await Promise.resolve(); });

beforeEach(() => {
  mocks.toast.mockReset();
  mocks.normalizeImages.mockReset();
  mocks.normalizeImages.mockImplementation(async (files: File[]) => ({ files: files.map(jpgOf), errors: [] }));
  URL.createObjectURL = vi.fn(() => 'blob:x');
  URL.revokeObjectURL = vi.fn();
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => { root.unmount(); });
  host.remove();
});

describe('ImageGallery add paths', () => {
  it('pasting an image adds it through normalizeImages', async () => {
    const { onChange, pendingFilesRef } = await renderGallery();
    const event = pasteEvent([makeFile('shot.heic', '')]);
    await act(async () => { host.querySelector('form')!.dispatchEvent(event); });
    await settle();
    expect(mocks.normalizeImages).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith(['shot.jpg']);
    expect(event.defaultPrevented).toBe(true);
    expect(pendingFilesRef.current.map((f) => f.name)).toEqual(['shot.jpg']);
  });

  it('pasting plain text does not touch the gallery', async () => {
    const { onChange } = await renderGallery();
    const event = pasteEvent([], 'hello');
    await act(async () => { host.querySelector('form')!.dispatchEvent(event); });
    await settle();
    expect(mocks.normalizeImages).not.toHaveBeenCalled();
    expect(onChange).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(false);
  });

  it('picker accepts HEIC and applies the cap after normalization', async () => {
    const existing = Array.from({ length: 19 }, (_, i) => `e${i}.jpg`);
    const { onChange } = await renderGallery({ images: existing });
    await pick([makeFile('a.HEIC', 'image/heic'), makeFile('b.webp', 'image/webp')]);
    await settle();
    expect(onChange).toHaveBeenCalledWith([...existing, 'a.jpg']);
    expect(mocks.toast).toHaveBeenCalledWith('error', 'Maximal 20 Bilder pro Anzeige.');
  });

  it('rejects non-images before normalizing and lists undecodable files in one toast', async () => {
    mocks.normalizeImages.mockResolvedValue({
      files: [makeFile('ok.jpg', 'image/jpeg')],
      errors: ['bad.heic: Format HEIC kann dieses Gerät nicht umwandeln – bitte als JPG teilen'],
    });
    const { onChange } = await renderGallery();
    await pick([makeFile('ok.png', 'image/png'), makeFile('bad.heic', 'image/heic'), makeFile('doc.pdf', 'application/pdf')]);
    await settle();
    expect(mocks.normalizeImages.mock.calls[0][0].map((f: File) => f.name)).toEqual(['ok.png', 'bad.heic']);
    expect(onChange).toHaveBeenCalledWith(['ok.jpg']);
    expect(mocks.toast).toHaveBeenCalledTimes(1);
    const message = mocks.toast.mock.calls[0][1] as string;
    expect(message).toContain('doc.pdf');
    expect(message).toContain('bad.heic');
  });

  it('initialFiles go through normalizeImages', async () => {
    const { onChange } = await renderGallery({ initialFiles: [makeFile('IMG_9.HEIC', 'image/heic')] });
    await settle();
    expect(mocks.normalizeImages).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith(['IMG_9.jpg']);
  });

  it('pasting text with an attached picture into a textarea keeps the text', async () => {
    const { onChange } = await renderGallery();
    const event = pasteEvent([makeFile('word.png', 'image/png')], 'Beschreibung aus Word');
    await act(async () => { host.querySelector('textarea')!.dispatchEvent(event); });
    await settle();
    expect(mocks.normalizeImages).not.toHaveBeenCalled();
    expect(onChange).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(false);
  });

  it('pasting a picture without text into a textarea adds it', async () => {
    const { onChange } = await renderGallery();
    const event = pasteEvent([makeFile('shot.png', 'image/png')]);
    await act(async () => { host.querySelector('textarea')!.dispatchEvent(event); });
    await settle();
    expect(onChange).toHaveBeenCalledWith(['shot.jpg']);
  });

  it('a browser-copied picture (image + html, no plain text) is added with the cursor in a text field', async () => {
    const { onChange } = await renderGallery();
    const event = pasteEvent([makeFile('image.png', 'image/png')], '', '<img src="https://example.test/a.png">');
    await act(async () => { host.querySelector('textarea')!.dispatchEvent(event); });
    await settle();
    expect(onChange).toHaveBeenCalledWith(['image.jpg']);
    expect(event.defaultPrevented).toBe(true);
  });

  it('a second batch waits for the first (initial files + picker never decode in parallel)', async () => {
    let inFlight = 0;
    let maxInFlight = 0;
    mocks.normalizeImages.mockImplementation(async (files: File[]) => {
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await Promise.resolve();
      await Promise.resolve();
      inFlight--;
      return { files: files.map(jpgOf), errors: [] };
    });
    const { onChange } = await renderGallery({ initialFiles: [makeFile('h1.heic', 'image/heic')] });
    await pick([makeFile('p1.heic', 'image/heic')]);
    await settle();
    await settle();
    await settle();
    expect(mocks.normalizeImages).toHaveBeenCalledTimes(2);
    expect(maxInFlight).toBe(1);
    // The test parent never feeds `images` back, so each batch reports its own file.
    expect(onChange.mock.calls.map((c) => c[0])).toEqual([['h1.jpg'], ['p1.jpg']]);
  });

  it('reports busy while photos are being prepared, then idle', async () => {
    let finish: (v: { files: File[]; errors: string[] }) => void = () => undefined;
    mocks.normalizeImages.mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
    const onBusyChange = vi.fn();
    await renderGallery({ onBusyChange });
    await pick([makeFile('a.jpg', 'image/jpeg')]);
    expect(onBusyChange).toHaveBeenCalledWith(true);
    expect(onBusyChange).not.toHaveBeenCalledWith(false);
    await act(async () => { finish({ files: [makeFile('a.jpg', 'image/jpeg')], errors: [] }); });
    await settle();
    expect(onBusyChange).toHaveBeenLastCalledWith(false);
  });

  it('hand-off files with colliding names get unique tiles', async () => {
    mocks.normalizeImages.mockResolvedValue({
      files: [makeFile('photo.jpg', 'image/jpeg'), makeFile('photo.jpg', 'image/jpeg')],
      errors: [],
    });
    const { onChange, pendingFilesRef } = await renderGallery({
      initialFiles: [makeFile('photo.png', 'image/png'), makeFile('photo.jpg', 'image/jpeg')],
    });
    await settle();
    expect(onChange).toHaveBeenCalledWith(['photo.jpg', 'photo_2.jpg']);
    expect(pendingFilesRef.current.map((f) => f.name)).toEqual(['photo.jpg', 'photo_2.jpg']);
  });

  it('shows the preparing progress while normalizing', async () => {
    let finish: (v: { files: File[]; errors: string[] }) => void = () => undefined;
    mocks.normalizeImages.mockImplementation((files: File[], onProgress: (d: number, t: number) => void) => {
      onProgress(0, files.length);
      return new Promise((resolve) => { finish = resolve; });
    });
    await renderGallery();
    await pick([makeFile('a.jpg', 'image/jpeg'), makeFile('b.jpg', 'image/jpeg')]);
    expect(host.textContent).toContain('Bilder werden vorbereitet (0/2)');
    await act(async () => { finish({ files: [], errors: [] }); });
    await settle();
    expect(host.textContent).toContain('Bilder hinzufügen');
  });
});

describe('ImageGallery tiles', () => {
  it('the × on a tile is a labelled remove button', async () => {
    await renderGallery({ images: ['a.jpg'] });
    const remove = host.querySelector<HTMLButtonElement>('button[title="Bild entfernen"]')!;
    expect(remove.getAttribute('aria-label')).toBe('Bild entfernen');
  });
});

describe('ImageGallery camera', () => {
  const cameraButton = () => [...host.querySelectorAll('button')].find((b) => b.textContent?.includes('Foto aufnehmen'));

  afterEach(() => {
    Reflect.deleteProperty(navigator, 'mediaDevices');
    Object.defineProperty(navigator, 'maxTouchPoints', { value: 0, configurable: true });
  });

  it('no camera button on a desktop without a camera', async () => {
    await renderGallery();
    expect(cameraButton()).toBeUndefined();
  });

  it('button shown when getUserMedia exists and opens the camera dialog', async () => {
    Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia: vi.fn() }, configurable: true });
    await renderGallery();
    expect(mocks.camera?.open).toBe(false);
    expect(cameraButton()!.classList.contains('touchTarget')).toBe(true);
    await act(async () => { cameraButton()!.click(); });
    expect(mocks.camera?.open).toBe(true);
  });

  it('Fertig hands the shots to the normal add path', async () => {
    Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia: vi.fn() }, configurable: true });
    const { onChange, pendingFilesRef } = await renderGallery();
    await act(async () => { mocks.camera!.onDone([makeFile('foto-1.jpg', 'image/jpeg'), makeFile('foto-2.jpg', 'image/jpeg')]); });
    await settle();
    expect(mocks.normalizeImages).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenLastCalledWith(['foto-1.jpg', 'foto-2.jpg']);
    expect(pendingFilesRef.current).toHaveLength(2);
  });

  it('a touch device without getUserMedia still reaches the system camera through the capture input', async () => {
    Object.defineProperty(navigator, 'maxTouchPoints', { value: 5, configurable: true });
    await renderGallery();
    const capture = host.querySelector<HTMLInputElement>('input[capture="environment"]')!;
    const clicked = vi.spyOn(capture, 'click');
    await act(async () => { cameraButton()!.click(); });
    expect(clicked).toHaveBeenCalled();
    expect(mocks.camera?.open).toBe(false);
  });
});

describe('ImageGallery move buttons', () => {
  const tileButtons = (label: string) => Array.from(host.querySelectorAll<HTMLButtonElement>(`button[aria-label="${label}"]`));

  it('move buttons reorder and announce the new position', async () => {
    const { onChange } = await renderGallery({ images: ['a.jpg', 'b.jpg', 'c.jpg'] });
    // Third tile: the only left button of the last tile is the second one in document order.
    await act(async () => { tileButtons('Nach links verschieben')[1].click(); });
    expect(onChange).toHaveBeenLastCalledWith(['a.jpg', 'c.jpg', 'b.jpg']);
    expect(host.querySelector('[aria-live="polite"][role="status"]')!.textContent).toBe('Bild 3 ist jetzt an Position 2');
  });

  it('first tile has no left button, last no right button', async () => {
    await renderGallery({ images: ['a.jpg', 'b.jpg', 'c.jpg'] });
    const tiles = Array.from(host.querySelectorAll<HTMLElement>('[data-reorder-index]'));
    expect(tiles).toHaveLength(3);
    expect(tiles[0].querySelector('button[aria-label="Nach links verschieben"]')).toBeNull();
    expect(tiles[0].querySelector('button[aria-label="Nach rechts verschieben"]')).not.toBeNull();
    expect(tiles[2].querySelector('button[aria-label="Nach rechts verschieben"]')).toBeNull();
    expect(tiles[2].querySelector('button[aria-label="Nach links verschieben"]')).not.toBeNull();
  });
});
