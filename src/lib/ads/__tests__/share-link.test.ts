import { describe, it, expect, vi, afterEach } from 'vitest';
import { shareAdLink } from '../share-link';

const URL_ = 'https://www.kleinanzeigen.de/s-anzeige/fahrrad/123-217-1';

afterEach(() => {
  Reflect.deleteProperty(navigator, 'share');
  Reflect.deleteProperty(navigator, 'clipboard');
});

describe('shareAdLink', () => {
  it('uses the share sheet where there is one', async () => {
    const share = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'share', { value: share, configurable: true });
    const notify = vi.fn();
    await shareAdLink(URL_, notify);
    expect(share).toHaveBeenCalledWith({ url: URL_ });
    expect(notify).not.toHaveBeenCalled();
  });

  it('a dismissed share sheet is not an error and copies nothing', async () => {
    Object.defineProperty(navigator, 'share', { value: vi.fn(async () => { throw new DOMException('closed', 'AbortError'); }), configurable: true });
    const writeText = vi.fn();
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    const notify = vi.fn();
    await shareAdLink(URL_, notify);
    expect(writeText).not.toHaveBeenCalled();
    expect(notify).not.toHaveBeenCalled();
  });

  it('falls back to the clipboard with the toast „Link kopiert“', async () => {
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    const notify = vi.fn();
    await shareAdLink(URL_, notify);
    expect(writeText).toHaveBeenCalledWith(URL_);
    expect(notify).toHaveBeenCalledWith('success', 'Link kopiert');
  });

  it('a broken share sheet also falls back to the clipboard', async () => {
    Object.defineProperty(navigator, 'share', { value: vi.fn(async () => { throw new TypeError('bad'); }), configurable: true });
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    const notify = vi.fn();
    await shareAdLink(URL_, notify);
    expect(notify).toHaveBeenCalledWith('success', 'Link kopiert');
  });

  it('reports when nothing works and still shows the link', async () => {
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: vi.fn(async () => { throw new Error('denied'); }) }, configurable: true });
    const notify = vi.fn();
    await shareAdLink(URL_, notify);
    expect(notify).toHaveBeenCalledWith('error', `Link konnte nicht kopiert werden – Link: ${URL_}`);
  });

  describe('plain HTTP (no secure context)', () => {
    afterEach(() => {
      Reflect.deleteProperty(window, 'isSecureContext');
      Reflect.deleteProperty(document, 'execCommand');
    });
    const insecure = () => Object.defineProperty(window, 'isSecureContext', { value: false, configurable: true });

    it('says why and shows the link instead of a bare „could not copy“', async () => {
      insecure();
      const notify = vi.fn();
      await shareAdLink(URL_, notify);
      expect(notify).toHaveBeenCalledWith('error', `Teilen geht nur über HTTPS – Link: ${URL_}`);
    });

    it('copies through the textarea fallback when the browser allows it', async () => {
      insecure();
      const execCommand = vi.fn(() => true);
      Object.defineProperty(document, 'execCommand', { value: execCommand, configurable: true });
      const writeText = vi.fn();
      Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
      const notify = vi.fn();
      await shareAdLink(URL_, notify);
      expect(execCommand).toHaveBeenCalledWith('copy');
      expect(writeText).not.toHaveBeenCalled();
      expect(notify).toHaveBeenCalledWith('success', 'Link kopiert');
      expect(document.querySelector('textarea')).toBeNull();
    });
  });
});
