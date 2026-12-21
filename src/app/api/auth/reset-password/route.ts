import { handleApiError } from '@/lib/api/error-handler';
import { NextRequest, NextResponse } from 'next/server';
import { loadUsers, saveUsers, getUserWorkspace } from '@/lib/yaml/users';
import { writeUserConfig, isEnvPlaceholder } from '@/lib/yaml/config';
import { revokeSessions } from '@/lib/auth/revoke-sessions';
import bcrypt from 'bcryptjs';
import crypto from 'crypto';

export async function POST(request: NextRequest) {
  try {
    const body = await request.json().catch(() => ({}));
    const { token, password } = body as { token?: string; password?: string };

    if (!token || !password) {
      return NextResponse.json({ detail: 'Token und Passwort erforderlich' }, { status: 400 });
    }

    if (password.length < 8) {
      return NextResponse.json({ detail: 'Das Passwort muss mindestens 8 Zeichen lang sein' }, { status: 400 });
    }

    const data = await loadUsers();
    if (!data) {
      return NextResponse.json({ detail: 'Nutzerverwaltung nicht gefunden' }, { status: 500 });
    }

    // Find user by reset token hash
    const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
    const target = data.users?.find((u) => {
      const rec = u as unknown as Record<string, unknown>;
      return rec.reset_token_hash === tokenHash;
    });

    if (!target) {
      return NextResponse.json({ detail: 'Link zum Zurücksetzen ungültig oder abgelaufen' }, { status: 400 });
    }

    // Check expiry
    const rec = target as unknown as Record<string, unknown>;
    const expires = rec.reset_token_expires as string | undefined;
    if (expires && new Date(expires).getTime() < Date.now()) {
      // Clean up expired token
      delete rec.reset_token_hash;
      delete rec.reset_token_expires;
      await saveUsers(data);
      return NextResponse.json({ detail: 'Link zum Zurücksetzen abgelaufen' }, { status: 400 });
    }
    // The bot expands ${VAR} login values from the server environment: admins only
    if (target.role !== 'admin' && isEnvPlaceholder(password)) {
      return NextResponse.json({ detail: 'Das Passwort darf kein ${…}-Platzhalter sein.' }, { status: 400 });
    }
    // Set new password
    target.password_hash = await bcrypt.hash(password, 12);

    // Keep the KA bot login (config.yaml) 1:1 in sync with the app password.
    writeUserConfig(getUserWorkspace(target.id), { login: { password } });

    // Invalidate all sessions and push devices (lost-phone protection)
    await revokeSessions(target, getUserWorkspace(target.id));

    // Remove reset token
    delete rec.reset_token_hash;
    delete rec.reset_token_expires;

    await saveUsers(data);

    return NextResponse.json({ message: 'Passwort geändert' });
  } catch (error) {
    return handleApiError(error);
  }
}
