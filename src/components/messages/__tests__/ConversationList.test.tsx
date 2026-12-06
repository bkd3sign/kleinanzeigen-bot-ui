import { describe, it, expect, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { Conversation } from '@/types/message';
import { ConversationList } from '../ConversationList';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const BIN_PATH = 'M3 6h18';

const conv = (id: string, extra: Partial<Conversation> = {}): Conversation => ({
  id, role: 'Seller', buyerName: `Käufer ${id}`, sellerName: 'Olga', adTitle: `Anzeige ${id}`, adStatus: 'ACTIVE',
  adImage: 'https://img.example.invalid/images/1?rule=$_59.JPG', unread: false, textShortTrimmed: 'Hallo',
  receivedDate: new Date().toISOString(), ...extra,
} as Conversation);

let root: Root | null = null;
let host: HTMLElement;

async function render(conversations: Conversation[], selectedId: string | null = null) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => { root!.render(<ConversationList conversations={conversations} selectedId={selectedId} onSelect={() => {}} />); });
  return [...host.querySelectorAll('button')];
}

afterEach(async () => {
  await act(async () => { root?.unmount(); });
  root = null;
  host.remove();
});

describe('ConversationList', () => {
  it('shows the bin over the photo of a deleted ad while Kleinanzeigen still serves it, and the bin alone once it fails', async () => {
    const [row] = await render([conv('a', { adStatus: 'DELETED' })]);
    const img = row.querySelector('img');
    expect(img).not.toBeNull();
    expect(row.querySelector(`path[d^="${BIN_PATH}"]`)).not.toBeNull();
    await act(async () => { img!.dispatchEvent(new Event('error')); });
    expect(row.querySelector('img')).toBeNull();
    expect(row.querySelector(`path[d^="${BIN_PATH}"]`)).not.toBeNull();
  });

  it('shows only the bin for a deleted ad without a photo', async () => {
    const [row] = await render([conv('a', { adStatus: 'DELETED', adImage: undefined })]);
    expect(row.querySelector('img')).toBeNull();
    expect(row.querySelector(`path[d^="${BIN_PATH}"]`)).not.toBeNull();
  });

  it('shows the photo of an active ad and the image icon once it fails to load', async () => {
    const [row] = await render([conv('a')]);
    const img = row.querySelector('img');
    expect(img).not.toBeNull();
    await act(async () => { img!.dispatchEvent(new Event('error')); });
    expect(row.querySelector('img')).toBeNull();
    expect(row.querySelector('svg rect')).not.toBeNull();
    expect(row.querySelector(`path[d^="${BIN_PATH}"]`)).toBeNull();
  });

  it('marks only the open conversation as current', async () => {
    const rows = await render([conv('a'), conv('b', { unread: true })], 'a');
    expect(rows[0].getAttribute('aria-current')).toBe('true');
    expect(rows[1].hasAttribute('aria-current')).toBe(false);
  });
});
