import { SHARE_CACHE } from '../share-inbox';

export interface FakeShareEntry {
  path: string;
  body?: string;
  type?: string;
  fileName?: string;
  json?: unknown;
  createdAt?: number;
}

interface FakeResponse {
  headers: { get: (name: string) => string | null };
  blob: () => Promise<Blob>;
  json: () => Promise<unknown>;
  clone: () => FakeResponse;
}

function fakeResponse(entry: FakeShareEntry): FakeResponse {
  const headers: Record<string, string> = { 'x-created-at': String(entry.createdAt ?? Date.now()) };
  if (entry.type) headers['content-type'] = entry.type;
  if (entry.fileName) headers['x-file-name'] = encodeURIComponent(entry.fileName);
  const res: FakeResponse = {
    headers: { get: (name) => headers[name.toLowerCase()] ?? null },
    blob: async () => new Blob([entry.body ?? '']),
    json: async () => entry.json ?? {},
    clone: () => res,
  };
  return res;
}

/** Installs a global `caches` whose `share-inbox` cache holds the given entries; returns the live map of paths. */
export function installFakeShareCache(entries: FakeShareEntry[]): Map<string, FakeResponse> {
  const map = new Map<string, FakeResponse>(entries.map((e) => [e.path, fakeResponse(e)]));
  const cache = {
    keys: async () => [...map.keys()].map((path) => ({ url: `http://localhost${path}` })),
    match: async (req: { url: string }) => map.get(new URL(req.url).pathname),
    delete: async (req: { url: string }) => map.delete(new URL(req.url).pathname),
  };
  Object.assign(globalThis, {
    caches: { open: async (name: string) => (name === SHARE_CACHE ? cache : { keys: async () => [], match: async () => undefined, delete: async () => false }) },
  });
  return map;
}

export function removeFakeShareCache(): void {
  delete (globalThis as { caches?: unknown }).caches;
}
