import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import manifest from '../manifest';

const m = manifest();
const publicFile = (src: string) => path.join(process.cwd(), 'public', src);

describe('web app manifest', () => {
  it('identifies the installed app', () => {
    expect(m.id).toBe('/');
    expect(m.name).toBe('Kleinanzeigen Bot UI');
    expect(m.short_name).toBe('Kleinanzeigen Bot UI');
    expect(m.lang).toBe('de');
    expect(m.description?.length).toBeGreaterThan(0);
  });

  it('opens standalone on the ad list and reuses an open window', () => {
    expect(m.display).toBe('standalone');
    expect(m.start_url).toBe('/ads');
    expect(m.scope).toBe('/');
    expect(m.launch_handler).toEqual({ client_mode: ['navigate-existing', 'auto'] });
  });

  it('uses the dark theme background from tokens.css', () => {
    const tokens = readFileSync('src/styles/tokens.css', 'utf8');
    const dark = /--bg-primary:\s*(#[0-9a-f]{6})/i.exec(tokens)?.[1];
    expect(m.background_color).toBe(dark);
    expect(m.theme_color).toBe(dark);
  });

  it('lists 192, 512 and a maskable icon that exist on disk', () => {
    const icons = m.icons ?? [];
    expect(icons.map((i) => i.sizes)).toEqual(expect.arrayContaining(['192x192', '512x512']));
    expect(icons.filter((i) => i.purpose === 'maskable')).toHaveLength(1);
    for (const icon of icons) expect(existsSync(publicFile(icon.src)), icon.src).toBe(true);
  });

  it('has narrow and wide install screenshots that exist on disk', () => {
    const shots = m.screenshots ?? [];
    expect(shots.filter((s) => s.form_factor === 'narrow').length).toBeGreaterThanOrEqual(1);
    expect(shots.filter((s) => s.form_factor === 'wide').length).toBeGreaterThanOrEqual(1);
    for (const shot of shots) expect(existsSync(publicFile(shot.src)), shot.src).toBe(true);
  });

  it('offers the three shortcuts', () => {
    expect(m.shortcuts?.map((s) => s.url)).toEqual(['/ads/new', '/messages', '/jobs']);
    expect(m.shortcuts?.map((s) => s.name)).toEqual(['Neue Anzeige', 'Nachrichten', 'Jobs']);
  });

  it('declares the share target (text, link and photos)', () => {
    expect(m.share_target).toEqual({
      action: '/share-target',
      method: 'POST',
      enctype: 'multipart/form-data',
      params: { title: 'title', text: 'text', url: 'url', files: [{ name: 'images', accept: ['image/*'] }] },
    });
  });
});
