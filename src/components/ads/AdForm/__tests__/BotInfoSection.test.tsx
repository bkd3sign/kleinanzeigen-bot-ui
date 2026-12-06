import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { AutoPriceReduction } from '@/types/ad';

const postMock = vi.fn();
vi.mock('@/lib/api/client', () => ({ api: { post: (...a: unknown[]) => postMock(...a) } }));

import { BotInfoSection, type BotInfoSectionProps } from '../BotInfoSection';
import { ToastProvider } from '@/components/ui';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let root: Root;
let host: HTMLElement;
let toasts: () => string[];
let resetDoneCalls: number;

type BotInfo = BotInfoSectionProps['botInfo'];

/** Bot-managed fields of an ad with counters and a working APR config. */
const botInfo = (over: Partial<BotInfo> = {}): BotInfo => ({
  id: 7, created_on: '2026-11-26T09:42:22', updated_on: '2026-12-03T09:42:22',
  content_hash: 'hash', images_hash: null, repost_count: 13, price_reduction_count: 12,
  online_state: 'active', expires_on: '2027-01-30', ...over,
});

const apr: AutoPriceReduction = { enabled: true, strategy: 'FIXED', amount: 10, min_price: 50, delay_reposts: 2, delay_days: 0, on_update: false };

function Harness({ info, file, price, aprConf }: { info: BotInfo; file?: string; price?: number | null; aprConf?: AutoPriceReduction | null }) {
  return (
    <QueryClientProvider client={new QueryClient()}>
      <ToastProvider>
        <BotInfoSection botInfo={info} file={file} price={price} autoPriceReduction={aprConf} onResetDone={() => { resetDoneCalls++; }} />
      </ToastProvider>
    </QueryClientProvider>
  );
}

const render = (info: BotInfo, file = 'downloaded-ads/ad_7/ad_7.yaml', price: number | null = 170, aprConf: AutoPriceReduction | null = apr) =>
  act(async () => { root.render(<Harness info={info} file={file} price={price} aprConf={aprConf} />); });

const text = () => document.body.textContent?.replace(/\s+/g, ' ') ?? '';
const dialog = () => document.body.querySelector('[role="dialog"]');
const confirmBtn = () => [...dialog()!.querySelectorAll('button')].find((b) => b.textContent === 'Zurücksetzen');
const phraseInput = () => dialog()!.querySelector<HTMLInputElement>('input[placeholder="ZURÜCKSETZEN"]')!;
const priceRow = () => ([...dialog()!.querySelectorAll('[class*="item"]')] as HTMLElement[]).find((r) => r.textContent?.includes('Preisreduktionen'))!;
const repsRow = () => ([...dialog()!.querySelectorAll('[class*="item"]')] as HTMLElement[]).find((r) => r.textContent?.includes('Reposts'))!;

/** React tracks the value property: set it through the native setter so the input event reaches onChange. */
function setNativeValue(input: HTMLInputElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  setter.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

beforeEach(() => {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  resetDoneCalls = 0;
  toasts = () => [...document.querySelectorAll('[role="alert"]')].map((n) => n.textContent ?? '');
});

afterEach(async () => {
  await act(async () => { root.unmount(); });
  host.remove();
  postMock.mockReset();
});

describe('BotInfoSection badge and reset tile', () => {
  it('shows the KA status badge with the central label (paused = Reserviert)', async () => {
    await render(botInfo({ online_state: 'paused' }));
    expect(text()).toContain('Reserviert');
  });

  it('shows "Status unbekannt" with an id but no online_state', async () => {
    await render(botInfo({ online_state: null, expires_on: null }));
    expect(text()).toContain('Status unbekannt');
  });

  it('shows no badge without an id (draft, never online)', async () => {
    await render(botInfo({ id: null, online_state: null }));
    expect(text()).not.toContain('Status unbekannt');
  });

  it('keeps the reset tile with "Nichts zu tun" when both counters are 0', async () => {
    await render(botInfo({ repost_count: 0, price_reduction_count: 0 }));
    expect(text()).toContain('Nichts zu tun');
    expect(text()).not.toContain('Zähler auf 0 setzen');
  });

  it('hides the reset link without a file even with counters', async () => {
    await act(async () => { root.render(<Harness info={botInfo()} price={170} aprConf={apr} />); });
    expect(text()).not.toContain('Zähler auf 0 setzen');
    expect(text()).toContain('Nichts zu tun');
  });
});

describe('BotInfoSection reset modal interaction', () => {
  it('enables the confirm button only with a checked row and the exact phrase', async () => {
    await render(botInfo());
    await act(async () => { [...host.querySelectorAll('button')].find((b) => b.textContent === 'Zähler auf 0 setzen')!.click(); });
    expect(dialog()).not.toBeNull();
    // nothing checked, no phrase: disabled
    expect((confirmBtn() as HTMLButtonElement).disabled).toBe(true);
    // wrong phrase only: still disabled
    await act(async () => { setNativeValue(phraseInput(), 'zurücksetzen'); });
    expect((confirmBtn() as HTMLButtonElement).disabled).toBe(true);
    // row checked + exact phrase: enabled
    await act(async () => { priceRow().click(); });
    await act(async () => { setNativeValue(phraseInput(), 'ZURÜCKSETZEN'); });
    expect((confirmBtn() as HTMLButtonElement).disabled).toBe(false);
  });

  it('sends the selected counters to the reset route and invalidates on success', async () => {
    postMock.mockResolvedValue({ message: 'Zähler zurückgesetzt' });
    await render(botInfo());
    await act(async () => { [...host.querySelectorAll('button')].find((b) => b.textContent === 'Zähler auf 0 setzen')!.click(); });
    await act(async () => { priceRow().click(); });
    await act(async () => { setNativeValue(phraseInput(), 'ZURÜCKSETZEN'); });
    await act(async () => { (confirmBtn() as HTMLButtonElement).click(); });
    expect(postMock).toHaveBeenCalledWith(
      '/api/ads/reset-counters/downloaded-ads/ad_7/ad_7.yaml',
      { priceReductions: true, reposts: false },
    );
    expect(resetDoneCalls).toBe(1);
    expect(dialog()).toBeNull();
    expect(toasts().some((t) => t.includes('Zähler zurückgesetzt'))).toBe(true);
  });

  it('shows an error toast and keeps the modal open when the route fails', async () => {
    postMock.mockRejectedValue(new Error('Kein Reset nötig'));
    await render(botInfo());
    await act(async () => { [...host.querySelectorAll('button')].find((b) => b.textContent === 'Zähler auf 0 setzen')!.click(); });
    await act(async () => { priceRow().click(); });
    await act(async () => { setNativeValue(phraseInput(), 'ZURÜCKSETZEN'); });
    await act(async () => { (confirmBtn() as HTMLButtonElement).click(); });
    expect(dialog()).not.toBeNull();
    expect(toasts().some((t) => t.includes('Kein Reset nötig'))).toBe(true);
  });

  it('describes the price jump back when the current price sits at the min price', async () => {
    await render(botInfo());
    await act(async () => { [...host.querySelectorAll('button')].find((b) => b.textContent === 'Zähler auf 0 setzen')!.click(); });
    expect(text()).toContain('nächster Repost: 160 €');
    // delay hint appears only once the reposts row is checked
    expect(text()).not.toContain('ohne Preissenkung');
    await act(async () => { repsRow().click(); });
    expect(text()).toContain('die nächsten 2 Reposts ohne Preissenkung');
  });
});
