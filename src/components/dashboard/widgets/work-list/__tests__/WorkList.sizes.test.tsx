import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { WidgetSize } from '@/lib/dashboard/widget-types';

vi.mock('@/hooks/useAdStats', () => ({ useAdStats: () => ({ data: undefined }) }));
vi.mock('@/hooks/useMessages', () => ({ useResponderStatus: () => ({ data: undefined }) }));
vi.mock('@/hooks/useSchedules', () => ({ useSchedules: () => ({ data: undefined }) }));
vi.mock('next/link', () => ({ default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a> }));

import { WorkList } from '../WorkList';
import { ad } from '@/lib/dashboard/__tests__/fixtures';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

// Twelve orphaned ads: every one needs work. The first one also has two more problems.
const ads = Array.from({ length: 12 }, (_, i) => ad({
  file: `ads/${i}.yaml`, title: `Anzeige ${String(i).padStart(2, '0')}`, id: i + 1, is_orphaned: true,
  ...(i === 0 ? { images: 0, has_description: false } : {}),
}));

let root: Root;
let host: HTMLElement;
beforeEach(() => {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

const render = (size: WidgetSize, list = ads) => act(async () => { root.render(<WorkList ads={list} size={size} />); });
const rows = () => host.querySelectorAll('section li').length;
const button = () => [...host.querySelectorAll('button')].find((b) => /anzeigen/.test(b.textContent ?? ''));

describe('WorkList sizes', () => {
  it('s shows the 3 most urgent tasks folded', async () => {
    await render('s');
    expect(rows()).toBe(3);
    expect(button()?.textContent).toBe('Alle 12 anzeigen');
  });

  it('m shows 5 tasks folded', async () => {
    await render('m');
    expect(rows()).toBe(5);
    expect(button()?.textContent).toBe('Alle 12 anzeigen');
  });

  it('l shows 10 tasks folded', async () => {
    await render('l');
    expect(rows()).toBe(10);
    expect(button()?.textContent).toBe('Alle 12 anzeigen');
  });

  it('l unfolds to every task', async () => {
    await render('l');
    await act(async () => button()!.click());
    expect(rows()).toBe(12);
  });

  it('s shows only the title and the action chip per row, with all hints in the link title', async () => {
    await render('s');
    const first = host.querySelector('section li a') as HTMLElement;
    expect(first.textContent).toBe('Anzeige 00Prüfen');
    expect(first.getAttribute('title')).toContain('Keine Bilder: Die Anzeige hat kein Bild.');
    expect(first.getAttribute('title')).toContain('Keine Beschreibung: Die Anzeige hat keine Beschreibung.');
  });

  it('work-list s rows keep the icon tile', async () => {
    await render('s');
    const first = host.querySelector('section li a') as HTMLElement;
    expect(first.querySelector('[aria-hidden="true"] svg')).not.toBeNull();
    expect(first.children).toHaveLength(3);
  });

  it('m names the hints in one line without their details', async () => {
    await render('m');
    const first = host.querySelector('section li a') as HTMLElement;
    expect(first.textContent).toContain('Verwaist · Keine Bilder · Keine Beschreibung');
    expect(first.textContent).not.toContain('Die Anzeige hat kein Bild.');
  });

  it('l shows every hint of a row with its detail', async () => {
    await render('l');
    const first = host.querySelector('section li a') as HTMLElement;
    expect(first.textContent).toContain('Verwaist: Die Anzeige ist bei Kleinanzeigen nicht mehr online.');
    expect(first.textContent).toContain('Keine Bilder: Die Anzeige hat kein Bild.');
    expect(first.textContent).toContain('Keine Beschreibung: Die Anzeige hat keine Beschreibung.');
  });

  it.each<WidgetSize>(['s', 'm', 'l'])('%s renders the panel and shows no button for a short list', async (size) => {
    await render(size, ads.slice(0, 2));
    expect(host.querySelector('section')).not.toBeNull();
    expect(rows()).toBe(2);
    expect(button()).toBeUndefined();
  });
});
