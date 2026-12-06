import { isEnvFlagOn } from '@/lib/push/env-flag';
import { readFileSync } from 'node:fs';
import path from 'node:path';

// The kill switch is read per request: the image is built once, so PWA_DISABLED cannot be baked in.
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const scripts = new Map<string, string>();

function readWorker(name: 'sw-main.js' | 'sw-kill.js'): string {
  let source = scripts.get(name);
  if (source === undefined) {
    source = readFileSync(path.join(process.cwd(), 'public', 'pwa', name), 'utf8');
    scripts.set(name, source);
  }
  return source;
}

/** `/sw.js` is the worker (`?build=` only names its caches and is ignored here), or its self-destroying twin. */
export async function GET(): Promise<Response> {
  const source = readWorker(isEnvFlagOn('PWA_DISABLED') ? 'sw-kill.js' : 'sw-main.js');
  return new Response(source, {
    headers: {
      'Content-Type': 'application/javascript',
      'Cache-Control': 'no-cache, no-store',
      'Service-Worker-Allowed': '/',
    },
  });
}
