import { describe, expect, it } from 'vitest';
import { sourceLabel, tokenizeLogMessage } from '../logLine';

const kinds = (s: string) => tokenizeLogMessage(s).filter((t) => t.kind !== 'text').map((t) => [t.kind, t.text]);

describe('tokenizeLogMessage', () => {
  it('keeps the text intact when joined back', () => {
    const msg = 'Lade https://www.kleinanzeigen.de/s-anzeige/123 nach ads/foo/ad.yaml in 3.2 s';
    expect(tokenizeLogMessage(msg).map((t) => t.text).join('')).toBe(msg);
  });

  it('marks URLs, file paths, quoted text, tags and numbers', () => {
    expect(kinds('[Kompatibilität] Anzeige „Fahrrad“ (ID 3514652963) aus ads/rad/ad.yaml: https://x.de/a?b=1 in 250 ms')).toEqual([
      ['tag', '[Kompatibilität]'],
      ['quote', '„Fahrrad“'],
      ['number', '3514652963'],
      ['path', 'ads/rad/ad.yaml'],
      ['url', 'https://x.de/a?b=1'],
      ['number', '250 ms'],
    ]);
  });

  it('returns one text token for plain text', () => {
    expect(tokenizeLogMessage('Fertig')).toEqual([{ kind: 'text', text: 'Fertig' }]);
  });
});

describe('sourceLabel', () => {
  const names = { 'owner@example.invalid': 'Olga Owner' };
  it('shows the display name instead of the workspace e-mail', () => {
    expect(sourceLabel('owner@example.invalid', names)).toBe('Olga Owner');
    expect(sourceLabel('job:owner@example.invalid:publish --ads=due', names)).toBe('Olga Owner · publish --ads=due');
  });
  it('keeps unknown sources as they are', () => {
    expect(sourceLabel('other@example.invalid', names)).toBe('other@example.invalid');
    expect(sourceLabel('job:x@y.de:download --ads=new', names)).toBe('x@y.de · download --ads=new');
  });
});
