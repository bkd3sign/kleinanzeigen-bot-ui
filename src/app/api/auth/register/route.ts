import { handleApiError } from '@/lib/api/error-handler';
import { NextRequest, NextResponse } from 'next/server';
import { registerSchema } from '@/validation/schemas';
import { loadUsers, saveUsers, ensureJwtSecret, generateUserId, createUserWorkspace, migrateOwnerToMultiUser, isEmailTaken } from '@/lib/yaml/users';
import { hashPassword } from '@/lib/auth/password';
import { createJwt, createRefreshToken } from '@/lib/auth/jwt';
import { REFRESH_COOKIE, REFRESH_COOKIE_OPTIONS, ACCESS_COOKIE, ACCESS_COOKIE_OPTIONS } from '@/lib/auth/cookies';
import { registerLimiter, getClientIp } from '@/lib/auth/rate-limiter';
import { loadBotDefaults, writeConfig, isEnvPlaceholder } from '@/lib/yaml/config';
import crypto from 'crypto';
import { readJsonBody } from '@/lib/api/request-body';

export async function POST(request: NextRequest) {
  try {
    const body = await readJsonBody(request);
    const parsed = registerSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { detail: parsed.error.issues[0]?.message ?? 'Ungültige Eingabe' },
        { status: 400 },
      );
    }

    const { email, password, display_name, invite_token } = parsed.data;

    // Rate limit by IP
    const clientIp = getClientIp(request);
    registerLimiter.check(clientIp);

    // The bot expands ${VAR} login values from the server environment
    if (isEnvPlaceholder(password)) {
      return NextResponse.json({ detail: 'Das Passwort darf kein ${…}-Platzhalter sein.' }, { status: 400 });
    }

    // No await may sit between loadUsers() and saveUsers(): concurrent registrations would overwrite each other
    const passwordHash = await hashPassword(password);

    const data = loadUsers() ?? { users: [], invites: [] };
    const users = [...(data.users ?? [])];
    // Copy: loadUsers() returns the shared cache, which must stay untouched until the save succeeds
    const invites = [...(data.invites ?? [])];

    // Check uniqueness: case-insensitive email and the derived workspace id
    if (isEmailTaken(users, email, { checkId: true })) {
      return NextResponse.json({ detail: 'E-Mail-Adresse ist bereits registriert' }, { status: 409 });
    }

    // Validate invite token
    if (!invite_token) {
      return NextResponse.json({ detail: 'Einladungslink erforderlich' }, { status: 400 });
    }
    const tokenHash = crypto.createHash('sha256').update(invite_token).digest('hex');
    const inviteIdx = invites.findIndex((i) => i.token_hash === tokenHash);
    if (inviteIdx === -1) {
      return NextResponse.json(
        { detail: 'Einladungslink ungültig oder bereits verwendet' },
        { status: 400 },
      );
    }
    const invite = invites[inviteIdx];
    if (new Date() > new Date(invite.expires_at)) {
      return NextResponse.json({ detail: 'Einladungslink abgelaufen' }, { status: 400 });
    }
    invites.splice(inviteIdx, 1);

    // Create user
    const userId = generateUserId(email);
    const newUser = {
      id: userId,
      email,
      password_hash: passwordHash,
      role: 'user' as const,
      display_name: display_name || email.split('@')[0],
      created_at: new Date().toISOString(),
    };
    users.push(newUser);
    // Check if transitioning from single to multi-user
    const wasOwnerAlone = users.length === 2; // just added the 2nd user
    const ownerId = users[0]?.id;

    // Migrate owner data first: a failing migration must not leave a half-registered user
    // (nothing is written to users.yaml or the shared cache yet). Migration is idempotent.
    if (wasOwnerAlone && ownerId) {
      migrateOwnerToMultiUser(ownerId);
    }
    const next = { ...data, users, invites };
    const secret = ensureJwtSecret(next);
    saveUsers(next);

    // Create workspace for new user
    const ws = createUserWorkspace(userId);

    // User config: only login + ad_defaults (server config stays on root).
    // Use live bot defaults as base for ad_defaults so new bot fields are included.
    const botDefaults = loadBotDefaults();
    const userConfig = {
      login: {
        username: email,
        password,
      },
      ad_defaults: {
        ...(botDefaults.ad_defaults as Record<string, unknown>),
        contact: {
          name: display_name || email.split('@')[0],
          street: '',
          zipcode: '',
          location: '',
          phone: '',
        },
      },
    };
    writeConfig(ws, userConfig);

    const token = createJwt(newUser, secret);
    const refreshToken = createRefreshToken(newUser, secret, false);
    const response = NextResponse.json({
      token,
      user: {
        id: newUser.id,
        email: newUser.email,
        role: newUser.role,
        display_name: newUser.display_name,
      },
    });
    response.cookies.set(REFRESH_COOKIE, refreshToken, REFRESH_COOKIE_OPTIONS);
    response.cookies.set(ACCESS_COOKIE, token, ACCESS_COOKIE_OPTIONS);
    return response;
  } catch (error) {
    return handleApiError(error);
  }
}
