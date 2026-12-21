import { handleApiError } from '@/lib/api/error-handler';
import { NextRequest, NextResponse } from 'next/server';
import { loginSchema } from '@/validation/schemas';
import { loadUsers, ensureJwtSecret } from '@/lib/yaml/users';
import { verifyPassword, getDummyHash } from '@/lib/auth/password';
import { createJwt, createRefreshToken } from '@/lib/auth/jwt';
import { REFRESH_COOKIE, REFRESH_COOKIE_OPTIONS, REFRESH_MAX_AGE_SECONDS, ACCESS_COOKIE, ACCESS_COOKIE_OPTIONS } from '@/lib/auth/cookies';
import { loginLimiter, getClientIp } from '@/lib/auth/rate-limiter';
import { readJsonBody } from '@/lib/api/request-body';

export async function POST(request: NextRequest) {
  try {
    const body = await readJsonBody(request);
    const parsed = loginSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { detail: parsed.error.issues[0]?.message ?? 'Ungültige Eingabe' },
        { status: 400 },
      );
    }

    const { email, password, rememberMe } = parsed.data;

    const clientIp = getClientIp(request);
    loginLimiter.check(`${clientIp}:${email}`);

    const data = loadUsers();
    if (!data || !data.users?.length) {
      return NextResponse.json(
        { detail: 'Mehrbenutzermodus nicht aktiviert' },
        { status: 400 },
      );
    }

    const secret = ensureJwtSecret(data);
    const user = data.users.find((u) => u.email === email);
    // Compare even for an unknown e-mail (against a dummy hash): same work, same answer
    const passwordOk = await verifyPassword(password, user?.password_hash ?? await getDummyHash());
    if (!user || !passwordOk) {
      return NextResponse.json(
        { detail: 'E-Mail oder Passwort ist falsch' },
        { status: 401 },
      );
    }
    loginLimiter.reset(`${clientIp}:${email}`);
    const token = createJwt(user, secret);
    const refreshToken = createRefreshToken(user, secret, !!rememberMe);

    const response = NextResponse.json({
      token,
      user: {
        id: user.id,
        email: user.email,
        role: user.role,
        display_name: user.display_name ?? '',
      },
    });

    response.cookies.set(REFRESH_COOKIE, refreshToken, {
      ...REFRESH_COOKIE_OPTIONS,
      ...(rememberMe ? { maxAge: REFRESH_MAX_AGE_SECONDS } : {}),
    });
    response.cookies.set(ACCESS_COOKIE, token, ACCESS_COOKIE_OPTIONS);

    return response;
  } catch (error) {
    return handleApiError(error);
  }
}
