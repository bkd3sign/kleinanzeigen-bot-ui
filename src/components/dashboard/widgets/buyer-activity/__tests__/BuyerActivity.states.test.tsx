import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

const mocks = vi.hoisted(() => ({ query: {} as { data?: unknown; isLoading: boolean; isError: boolean } }));
vi.mock('@/hooks/useMessages', () => ({ useBuyerActivity: () => mocks.query }));

import { BuyerActivity } from '../BuyerActivity';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const answer = (state: 'ok' | 'waiting' | 'unavailable', receivedDates: string[] = []) => ({ state, receivedDates, total: receivedDates.length, capped: false, fetchedAt: '2026-12-18T10:00:00Z' });

let root: Root;
let host: HTMLElement;
beforeEach(() => {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => { root.unmount(); });
  host.remove();
});

const show = async (query: { data?: unknown; isLoading?: boolean; isError?: boolean }) => {
  mocks.query = { isLoading: false, isError: false, ...query };
  await act(async () => { root.render(<BuyerActivity />); });
};
const text = () => host.textContent ?? '';
const sampleBody = () => host.querySelector('[aria-hidden="true"][inert] [role="img"]');

describe('BuyerActivity states', () => {
  it('loading: a spinner, no sample, no message', async () => {
    await show({ isLoading: true });
    expect(text()).not.toContain('Beispiel');
    expect(host.querySelector('[role="status"]')).not.toBeNull();
  });

  it('no conversations: the sample with its own message', async () => {
    await show({ data: answer('ok') });
    expect(text()).toContain('Beispiel');
    expect(text()).toContain('Noch keine Käufer-Nachrichten');
    expect(sampleBody()).not.toBeNull();
    expect(text()).toContain('Meiste Anfragen:');
  });

  it('not readable: the sample under „nicht abrufbar“', async () => {
    await show({ data: answer('unavailable') });
    expect(text()).toContain('Beispiel');
    expect(text()).toContain('Käufer-Aktivität nicht abrufbar');
    expect(text()).toContain('Die Konversationen konnten gerade nicht gelesen werden.');
    expect(sampleBody()).not.toBeNull();
  });

  it('waiting for the browser: the sample under „Abgleich folgt“', async () => {
    await show({ data: answer('waiting') });
    expect(text()).toContain('Abgleich folgt');
    expect(text()).toContain('Sobald der Browser frei ist, liest die Karte deine Konversationen.');
    expect(sampleBody()).not.toBeNull();
  });

  it('failed read and no answer at all: the sample under „nicht abrufbar“, without a crash', async () => {
    await show({ isError: true });
    expect(text()).toContain('Käufer-Aktivität nicht abrufbar');
    expect(sampleBody()).not.toBeNull();
    await show({});
    expect(text()).toContain('Käufer-Aktivität nicht abrufbar');
  });

  it('data: the real heatmap, no sample', async () => {
    await show({ data: answer('ok', ['2026-12-14T18:30:00Z', '2026-12-15T19:10:00Z']) });
    expect(text()).not.toContain('Beispiel');
    expect(host.querySelector('[inert]')).toBeNull();
    expect(text()).toContain('Basis: 2 Konversationen');
  });
});
