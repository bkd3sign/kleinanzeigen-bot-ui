import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

const mocks = vi.hoisted(() => ({ markNormalized: vi.fn((f: File) => f) }));
vi.mock('@/lib/images/normalize-client', () => ({
  UPLOAD_MAX_EDGE: 2048,
  UPLOAD_JPEG_QUALITY: 0.85,
}));
vi.mock('@/lib/images/normalized-mark', () => ({ markNormalized: mocks.markNormalized }));

import { useCamera, type UseCamera } from '../useCamera';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let root: Root;
let host: HTMLElement;
let latest: UseCamera;
let getUserMedia: ReturnType<typeof vi.fn>;
interface FakeTrack { stop: ReturnType<typeof vi.fn>; addEventListener: ReturnType<typeof vi.fn>; end: () => void }
const fakeTrack = (): FakeTrack => {
  const listeners: (() => void)[] = [];
  return {
    stop: vi.fn(),
    addEventListener: vi.fn((_type: string, fn: () => void) => { listeners.push(fn); }),
    end: () => listeners.forEach((fn) => fn()),
  };
};
let tracks: FakeTrack[];

function Probe({ active }: { active: boolean }) {
  latest = useCamera(active);
  return <video ref={latest.videoRef} />;
}

const render = (active: boolean) => act(async () => { root.render(<Probe active={active} />); });

beforeEach(() => {
  tracks = [];
  getUserMedia = vi.fn(async () => {
    const track = fakeTrack();
    tracks.push(track);
    return { getTracks: () => [track] };
  });
  Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia }, configurable: true });
  HTMLMediaElement.prototype.play = vi.fn(async () => undefined);
  host = document.createElement('div');
  root = createRoot(host);
  mocks.markNormalized.mockClear();
});

afterEach(async () => {
  await act(async () => { root.unmount(); });
  Reflect.deleteProperty(navigator, 'mediaDevices');
});

describe('useCamera', () => {
  it('starts the back camera at 2048×1536 without audio and goes live', async () => {
    await render(true);
    expect(getUserMedia).toHaveBeenCalledWith({
      video: { facingMode: 'environment', width: { ideal: 2048 }, height: { ideal: 1536 } },
      audio: false,
    });
    expect(latest.state).toBe('live');
    expect(latest.facing).toBe('environment');
  });

  it('stays idle and asks for nothing while inactive', async () => {
    await render(false);
    expect(getUserMedia).not.toHaveBeenCalled();
    expect(latest.state).toBe('idle');
  });

  it('stops all tracks when inactive', async () => {
    await render(true);
    await render(false);
    expect(tracks[0].stop).toHaveBeenCalledTimes(1);
    expect(latest.state).toBe('idle');
  });

  it('stops tracks on unmount', async () => {
    await render(true);
    await act(async () => { root.unmount(); });
    expect(tracks[0].stop).toHaveBeenCalledTimes(1);
    root = createRoot(host);
  });

  it('denied permission → state denied', async () => {
    getUserMedia.mockRejectedValueOnce(new DOMException('no', 'NotAllowedError'));
    await render(true);
    expect(latest.state).toBe('denied');
  });

  it('no camera device → state unsupported', async () => {
    getUserMedia.mockRejectedValueOnce(new DOMException('none', 'NotFoundError'));
    await render(true);
    expect(latest.state).toBe('unsupported');
  });

  it('no getUserMedia → state unsupported', async () => {
    Reflect.deleteProperty(navigator, 'mediaDevices');
    await render(true);
    expect(latest.state).toBe('unsupported');
  });

  it('a stream that arrives after deactivation is stopped at once', async () => {
    let resolve!: (s: unknown) => void;
    const track = fakeTrack();
    getUserMedia.mockReturnValueOnce(new Promise((r) => { resolve = r; }));
    await render(true);
    await render(false);
    await act(async () => { resolve({ getTracks: () => [track] }); });
    expect(track.stop).toHaveBeenCalledTimes(1);
  });

  it('an ended track (permission revoked, camera taken) leaves live', async () => {
    await render(true);
    expect(latest.state).toBe('live');
    await act(async () => { tracks[0].end(); });
    expect(latest.state).toBe('denied');
  });

  it('flip restarts the stream with the other facingMode and stops the old one', async () => {
    await render(true);
    await act(async () => { latest.flip(); });
    expect(tracks[0].stop).toHaveBeenCalledTimes(1);
    expect(getUserMedia).toHaveBeenLastCalledWith(expect.objectContaining({ video: expect.objectContaining({ facingMode: 'user' }) }));
    expect(latest.facing).toBe('user');
    expect(latest.state).toBe('live');
  });

  describe('capture', () => {
    const fakeCanvas = () => {
      const ctx = { drawImage: vi.fn() };
      const canvas = {
        width: 0, height: 0,
        getContext: () => ctx,
        toBlob: vi.fn((cb: (b: Blob | null) => void) => cb(new Blob(['jpeg'], { type: 'image/jpeg' }))),
      };
      return { canvas, ctx };
    };
    const useFakeCanvas = (canvas: object) => vi.spyOn(document, 'createElement').mockImplementation(
      ((tag: string) => (tag === 'canvas' ? canvas : document.createElementNS('http://www.w3.org/1999/xhtml', tag))) as typeof document.createElement,
    );
    const sizeVideo = (width: number, height: number) => {
      const video = latest.videoRef.current!;
      Object.defineProperty(video, 'videoWidth', { value: width, configurable: true });
      Object.defineProperty(video, 'videoHeight', { value: height, configurable: true });
      return video;
    };

    it('capture returns jpeg File named foto-<timestamp>.jpg, scaled to UPLOAD_MAX_EDGE', async () => {
      await render(true);
      const video = sizeVideo(4096, 3072);
      const { canvas, ctx } = fakeCanvas();
      const create = useFakeCanvas(canvas);
      const file = await latest.capture();
      create.mockRestore();

      expect(file.name).toMatch(/^foto-\d+\.jpg$/);
      expect(file.type).toBe('image/jpeg');
      expect(ctx.drawImage).toHaveBeenCalledWith(video, 0, 0, 2048, 1536);
      expect(canvas.toBlob).toHaveBeenCalledWith(expect.any(Function), 'image/jpeg', 0.85);
      expect(mocks.markNormalized).toHaveBeenCalledWith(file);
      // the canvas backing store is freed
      expect(canvas.width).toBe(0);
    });

    it('two shots never share a name', async () => {
      await render(true);
      sizeVideo(800, 600);
      const create = useFakeCanvas(fakeCanvas().canvas);
      const a = await latest.capture();
      const b = await latest.capture();
      create.mockRestore();
      expect(a.name).not.toBe(b.name);
    });

    it('capture before the first frame rejects', async () => {
      await render(true);
      await expect(latest.capture()).rejects.toThrow('Kamera ist noch nicht bereit');
    });
  });
});
