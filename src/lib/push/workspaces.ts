import path from 'path';
import { loadUsers, getUserWorkspace, isMultiUser } from '@/lib/yaml/users';

/** Every workspace a push can belong to: the bot dir itself (single-user mode) plus each user's workspace. */
export function allWorkspaces(): string[] {
  const botDir = process.env.BOT_DIR || process.cwd();
  const all = new Set<string>([path.resolve(botDir)]);
  for (const user of loadUsers()?.users ?? []) all.add(path.resolve(getUserWorkspace(user.id)));
  return [...all];
}

/** Workspaces of the admin users, in multi-user mode only (single-user: the one user is the admin, see `adminWorkspaces`). */
export function adminWorkspaces(): string[] {
  const admins = (loadUsers()?.users ?? []).filter((u) => u.role === 'admin');
  return [...new Set(admins.map((u) => path.resolve(getUserWorkspace(u.id))))];
}

/** Admin workspaces other than `ws`; empty in single-user mode (nobody else to inform). */
export function otherAdminWorkspaces(ws: string): string[] {
  if (!isMultiUser()) return [];
  const own = path.resolve(ws);
  return adminWorkspaces().filter((w) => w !== own);
}

/** A display name that is safe to show or send: trimmed, never empty and never an e-mail address; null otherwise. */
export function safeLabel(displayName: string | undefined): string | null {
  const name = displayName?.trim() ?? '';
  return name === '' || name.includes('@') ? null : name;
}

/** Display name of the user owning `ws`; never an e-mail address (it ends up in a push payload). */
export function ownerLabel(ws: string): string {
  const own = path.resolve(ws);
  const user = (loadUsers()?.users ?? []).find((u) => path.resolve(getUserWorkspace(u.id)) === own);
  return safeLabel(user?.display_name) ?? 'Anderer Nutzer';
}
