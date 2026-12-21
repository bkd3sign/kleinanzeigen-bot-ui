// Service worker of the installed app. Served as /sw.js?build=<id> by src/app/sw.js/route.ts.
// Plain JS, no imports. Caches hashed build assets, the offline draft page and the category catalog;
// pages and API calls always go to the network (the offline page answers a failed page load).
// Also handles the share target inbox, uploading offline drafts, and push notifications.
'use strict';

// ---- constants ----
const BUILD = new URLSearchParams(self.location.search).get('build') || 'dev';
const STATIC_CACHE = 'static-' + BUILD;
const STATIC_PREFIX = 'static-';
const OFFLINE_URL = '/offline.html';
const BADGE_URL = '/icons/badge-72.png';
// Optional entries: a missing one must never fail the install.
const PRECACHE_URLS = [OFFLINE_URL, '/icons/icon-192.png', '/icons/icon-512.png', '/icons/icon-180.png', '/icons/badge-72.png'];
// Production assets carry a content hash; dev chunks (main-app.js, app/page.js) do not and are never cached.
const HASHED_ASSET = /^\/_next\/static\/(?:chunks|css)\/(?:.*[.-])?[0-9a-f]{8,}\.(?:js|css)$/;
const MEDIA_ASSET = /^\/_next\/static\/media\//;
// Share target: shared photos and text wait here until the app page picks them up.
const SHARE_URL = '/share-target';
const SHARE_CACHE = 'share-inbox';
const SHARE_PREFIX = '/share-inbox/';
const SHARE_TTL_MS = 30 * 60 * 1000;
// Same cap as the ad form (MAX_AD_IMAGES in src/lib/images/formats.ts, a test keeps both in step): a share never stores more photos than an ad can hold.
const MAX_SHARE_FILES = 20;
// A share beyond these limits is refused as a whole (the page explains why): the cache is device storage, not a queue.
const MAX_SHARE_BYTES = 150 * 1024 * 1024;
const MAX_SHARE_TITLE = 200;
const MAX_SHARE_TEXT = 10000;
const MAX_SHARE_URL = 2000;
const SHARE_LIMITS = { title: MAX_SHARE_TITLE, text: MAX_SHARE_TEXT, url: MAX_SHARE_URL };
const SHARE_IMAGE_NAME = /\.(?:jpe?g|png|gif|webp|avif|bmp|heic|heif)$/i;

function isShareImage(file) {
  return file.type ? file.type.startsWith('image/') : SHARE_IMAGE_NAME.test(file.name || '');
}

// Offline drafts: a static page without user data; the page and its build assets are cached on install.
const DRAFT_PAGE = '/offline-draft';
// The category catalog: 3.7 MB, changes only with a release (the app version is the cache key).
// Cached lazily on first fetch, never precached: the install must stay light.
const CATALOG_URL = '/data/category_attributes.json';
const DRAFT_ASSET_REFS = /<(?:script|link)\b[^>]*?\b(?:src|href)="(\/_next\/static\/[^"]+)"/g;
// IndexedDB layout of the drafts, same values as src/lib/pwa/draft-store.ts (a test keeps both in step).
const DRAFT_DB = 'ka-bot-pwa';
const DRAFT_DB_VERSION = 1;
const DRAFT_STORE = 'drafts';

// ---- share inbox ----
// Entries older than the TTL are removed on every share and on activate (the page deletes what it consumed).
function purgeShareInbox() {
  return caches.open(SHARE_CACHE).then((cache) =>
    cache.keys().then((requests) =>
      Promise.all(
        requests.map((request) =>
          cache.match(request).then((hit) => {
            const created = hit ? Number(hit.headers.get('x-created-at')) : 0;
            if (!(Date.now() - created < SHARE_TTL_MS)) return cache.delete(request);
            return undefined;
          }),
        ),
      ),
    ),
  );
}

function redirectTo(path) {
  return Response.redirect(new URL(path, self.location.origin).href, 303);
}

// POST /share-target (multipart): photos as /share-inbox/<id>/<n>, title/text/url as /share-inbox/<id>/meta.
// A text-only share has no image parts and is accepted the same way.
function handleShare(request) {
  return purgeShareInbox()
    .catch(() => undefined)
    .then(() => request.formData())
    .then((form) => {
      const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
      const createdAt = String(Date.now());
      const files = form.getAll('images').filter((value) => value && typeof value !== 'string' && isShareImage(value)).slice(0, MAX_SHARE_FILES);
      if (files.reduce((sum, file) => sum + (file.size || 0), 0) > MAX_SHARE_BYTES) return redirectTo('/ads/new?shareError=too-large');
      const meta = {};
      for (const key of ['title', 'text', 'url']) {
        const value = form.get(key);
        if (typeof value === 'string' && value.length > SHARE_LIMITS[key]) return redirectTo('/ads/new?shareError=text-too-long');
        if (typeof value === 'string' && value.trim()) meta[key] = value;
      }
      return caches.open(SHARE_CACHE).then((cache) => {
        const puts = files.map((file, n) =>
          cache.put(
            SHARE_PREFIX + id + '/' + n,
            new Response(file, { headers: { 'content-type': file.type || 'application/octet-stream', 'x-created-at': createdAt, 'x-file-name': encodeURIComponent(file.name || '') } }),
          ),
        );
        if (Object.keys(meta).length > 0) {
          puts.push(cache.put(SHARE_PREFIX + id + '/meta', new Response(JSON.stringify(meta), { headers: { 'content-type': 'application/json', 'x-created-at': createdAt } })));
        }
        return Promise.all(puts);
      }).then(() => redirectTo('/ads/new?shared=' + id));
    })
    .catch(() => redirectTo('/ads/new'));
}

// ---- lifecycle ----
// Page + every /_next/static asset its HTML references; best effort, a failure never fails the install.
// Cached only when every referenced asset is content-hashed (production output); otherwise the page is not cached.
function precacheDraftPage(cache) {
  return fetch(DRAFT_PAGE)
    .then((response) => {
      if (!response || !response.ok || response.redirected) return undefined;
      const page = response.clone();
      return response.text().then((html) => {
        const assets = [];
        for (const match of html.matchAll(DRAFT_ASSET_REFS)) {
          if (!assets.includes(match[1])) assets.push(match[1]);
        }
        if (!assets.every((asset) => isStaticAsset(new URL(asset, self.location.origin).pathname))) return undefined;
        return Promise.allSettled([cache.put(DRAFT_PAGE, page)].concat(assets.map((asset) => cache.add(asset))));
      });
    })
    .catch(() => undefined);
}

self.addEventListener('install', (event) => {
  // No skipWaiting here: an update waits until the user chose „Neu laden“ (message below).
  event.waitUntil(
    caches.open(STATIC_CACHE).then((cache) =>
      Promise.allSettled(PRECACHE_URLS.map((url) => cache.add(url))).then(() => precacheDraftPage(cache)),
    ),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key.startsWith(STATIC_PREFIX) && key !== STATIC_CACHE).map((key) => caches.delete(key))))
      .then(() => purgeShareInbox().catch(() => undefined))
      .then(() => (self.registration.navigationPreload ? self.registration.navigationPreload.enable().catch(() => undefined) : undefined))
      .then(() => self.clients.claim()),
  );
});

// ---- offline draft upload ----
// Reads the drafts of src/lib/pwa/draft-store.ts and sends them one request at a time: the text, then each photo.
// Auth like every worker call: refresh cookie -> access token -> Bearer (a cookie alone never reaches /api).
const UPLOAD_TAG = 'upload-drafts';
const UPLOAD_MESSAGE = 'UPLOAD_DRAFTS';
const CACHE_CATALOG_MESSAGE = 'CACHE_CATALOG';
const NEEDS_LOGIN = 'needs-login';
const DRAFT_GONE = 'draft-gone';
let uploadRun = null;

function idbRequest(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('IndexedDB request failed'));
  });
}

// One transaction per call; `run` gets the store and returns a promise.
function withDraftStore(mode, run) {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open(DRAFT_DB, DRAFT_DB_VERSION);
    open.onupgradeneeded = () => {
      if (!open.result.objectStoreNames.contains(DRAFT_STORE)) open.result.createObjectStore(DRAFT_STORE, { keyPath: 'id' });
    };
    open.onerror = () => reject(open.error || new Error('Opening IndexedDB failed'));
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction(DRAFT_STORE, mode);
      let result;
      tx.oncomplete = () => { db.close(); resolve(result); };
      tx.onerror = () => { db.close(); reject(tx.error || new Error('IndexedDB transaction failed')); };
      tx.onabort = () => { db.close(); reject(tx.error || new Error('IndexedDB transaction aborted')); };
      run(tx.objectStore(DRAFT_STORE)).then((value) => { result = value; }, (err) => { reject(err); try { tx.abort(); } catch (e) { /* already finished */ } });
    };
  });
}

// Merge into the current record: the page may have saved the draft again while this run was uploading.
function patchDraft(id, patch) {
  return withDraftStore('readwrite', (store) =>
    idbRequest(store.get(id)).then((current) => (current ? idbRequest(store.put({ ...current, ...patch })) : null)),
  );
}

// Removes the draft only when it is still the version that was uploaded; an edited one goes back to pending.
function finishDraft(draft) {
  return withDraftStore('readwrite', (store) =>
    idbRequest(store.get(draft.id)).then((current) => {
      if (!current) return null;
      if (current.updatedAt === draft.updatedAt) return idbRequest(store.delete(draft.id));
      return idbRequest(store.put({ ...current, state: 'pending', error: undefined }));
    }),
  );
}

function failureText(res) {
  return res.json().then((body) => (body && body.detail) || 'HTTP ' + res.status, () => 'HTTP ' + res.status);
}

// Returns the new token, null when the refresh cookie is no longer valid; throws when the server cannot be reached.
function refreshToken() {
  return fetch('/api/auth/refresh', { method: 'POST', credentials: 'same-origin' }).then((res) => {
    if (res.status === 401) return null;
    if (!res.ok) throw new Error('refresh failed: ' + res.status);
    return res.json().then((body) => (body && body.token) || null);
  });
}

// The `sub` claim of an access token (read only; the server verifies the signature).
function tokenSubject(token) {
  try {
    const part = String(token).split('.')[1];
    const b64 = part.replace(/-/g, '+').replace(/_/g, '/');
    // Base64url omits the padding; atob throws without it (payload length % 4 === 1).
    return JSON.parse(atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4))).sub || null;
  } catch (e) {
    return null;
  }
}

// An API caller that renews the token once on a 401 and gives up with NEEDS_LOGIN when that does not help.
// Once `expectUser` is set, a renewed token of anyone else ends the run too: the refresh cookie is shared with the page,
// so another user may have signed in meanwhile and must never receive this user's drafts.
function createApi(initialToken) {
  let token = initialToken;
  let owner = null;
  const send = (path, init) =>
    fetch(path, { ...init, headers: { ...(init && init.headers), Authorization: 'Bearer ' + token } });
  function api(path, init) {
    return send(path, init).then((res) => {
      if (res.status !== 401) return res;
      return refreshToken().then((fresh) => {
        if (!fresh) throw new Error(NEEDS_LOGIN);
        if (owner && tokenSubject(fresh) !== owner) throw new Error(NEEDS_LOGIN);
        token = fresh;
        return send(path, init).then((again) => {
          if (again.status === 401) throw new Error(NEEDS_LOGIN);
          return again;
        });
      });
    });
  }
  api.expectUser = (id) => { owner = id; };
  return api;
}

// Throws DRAFT_GONE when the draft was deleted on the device meanwhile („Löschen und abmelden“): nothing more is sent.
async function touchDraft(id, patch) {
  if ((await patchDraft(id, patch)) === null) throw new Error(DRAFT_GONE);
}

// Cheap key lookup: the page may have deleted the draft meanwhile, and the photos must not be read or rewritten to find out.
async function draftExists(id) {
  return (await withDraftStore('readonly', (store) => idbRequest(store.count(id)))) > 0;
}

// The ad fields of a draft as the server takes them: everything except the device-only record state and the photos.
function draftFields(draft) {
  const { id, ownerId, images, state, error, updatedAt, uploadedImages, ...fields } = draft;
  return { ...fields, imageCount: images.length };
}

async function uploadOne(api, draft) {
  await touchDraft(draft.id, { state: 'uploading', error: undefined });
  const base = '/api/offline-drafts/' + encodeURIComponent(draft.id);
  const metaRes = await api(base, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    // Every ad field of the draft goes along (the server validates and drops what it does not know); local state and the blobs stay.
    body: JSON.stringify(draftFields(draft)),
  });
  if (!metaRes.ok) throw new Error(await failureText(metaRes));
  // The server's photo slots are the truth (a purged or restored folder may hold fewer than the device remembers).
  const stored = await metaRes.json().then((body) => (body && Array.isArray(body.images) ? body.images : []), () => []);
  const done = new Set();
  for (let n = 0; n < draft.images.length; n++) if (stored[n]) done.add(n);
  for (let n = 0; n < draft.images.length; n++) {
    if (done.has(n)) continue;
    if (!(await draftExists(draft.id))) throw new Error(DRAFT_GONE);
    const blob = draft.images[n];
    const res = await api(base + '/images/' + n, { method: 'PUT', headers: { 'Content-Type': blob.type || 'image/jpeg' }, body: blob });
    if (!res.ok) throw new Error(await failureText(res));
    done.add(n);
  }
  await finishDraft(draft);
}

async function runUpload() {
  const all = await withDraftStore('readonly', (store) => idbRequest(store.getAll()));
  if (all.length === 0) return { uploaded: 0, failed: 0 };
  let token;
  try {
    token = await refreshToken();
  } catch (e) {
    return { uploaded: 0, failed: 0, offline: true };
  }
  if (!token) return { uploaded: 0, failed: 0, needsLogin: true };
  const api = createApi(token);
  let result = { uploaded: 0, failed: 0 };
  try {
    const meRes = await api('/api/auth/me');
    if (!meRes.ok) return { uploaded: 0, failed: 0, offline: true };
    const me = await meRes.json();
    api.expectUser(me.id);
    const own = all.filter((d) => d.ownerId === me.id).sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
    for (const draft of own) {
      try {
        await uploadOne(api, draft);
        result.uploaded++;
      } catch (e) {
        if (e && e.message === NEEDS_LOGIN) throw e;
        if (e && e.message === DRAFT_GONE) continue;
        result.failed++;
        const message = e && e.message ? e.message : 'Upload fehlgeschlagen';
        // A dead network is not the draft's fault: it stays pending and the next run simply tries again.
        const offline = !!e && e.name === 'TypeError';
        await patchDraft(draft.id, { state: offline ? 'pending' : 'failed', error: offline ? undefined : message }).catch(() => undefined);
        if (offline) { result.offline = true; break; }
      }
    }
  } catch (e) {
    if (e && e.message === NEEDS_LOGIN) return { ...result, needsLogin: true };
    return { ...result, offline: true };
  }
  return result;
}

// Open pages recount the drafts of the device after every pass, whoever started it (also Background Sync).
function broadcastDraftsChanged() {
  return self.clients
    .matchAll({ type: 'window', includeUncontrolled: true })
    .then((list) => list.forEach((client) => client.postMessage({ type: 'DRAFTS_CHANGED' })))
    .catch(() => undefined);
}

// Both entry points (Background Sync, message from the page) share one run at a time.
function uploadPendingDrafts() {
  if (!uploadRun) {
    uploadRun = runUpload().then(
      (result) => { uploadRun = null; return broadcastDraftsChanged().then(() => result); },
      (err) => { uploadRun = null; return broadcastDraftsChanged().then(() => { throw err; }); },
    );
  }
  return uploadRun;
}

// Only a background run notifies: with a visible window the page itself shows its toast.
function hasVisibleWindow() {
  return self.clients
    .matchAll({ type: 'window' })
    .then((list) => list.some((client) => client.visibilityState === 'visible'))
    .catch(() => false);
}

function notifyUploaded(count) {
  const permitted = self.Notification && self.Notification.permission === 'granted';
  if (!count || !permitted) return Promise.resolve();
  return hasVisibleWindow().then((visible) => {
    if (visible) return undefined;
    return self.registration.showNotification('Entwurf hochgeladen', {
      body: count + (count === 1 ? ' Entwurf ist hochgeladen – unter „Anzeigen“ mit „Übernehmen“ zur Anzeige machen' : ' Entwürfe sind hochgeladen – unter „Anzeigen“ mit „Übernehmen“ zur Anzeige machen'),
      tag: 'offline-drafts',
      icon: '/icons/icon-192.png',
      badge: BADGE_URL,
      data: { url: '/ads', navigate: '/ads' },
    });
  });
}

self.addEventListener('sync', (event) => {
  if (event.tag !== UPLOAD_TAG) return;
  event.waitUntil(
    uploadPendingDrafts().then((result) =>
      // An unreachable server fails the event so the browser retries it later; a failed draft just waits for the next run.
      notifyUploaded(result.uploaded).then(() => {
        if (result.offline) throw new Error('offline');
      }),
    ),
  );
});

self.addEventListener('message', (event) => {
  const type = event.data && event.data.type;
  if (type === 'SKIP_WAITING') self.skipWaiting();
  else if (type === UPLOAD_MESSAGE) {
    const port = event.ports && event.ports[0];
    const run = uploadPendingDrafts().then(
      (result) => ({
        uploaded: result.uploaded,
        failed: result.failed,
        ...(result.needsLogin ? { needsLogin: true } : {}),
        ...(result.offline ? { offline: true } : {}),
      }),
      () => ({ uploaded: 0, failed: 0, offline: true }),
    );
    event.waitUntil(run.then((reply) => { if (port) port.postMessage(reply); }));
  } else if (type === CACHE_CATALOG_MESSAGE) {
    const port = event.ports && event.ports[0];
    event.waitUntil(cacheCatalog(event.data.url).then((ok) => { if (port) port.postMessage({ ok }); }));
  }
});

// The page asks to keep the category catalog for offline use: on the first visit it is not controlled by this worker yet, so its own fetch is not cached.
// Only the catalog URL of this origin is fetched; the answer says whether it is in the cache now.
function cacheCatalog(url) {
  let target;
  try {
    target = new URL(url, self.location.origin);
  } catch (e) {
    return Promise.resolve(false);
  }
  if (target.origin !== self.location.origin || target.pathname !== CATALOG_URL) return Promise.resolve(false);
  return cacheFirst(target.href).then((response) => !!response && response.ok, () => false);
}

// ---- fetch ----
function isStaticAsset(pathname) {
  return HASHED_ASSET.test(pathname) || MEDIA_ASSET.test(pathname);
}

function cacheFirst(request) {
  return caches.open(STATIC_CACHE).then((cache) =>
    cache.match(request).then((hit) => {
      if (hit) return hit;
      return fetch(request).then((response) => {
        if (response && response.ok) cache.put(request, response.clone());
        return response;
      });
    }),
  );
}

// The single page HTML that is cached: it holds no user data. Cache first (offline capture must not wait for a timeout).
function draftPage(request) {
  return caches.open(STATIC_CACHE).then((cache) =>
    cache.match(DRAFT_PAGE).then((hit) => hit || fetch(request).catch(() => caches.match(OFFLINE_URL))),
  );
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method === 'POST' && url.origin === self.location.origin && url.pathname === SHARE_URL) {
    event.respondWith(handleShare(request));
    return;
  }
  if (request.method !== 'GET') return;
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/bot-browser/')) return;

  if (request.mode === 'navigate') {
    if (url.pathname === DRAFT_PAGE) {
      event.respondWith(draftPage(request));
      return;
    }
    // Navigation preload starts the request in parallel with the worker start-up; without it (or when it yields nothing) fetch as usual.
    event.respondWith(
      Promise.resolve(event.preloadResponse)
        .then((preloaded) => preloaded || fetch(request))
        .catch(() => caches.match(OFFLINE_URL)),
    );
    return;
  }
  if (isStaticAsset(url.pathname)) event.respondWith(cacheFirst(request));
  // Catalog: cache first (offline forms keep the category tree); a new build URL misses the
  // old cache and refetches, the activate handler removes stale static caches.
  if (url.pathname === CATALOG_URL) event.respondWith(cacheFirst(request));
});

// ---- push ----
// Payload = Declarative Web Push JSON (iOS 18.4+ shows it without running this worker).
function showPush(data) {
  const n = data && data.notification;
  if (!n || !n.title) return Promise.resolve();
  const actions = Array.isArray(n.actions) ? n.actions.slice(0, 2) : [];
  const jobs = [
    self.registration.showNotification(n.title, {
      body: n.body || '',
      tag: n.tag,
      icon: '/icons/icon-192.png',
      badge: BADGE_URL,
      data: { navigate: n.navigate, actions },
      actions: actions.map((a) => ({ action: a.action, title: a.title })),
    }),
  ];
  if (n.app_badge !== undefined && self.navigator) {
    const count = Number(n.app_badge);
    if (count > 0 && self.navigator.setAppBadge) jobs.push(self.navigator.setAppBadge(count));
    else if (self.navigator.clearAppBadge) jobs.push(self.navigator.clearAppBadge());
  }
  return Promise.allSettled(jobs);
}

self.addEventListener('push', (event) => {
  let data = null;
  try {
    data = event.data ? event.data.json() : null;
  } catch (e) {
    data = null;
  }
  event.waitUntil(showPush(data));
});

function sameOrigin(target) {
  try {
    const url = new URL(target, self.location.origin);
    return url.origin === self.location.origin ? url.href : null;
  } catch (e) {
    return null;
  }
}

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const data = event.notification.data || {};
  const hit = event.action ? (data.actions || []).find((a) => a.action === event.action) : null;
  const target = sameOrigin((hit && hit.navigate) || data.navigate) || self.location.origin + '/';
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      const open = clients.find((c) => sameOrigin(c.url));
      if (!open) return self.clients.openWindow(target);
      return open
        .focus()
        .then(() => open.navigate(target))
        .catch(() => self.clients.openWindow(target));
    }),
  );
});

// The push service replaced the subscription: subscribe again with the same VAPID key and tell the server.
// Same auth as every SW call: refresh cookie -> access token -> Bearer. Failures are retried by the app.
function urlBase64ToBytes(value) {
  const padded = (value + '='.repeat((4 - (value.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(padded);
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

function resubscribe(oldSubscription) {
  return fetch('/api/auth/refresh', { method: 'POST', credentials: 'same-origin' })
    .then((res) => (res.ok ? res.json() : null))
    .then((auth) => {
      if (!auth || !auth.token) return null;
      const headers = { Authorization: 'Bearer ' + auth.token, 'Content-Type': 'application/json' };
      const oldKey = oldSubscription && oldSubscription.options && oldSubscription.options.applicationServerKey;
      const keyPromise = oldKey
        ? Promise.resolve(oldKey)
        : fetch('/api/push/vapid-public', { headers })
            .then((res) => res.json())
            .then((body) => urlBase64ToBytes(body.publicKey));
      const labelPromise = fetch('/api/push/subscriptions', { headers })
        .then((res) => (res.ok ? res.json() : []))
        .then((list) => {
          const old = oldSubscription && list.find((r) => r.endpoint === oldSubscription.endpoint);
          return (old && old.label) || 'Gerät';
        })
        .catch(() => 'Gerät');
      return Promise.all([keyPromise, labelPromise]).then(([applicationServerKey, label]) =>
        self.registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey }).then((sub) => {
          const json = sub.toJSON();
          const tz = (Intl.DateTimeFormat().resolvedOptions() || {}).timeZone;
          return fetch('/api/push/subscriptions', {
            method: 'POST',
            headers,
            body: JSON.stringify({
              endpoint: json.endpoint,
              keys: json.keys,
              label,
              tz,
              // The server moves prefs, quiet hours and badge choices over from the old record and removes it.
              ...(oldSubscription && oldSubscription.endpoint !== json.endpoint ? { replaces: oldSubscription.endpoint } : {}),
            }),
          }).then(() => null);
        }),
      );
    })
    .catch(() => null);
}

self.addEventListener('pushsubscriptionchange', (event) => {
  event.waitUntil(resubscribe(event.oldSubscription));
});
