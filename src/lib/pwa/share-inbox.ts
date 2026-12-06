/**
 * Client side of the share inbox the service worker fills (public/pwa/sw-main.js, POST /share-target): photos as /share-inbox/<id>/<n>,
 * title/text/url as /share-inbox/<id>/meta, all in the cache `share-inbox`. Retention: nothing older than 30 minutes is read or shown (expired
 * entries are deleted). Ownership: a share first seen while a user is signed in belongs to that user; one that arrived while nobody was signed in has no owner.
 */
export const SHARE_CACHE = 'share-inbox';
const SHARE_PREFIX = '/share-inbox/';
const SHARE_TTL_MS = 30 * 60 * 1000;
const PENDING_SHARE_KEY = 'pwa-pending-share';
const OWNERS_KEY = 'pwa-share-owners';
const VIEWER_KEY = 'pwa-share-viewer';

export const SHARED_TITLE_MAX = 65;
export const SHARED_TEXT_MAX = 4000;

export interface SharedMeta {
  title: string;
  text: string;
}

export interface RawShare {
  /** Photos in the order they were shared. */
  files: File[];
  meta: SharedMeta;
}

interface Entry {
  key: string;
  response: Response;
}

async function openInbox(): Promise<Cache | null> {
  if (typeof caches === 'undefined') return null;
  try {
    return await caches.open(SHARE_CACHE);
  } catch {
    return null;
  }
}

// ---- ownership (localStorage: id -> user id) ----

function readOwners(): Record<string, string> {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(OWNERS_KEY) ?? '{}');
    return parsed && typeof parsed === 'object' ? Object.fromEntries(Object.entries(parsed).filter(([, v]) => typeof v === 'string')) : {};
  } catch {
    return {};
  }
}

function writeOwners(owners: Record<string, string>): void {
  try {
    localStorage.setItem(OWNERS_KEY, JSON.stringify(owners));
  } catch { /* storage unavailable: ownership cannot be tracked, the 30-minute limit still holds */ }
}

function forgetOwner(id: string): void {
  const owners = readOwners();
  if (id in owners) {
    delete owners[id];
    writeOwners(owners);
  }
}

/** The signed-in user on this device (set synchronously at sign-in and app start; null = nobody). */
export function setShareViewer(userId: string | null): void {
  try {
    if (userId) localStorage.setItem(VIEWER_KEY, userId);
    else localStorage.removeItem(VIEWER_KEY);
  } catch { /* see writeOwners */ }
}

/** The user set by `setShareViewer` (null = nobody or storage unavailable). */
export function currentViewer(): string | null {
  try {
    return localStorage.getItem(VIEWER_KEY);
  } catch {
    return null;
  }
}

function isForeign(id: string): boolean {
  try {
    const viewer = localStorage.getItem(VIEWER_KEY);
    const owner = readOwners()[id];
    return !!viewer && !!owner && owner !== viewer;
  } catch {
    return false;
  }
}

// ---- cache access ----

function isFresh(response: Response | undefined): boolean {
  return Date.now() - Number(response?.headers.get('x-created-at')) < SHARE_TTL_MS;
}

function idOf(pathname: string): string | null {
  if (!pathname.startsWith(SHARE_PREFIX)) return null;
  return pathname.slice(SHARE_PREFIX.length).split('/')[0] || null;
}

async function removeShare(cache: Cache, id: string): Promise<void> {
  const prefix = `${SHARE_PREFIX}${id}/`;
  for (const request of await cache.keys()) {
    if (new URL(request.url).pathname.startsWith(prefix)) await cache.delete(request);
  }
  forgetOwner(id);
}

/** Entries of one share; an expired or foreign one is deleted and reads as empty. */
async function entriesOf(cache: Cache, id: string): Promise<Entry[]> {
  const prefix = `${SHARE_PREFIX}${id}/`;
  const found: Entry[] = [];
  let expired = false;
  for (const request of await cache.keys()) {
    const { pathname } = new URL(request.url);
    if (!pathname.startsWith(prefix)) continue;
    const response = await cache.match(request);
    if (!response) continue;
    if (!isFresh(response)) { expired = true; break; }
    found.push({ key: pathname.slice(prefix.length), response });
  }
  if (expired || (found.length > 0 && isForeign(id))) {
    await removeShare(cache, id);
    return [];
  }
  return found;
}

/** Title trimmed to the ad title limit; text with the shared link on its own line. */
function metaFrom(raw: { title?: unknown; text?: unknown; url?: unknown }): SharedMeta {
  const str = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');
  const text = [str(raw.text), str(raw.url)].filter(Boolean).join('\n');
  return { title: str(raw.title).slice(0, SHARED_TITLE_MAX), text };
}

/** Number of photos and whether text came along, without reading any file body (for the choice dialog). */
export async function summarizeShare(id: string): Promise<{ count: number; hasText: boolean }> {
  const cache = await openInbox();
  if (!cache) return { count: 0, hasText: false };
  const entries = await entriesOf(cache, id);
  const metaEntry = entries.find((e) => e.key === 'meta');
  let hasText = false;
  if (metaEntry) {
    const meta = metaFrom(await metaEntry.response.clone().json().catch(() => ({})));
    hasText = meta.title !== '' || meta.text !== '';
  }
  return { count: entries.filter((e) => e.key !== 'meta').length, hasText };
}

/** Read all files and the text of one share (no deletion). Unknown, expired or foreign id: nothing. */
export async function readShare(id: string): Promise<RawShare> {
  const empty: RawShare = { files: [], meta: { title: '', text: '' } };
  const cache = await openInbox();
  if (!cache) return empty;
  const entries = await entriesOf(cache, id);
  const files: File[] = [];
  let meta = empty.meta;
  const numbered = entries.filter((e) => e.key !== 'meta').sort((a, b) => Number(a.key) - Number(b.key));
  for (const { key, response } of numbered) {
    const blob = await response.blob();
    let name = `geteilt-${Number(key) + 1}`;
    try { name = decodeURIComponent(response.headers.get('x-file-name') || '') || name; } catch { /* keep the fallback */ }
    files.push(new File([blob], name, { type: response.headers.get('content-type') || blob.type }));
  }
  const metaEntry = entries.find((e) => e.key === 'meta');
  if (metaEntry) meta = metaFrom(await metaEntry.response.json().catch(() => ({})));
  return { files, meta };
}

export async function deleteShare(id: string): Promise<void> {
  const cache = await openInbox();
  if (cache) await removeShare(cache, id);
}

/** Id of a share that is waiting for this user and not expired (the newest one), or null. Expired and foreign ones are deleted. */
export async function pendingSharedId(): Promise<string | null> {
  const cache = await openInbox();
  if (!cache) return null;
  let newest: { id: string; created: number } | null = null;
  const drop = new Set<string>();
  for (const request of await cache.keys()) {
    const id = idOf(new URL(request.url).pathname);
    if (!id) continue;
    const response = await cache.match(request);
    if (!isFresh(response) || isForeign(id)) { drop.add(id); continue; }
    const created = Number(response?.headers.get('x-created-at'));
    if (!newest || created > newest.created) newest = { id, created };
  }
  for (const id of drop) await removeShare(cache, id);
  return newest && !drop.has(newest.id) ? newest.id : null;
}

/** A user is signed in: every share without an owner yet is theirs (it arrived in their session). */
export async function claimShares(userId: string): Promise<void> {
  const cache = await openInbox();
  if (!cache) return;
  const owners = readOwners();
  let changed = false;
  for (const request of await cache.keys()) {
    const id = idOf(new URL(request.url).pathname);
    if (id && !(id in owners)) { owners[id] = userId; changed = true; }
  }
  if (changed) writeOwners(owners);
}

/** The session ended: shares of the user who owned it go with it; shares that arrived while logged out stay. */
export async function deleteOwnedShares(): Promise<void> {
  const owned = Object.keys(readOwners());
  if (owned.length === 0) return;
  const cache = await openInbox();
  if (cache) for (const id of owned) await removeShare(cache, id);
  try {
    if (owned.includes(sessionStorage.getItem(PENDING_SHARE_KEY) ?? '')) sessionStorage.removeItem(PENDING_SHARE_KEY);
  } catch { /* storage unavailable */ }
}

/** Logged-out share: keep the id across the login redirect (the address is gone after it). */
export function rememberPendingShare(): void {
  try {
    const { pathname, searchParams } = new URL(window.location.href);
    const id = searchParams.get('shared');
    if (pathname === '/ads/new' && id) sessionStorage.setItem(PENDING_SHARE_KEY, id);
  } catch { /* storage unavailable: the share is then lost, the cache entries expire */ }
}

/** The id kept by `rememberPendingShare`, removed from storage; null when there is none. */
export function takePendingShare(): string | null {
  try {
    const id = sessionStorage.getItem(PENDING_SHARE_KEY);
    sessionStorage.removeItem(PENDING_SHARE_KEY);
    return id;
  } catch {
    return null;
  }
}

const SHARE_ERROR_TEXTS: Record<string, string> = {
  'too-large': 'Die geteilten Fotos sind zusammen zu groß. Bitte teile weniger Fotos auf einmal.',
  'text-too-long': 'Der geteilte Text ist zu lang. Bitte teile einen kürzeren Text.',
};

/** The reason the worker refused a share (`?shareError=` on the address it redirected to), removed from the address; null when there is none. */
export function takeShareError(): string | null {
  try {
    const url = new URL(window.location.href);
    const code = url.searchParams.get('shareError');
    if (code === null) return null;
    url.searchParams.delete('shareError');
    window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash);
    return SHARE_ERROR_TEXTS[code] ?? null;
  } catch {
    return null;
  }
}
