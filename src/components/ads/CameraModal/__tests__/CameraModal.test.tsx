import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { CameraState } from '@/hooks/useCamera';

const mocks = vi.hoisted(() => ({
  toast: vi.fn(),
  state: 'live' as string,
  capture: vi.fn(),
  flip: vi.fn(),
  normalizeImageForUpload: vi.fn(),
  makeThumbnail: vi.fn(async () => 'blob:thumb'),
  showConfirm: vi.fn(),
}));

vi.mock('@/components/ui', async () => {
  const { Modal } = await import('@/components/ui/Modal/Modal');
  const { TileRemoveButton } = await import('@/components/ui/TileRemoveButton/TileRemoveButton');
  const { UiIcon } = await import('@/components/ui/UiIcon/UiIcon');
  return {
    Modal,
    TileRemoveButton,
    UiIcon,
    Button: ({ children, ...rest }: React.ButtonHTMLAttributes<HTMLButtonElement>) => <button type="button" {...rest}>{children}</button>,
    Spinner: () => <span data-testid="spinner" />,
    useToast: () => ({ toast: mocks.toast }),
    showConfirm: mocks.showConfirm,
  };
});
vi.mock('@/hooks/useCamera', () => ({
  useCamera: () => ({ videoRef: { current: null }, state: mocks.state as CameraState, facing: 'environment', flip: mocks.flip, capture: mocks.capture }),
}));
vi.mock('@/lib/images/normalize-client', () => ({
  makeThumbnail: mocks.makeThumbnail,
  normalizeImageForUpload: mocks.normalizeImageForUpload,
}));

import { CameraModal } from '../CameraModal';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let root: Root;
let host: HTMLElement;
let onDone = vi.fn<(files: File[]) => void>();
let onClose = vi.fn<() => void>();

const shot = (n: number) => new File([`s${n}`], `foto-${n}.jpg`, { type: 'image/jpeg' });
const byLabel = (label: string) => document.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!;
const byText = (text: string) => [...document.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.startsWith(text))!;
const render = () => act(async () => { root.render(<CameraModal open onClose={onClose} onDone={onDone} />); });
const click = (el: HTMLElement) => act(async () => { el.click(); });

beforeEach(() => {
  mocks.state = 'live';
  mocks.toast.mockReset();
  mocks.capture.mockReset();
  mocks.normalizeImageForUpload.mockReset();
  URL.revokeObjectURL = vi.fn();
  onDone = vi.fn<(files: File[]) => void>();
  onClose = vi.fn<() => void>();
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => { root.unmount(); });
  host.remove();
});

describe('CameraModal', () => {
  it('Fertig passes all shots', async () => {
    mocks.capture.mockResolvedValueOnce(shot(1)).mockResolvedValueOnce(shot(2));
    await render();
    expect(byText('Fertig').disabled).toBe(true);
    await click(byLabel('Foto aufnehmen'));
    await click(byLabel('Foto aufnehmen'));
    expect(byText('Fertig (2)').disabled).toBe(false);
    await click(byText('Fertig (2)'));
    expect(onDone).toHaveBeenCalledWith([expect.objectContaining({ name: 'foto-1.jpg' }), expect.objectContaining({ name: 'foto-2.jpg' })]);
    expect(onClose).toHaveBeenCalled();
  });

  it('remove drops a shot', async () => {
    mocks.capture.mockResolvedValueOnce(shot(1)).mockResolvedValueOnce(shot(2));
    await render();
    await click(byLabel('Foto aufnehmen'));
    await click(byLabel('Foto aufnehmen'));
    await click(byLabel('Foto 1 entfernen'));
    await click(byText('Fertig (1)'));
    expect(onDone).toHaveBeenCalledWith([expect.objectContaining({ name: 'foto-2.jpg' })]);
  });

  it('the shutter keeps the focus after a shot (no jump to ×), so Enter, Enter takes two photos and never opens the discard question', async () => {
    mocks.capture.mockResolvedValueOnce(shot(1)).mockResolvedValueOnce(shot(2));
    await render();
    const shutter = byLabel('Foto aufnehmen');
    shutter.focus();
    await click(shutter);
    expect(document.activeElement).toBe(shutter);
    await click(shutter);
    expect(document.activeElement).toBe(shutter);
    expect(byText('Fertig (2)')).toBeTruthy();
    expect(mocks.showConfirm).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('thumbnails come from makeThumbnail, never the full image', async () => {
    mocks.capture.mockResolvedValueOnce(shot(1));
    await render();
    await click(byLabel('Foto aufnehmen'));
    expect(mocks.makeThumbnail).toHaveBeenCalledWith(expect.objectContaining({ name: 'foto-1.jpg' }), 128);
  });

  it('removing a shot builds no new previews and frees only the removed one', async () => {
    mocks.makeThumbnail.mockClear();
    mocks.capture.mockResolvedValueOnce(shot(1)).mockResolvedValueOnce(shot(2)).mockResolvedValueOnce(shot(3));
    await render();
    for (let n = 0; n < 3; n++) await click(byLabel('Foto aufnehmen'));
    expect(mocks.makeThumbnail).toHaveBeenCalledTimes(3);
    const imgsBefore = [...document.querySelectorAll('img')];
    expect(imgsBefore).toHaveLength(3);

    await click(byLabel('Foto 1 entfernen'));
    expect(mocks.makeThumbnail).toHaveBeenCalledTimes(3);
    expect(URL.revokeObjectURL).toHaveBeenCalledTimes(1);
    // The other two tiles are the same elements as before: not remounted, not decoded again.
    const imgsAfter = [...document.querySelectorAll('img')];
    expect(imgsAfter).toHaveLength(2);
    expect(imgsAfter[0]).toBe(imgsBefore[1]);
    expect(imgsAfter[1]).toBe(imgsBefore[2]);
  });

  it('closing the dialog frees every preview', async () => {
    mocks.capture.mockResolvedValueOnce(shot(1)).mockResolvedValueOnce(shot(2));
    await render();
    await click(byLabel('Foto aufnehmen'));
    await click(byLabel('Foto aufnehmen'));
    await act(async () => { root.render(<CameraModal open={false} onClose={onClose} onDone={onDone} />); });
    expect(URL.revokeObjectURL).toHaveBeenCalledTimes(2);
  });

  it('a failed capture is reported and adds nothing', async () => {
    mocks.capture.mockRejectedValueOnce(new Error('Kamera ist noch nicht bereit'));
    await render();
    await click(byLabel('Foto aufnehmen'));
    expect(mocks.toast).toHaveBeenCalledWith('error', 'Kamera ist noch nicht bereit');
    expect(byText('Fertig (0)').disabled).toBe(true);
  });

  it('flip asks the camera hook to switch', async () => {
    await render();
    await click(byLabel('Kamera wechseln'));
    expect(mocks.flip).toHaveBeenCalledTimes(1);
  });

  it('falls back to file input when denied', async () => {
    mocks.state = 'denied';
    mocks.normalizeImageForUpload.mockImplementation(async (f: File) => ({ file: new File([f], 'kamera.jpg', { type: 'image/jpeg' }) }));
    await render();
    expect(byLabel('Foto aufnehmen')).toBeNull();
    expect(document.body.textContent).toContain('Der Zugriff auf die Kamera ist nicht erlaubt');
    const input = document.querySelector<HTMLInputElement>('[data-testid="camera-fallback-input"]')!;
    expect(input.getAttribute('capture')).toBe('environment');
    expect(input.accept).toBe('image/*');
    const clicked = vi.spyOn(input, 'click');
    await click(byText('Kamera-App öffnen'));
    expect(clicked).toHaveBeenCalled();

    Object.defineProperty(input, 'files', { value: [new File(['x'], 'IMG_9.heic', { type: 'image/heic' })], configurable: true });
    await act(async () => { input.dispatchEvent(new Event('change', { bubbles: true })); });
    await act(async () => { await Promise.resolve(); });
    expect(mocks.normalizeImageForUpload).toHaveBeenCalledTimes(1);
    expect(byText('Fertig (1)').disabled).toBe(false);
  });

  it('unsupported browsers get the same fallback with their own text', async () => {
    mocks.state = 'unsupported';
    await render();
    expect(document.body.textContent).toContain('keine Kamera verfügbar');
    expect(byText('Kamera-App öffnen')).toBeTruthy();
  });

  it('an undecodable camera-app photo is reported, not added', async () => {
    mocks.state = 'denied';
    mocks.normalizeImageForUpload.mockResolvedValue({ error: 'Format HEIC kann dieses Gerät nicht umwandeln – bitte als JPG teilen' });
    await render();
    const input = document.querySelector<HTMLInputElement>('[data-testid="camera-fallback-input"]')!;
    Object.defineProperty(input, 'files', { value: [new File(['x'], 'a.heic', { type: 'image/heic' })], configurable: true });
    await act(async () => { input.dispatchEvent(new Event('change', { bubbles: true })); });
    await act(async () => { await Promise.resolve(); });
    expect(mocks.toast).toHaveBeenCalledWith('error', expect.stringContaining('a.heic'));
    expect(byText('Fertig (0)').disabled).toBe(true);
  });
});

describe('CameraModal closing with unsent shots', () => {
  beforeEach(() => { mocks.showConfirm.mockReset(); });
  const takeOne = async () => {
    mocks.capture.mockResolvedValueOnce(shot(1));
    await render();
    await click(byLabel('Foto aufnehmen'));
  };

  it('asks before dropping shots; „Weiter aufnehmen“ keeps the dialog', async () => {
    mocks.showConfirm.mockResolvedValueOnce(false);
    await takeOne();
    await click(byText('Abbrechen'));
    expect(mocks.showConfirm).toHaveBeenCalledWith('Fotos verwerfen?', expect.stringContaining('noch nicht übernommen'), 'Verwerfen', 'Weiter aufnehmen', undefined, 'dangerSolid');
    expect(onClose).not.toHaveBeenCalled();
  });

  it('„Verwerfen“ closes', async () => {
    mocks.showConfirm.mockResolvedValueOnce(true);
    await takeOne();
    await click(byText('Abbrechen'));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('closes without a question when nothing was taken', async () => {
    await render();
    await click(byText('Abbrechen'));
    expect(mocks.showConfirm).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('Escape while the question is open asks only once', async () => {
    mocks.showConfirm.mockReturnValue(new Promise(() => undefined));
    await takeOne();
    await act(async () => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); });
    await act(async () => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); });
    expect(mocks.showConfirm).toHaveBeenCalledTimes(1);
  });
});
