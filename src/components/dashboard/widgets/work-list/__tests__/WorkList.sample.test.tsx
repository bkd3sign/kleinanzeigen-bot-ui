import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

const mocks = vi.hoisted(() => ({ schedules: undefined as unknown }));
vi.mock('@/hooks/useData', () => ({ useData: () => ({ data: undefined }) }));
vi.mock('@/hooks/useMessages', () => ({ useResponderStatus: () => ({ data: undefined }) }));
vi.mock('@/hooks/useSchedules', () => ({ useSchedules: () => ({ data: mocks.schedules }) }));
vi.mock('next/link', () => ({ default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a> }));

import { WorkList } from '../WorkList';
import type { AdListItem } from '@/types/ad';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let root: Root;
let host: HTMLElement;
beforeEach(() => {
  mocks.schedules = { schedules: [{ enabled: true, next_run: new Date(Date.now() + 3_600_000).toISOString() }] };
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

const render = (ads: AdListItem[], hasAds?: boolean) => act(async () => { root.render(<WorkList ads={ads} hasAds={hasAds} size="m" />); });

describe('WorkList without tasks', () => {
  it('draws the sample only for an account without any ad, and keeps the real schedule line live', async () => {
    await render([]);
    expect(host.textContent).toContain('Beispiel');
    expect(host.textContent).toContain('Noch keine Anzeigen');
    const link = [...host.querySelectorAll('a')].find((a) => a.textContent === 'Zeitpläne');
    expect(link).toBeDefined();
    expect(link!.closest('[inert], [aria-hidden="true"]')).toBeNull();
    expect(host.textContent).toContain('Nächste Automatisierung');
  });

  it('keeps „Nichts zu tun“ for an account with ads and nothing to do', async () => {
    // The account has ads, but none needs anything (they are not counted)
    await render([], true);
    expect(host.textContent).toContain('Nichts zu tun');
    expect(host.textContent).toContain('Alles erledigt');
    expect(host.textContent).not.toContain('Beispiel');
    expect(host.querySelector('[inert]')).toBeNull();
  });
});
