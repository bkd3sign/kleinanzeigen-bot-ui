import path from 'path';
import type { NextRequest } from 'next/server';
import { getCurrentUser, requireAdmin, type AuthUser } from '@/lib/auth/middleware';
import { ApiError } from '@/lib/security/validation';
import { getUserWorkspace, loadUsers } from '@/lib/yaml/users';
import { queueWorkspaces } from './accounts';
import { captchaHeld } from './plan';
import { readPublishLimit } from './settings';
import { readQueue } from './store';


export async function requireAdminUser(request: NextRequest): Promise<AuthUser> {
  const user = await getCurrentUser(request);
  requireAdmin(user);
  return user;
}

/** The body of a POST that may come without one; a body that is not JSON is the client's error. */
export async function readOptionalJson(request: NextRequest): Promise<unknown> {
  const text = await request.text();
  if (text.trim() === '') return {};
  try {
    return JSON.parse(text);
  } catch {
    throw new ApiError(400, 'Ungültiger Anfragetext');
  }
}

/**
 * The account a request acts on: the caller's own without `requested`; another account (a user id or the workspace path of a known account) only
 * for admins. Ownership is decided before any lookup, so a user learns nothing about other accounts. A requested account that is not a known one
 * is 404, so no arbitrary path ever reaches the queue files.
 */
export function resolveWorkspace(user: AuthUser, requested?: string): string {
  if (!requested) return user.workspace;
  if (requested === user.id || path.resolve(requested) === path.resolve(user.workspace)) return user.workspace;
  if (user.role !== 'admin') throw new ApiError(403, 'Keine Berechtigung für dieses Konto');
  const byId = (loadUsers()?.users ?? []).find((u) => u.id === requested);
  const target = byId ? getUserWorkspace(byId.id) : queueWorkspaces(user.workspace).find((ws) => path.resolve(ws) === path.resolve(requested));
  if (!target) throw new ApiError(404, 'Konto nicht gefunden');
  return target;
}

/** Whether a captcha holds the account: its own stop or, in shared scope, the hold stamped on it. */
export function captchaHolds(workspace: string): boolean {
  return captchaHeld(readQueue(workspace), readPublishLimit().scope === 'shared');
}
