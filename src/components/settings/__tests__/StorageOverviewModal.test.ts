import { describe, it, expect } from 'vitest';
import { filesText } from '../StorageOverviewModal';

describe('filesText', () => {
  it('names the parts of an ad category with German plurals', () => {
    expect(filesText({ bytes: 1, files: 214, folders: [], parts: { ads: 10, images: 392 } })).toBe('214 Dateien · 10 Anzeigen · 392 Bilder');
    expect(filesText({ bytes: 1, files: 2, folders: [], parts: { ads: 1, images: 1 } })).toBe('2 Dateien · 1 Anzeige · 1 Bild');
    expect(filesText({ bytes: 1, files: 1, folders: [], parts: { ads: 0, images: 0 } })).toBe('1 Datei · 0 Anzeigen · 0 Bilder');
    expect(filesText({ bytes: 1, files: 1_234, folders: [], parts: { ads: 1_000, images: 200 } })).toBe('1.234 Dateien · 1.000 Anzeigen · 200 Bilder');
  });

  it('shows only the file count where a category has no parts', () => {
    expect(filesText({ bytes: 1, files: 5, folders: [] })).toBe('5 Dateien');
  });
});
