/**
 * Websockify token-file map per workspace: websockify (--token-plugin TokenFile --token-source <dir>) reads one file per token from a directory,
 * each holding one line `<token>: <host>:<port>`. This module manages that directory so one websockify process routes
 * ?token=<workspaceToken> to the per-workspace RFB port.
 */

import path from 'path';
import fs from 'fs';
import crypto from 'crypto';
import { writePrivateFileSync } from '@/lib/security/private-file';

/** Lazy resolver — lets tests override BOT_DIR before the first call. */
function tokenDir(): string {
  return path.join(process.env.BOT_DIR || process.cwd(), '.temp', 'vnc-tokens');
}

// Persist the token map across HMR restarts, mirroring the pattern from ports.ts
const g = globalThis as unknown as { __vncTokens?: Map<string, string> };
if (!g.__vncTokens) g.__vncTokens = new Map<string, string>();
const tokenCache: Map<string, string> = g.__vncTokens;

/**
 * Return a stable CSPRNG token for the given workspace path.
 * Generates a new 48-char hex token on first call and caches it in-process.
 * Repeated calls for the same workspace always return the same token.
 */
export function vncToken(workspace: string): string {
  const cached = tokenCache.get(workspace);
  if (cached) return cached;
  const token = crypto.randomBytes(24).toString('hex');
  tokenCache.set(workspace, token);
  return token;
}

/**
 * Write a websockify TokenFile entry for the given token and RFB port.
 * Creates the token directory with restrictive permissions (0o700).
 */
export function writeVncToken(token: string, rfbPort: number): void {
  const dir = ensureTokenDir();
  const content = `${token}: 127.0.0.1:${rfbPort}\n`;
  writePrivateFileSync(path.join(dir, token), content);
}

function ensureTokenDir(): string {
  const dir = tokenDir();
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  // Tighten permissions in case the directory pre-existed with looser perms
  fs.chmodSync(dir, 0o700);
  purgeStaleTokens(dir);
  return dir;
}

/**
 * Delete token files left by a previous process. Call before Xvnc spawns so a stale
 * token cannot route to a recycled display port. Runs once per dir and process.
 */
export function purgeVncTokens(): void {
  ensureTokenDir();
}

function purgeStaleTokens(dir: string): void {
  const gp = globalThis as unknown as { __vncTokenDirsPurged?: Set<string> };
  const purged = (gp.__vncTokenDirsPurged ??= new Set<string>());
  if (purged.has(dir)) return;
  purged.add(dir);
  for (const name of fs.readdirSync(dir)) {
    try {
      fs.unlinkSync(path.join(dir, name));
    } catch (err: unknown) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
    }
  }
}

/**
 * Remove the workspace → token mapping from the in-process cache.
 * Call on session stop so the next startVncLogin generates a fresh token.
 */
export function clearVncToken(workspace: string): void {
  tokenCache.delete(workspace);
}

/**
 * Remove the websockify TokenFile entry for the given token.
 * Safe to call when the file is absent — does not throw.
 */
export function removeVncToken(token: string): void {
  try {
    fs.unlinkSync(path.join(tokenDir(), token));
  } catch (err: unknown) {
    // Ignore "file not found"; re-throw anything unexpected
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
      throw err;
    }
  }
}
