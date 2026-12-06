import { type NextRequest } from 'next/server';
import { ApiError } from '@/lib/security/validation';
import { decodeJwt } from '@/lib/auth/jwt';
import { loadUsers, ensureJwtSecret, getUserWorkspace } from '@/lib/yaml/users';

export interface AuthUser {
  id: string;
  email: string;
  role: string;
  display_name: string;
  workspace: string;
}

/**
 * Extract Bearer token from request, decode JWT, load user from users.yaml,
 * and verify token_version matches. Returns authenticated user with workspace path.
 */
export async function getCurrentUser(request: NextRequest): Promise<AuthUser> {
  const authHeader = request.headers.get('authorization');
  let token: string | null = null;
  if (authHeader?.startsWith('Bearer ')) {
    token = authHeader.slice(7);
  }

  if (!token) {
    // Keep "setup required" distinct from a plain missing token
    const data = loadUsers();
    if (!data || !data.users?.length) {
      throw new ApiError(401, 'Einrichtung erforderlich – noch keine Nutzer angelegt');
    }
    throw new ApiError(
      401,
      'Anmeldung erforderlich',
    );
  }

  return getUserFromToken(token);
}

/**
 * Validate a raw JWT against the LIVE user record: the user must still exist and the
 * token_version must match. The role and workspace come from users.yaml, never the claims.
 */
export function getUserFromToken(token: string): AuthUser {
  const data = loadUsers();
  if (!data || !data.users?.length) {
    throw new ApiError(401, 'Einrichtung erforderlich – noch keine Nutzer angelegt');
  }

  const secret = ensureJwtSecret(data);
  const payload = decodeJwt(token, secret);

  const userId = payload.sub;
  const user = data.users.find((u) => u.id === userId);
  if (!user) {
    throw new ApiError(401, 'Nutzer nicht gefunden');
  }

  // payload.tv may be absent on tokens issued before token_version was introduced
  if ((payload.tv ?? 0) !== (user.token_version ?? 0)) {
    throw new ApiError(401, 'Token ungültig geworden');
  }

  return {
    id: user.id,
    email: user.email,
    role: user.role,
    display_name: user.display_name ?? '',
    workspace: getUserWorkspace(userId),
  };
}

/**
 * Throw 403 if user is not an admin.
 */
export function requireAdmin(user: AuthUser): void {
  if (user.role !== 'admin') {
    throw new ApiError(403, 'Administratorrechte erforderlich');
  }
}
