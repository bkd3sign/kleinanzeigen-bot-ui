import { handleApiError } from '@/lib/api/error-handler';
import { NextRequest, NextResponse } from 'next/server';
import { configUpdateSchema } from '@/validation/schemas';
import { getCurrentUser } from '@/lib/auth/middleware';
import { readMergedConfig, writeUserConfig, isEnvPlaceholder, USER_CONFIG_KEYS } from '@/lib/yaml/config';
import { getUserWorkspace, loadUsers, saveUsers, isEmailTaken, ensureJwtSecret } from '@/lib/yaml/users';
import { readPublishLimit, autoRestartOn, autoRestartDelay, type PublishLimitSettings } from '@/lib/publish-throttle/settings';
import { releaseNow, resumeAccount, freeWaitingMfaReservations } from '@/lib/publish-throttle/runtime';
import { queueWorkspaces } from '@/lib/publish-throttle/accounts';
import { initScheduler } from '@/lib/bot/scheduler';
import { resolveBrowserMode } from '@/lib/bot/browser-mode';
import { clearAutoVisible } from '@/lib/bot/auto-visible';
import { hashPassword } from '@/lib/auth/password';
import { revokeSessions } from '@/lib/auth/revoke-sessions';
import { createJwt, createRefreshToken } from '@/lib/auth/jwt';
import { REFRESH_COOKIE, REFRESH_COOKIE_OPTIONS, ACCESS_COOKIE, ACCESS_COOKIE_OPTIONS } from '@/lib/auth/cookies';
import { z } from 'zod';

const emailSchema = z.string().email();

// Placeholder the GET handler returns instead of the real password, so the
// stored credential never leaves the server. PUT treats it as "unchanged".
const MASKED_PASSWORD = '••••••••';

/** Settings back to the stored snake_case block the PUT accepts. */
function toStoredPublishLimit(s: PublishLimitSettings) {
  return {
    enabled: s.enabled, per_window: s.perWindow, window_hours: s.windowHours, scope: s.scope,
    resume_at_percent: s.resumeAtPercent, captcha_resume_hours: s.captchaResumeHours,
  };
}

export async function GET(request: NextRequest) {
  try {
    const user = await getCurrentUser(request);
    if (!user) {
      return NextResponse.json({ detail: 'Anmeldung erforderlich' }, { status: 401 });
    }

    const config = readMergedConfig(user.workspace);
    if (!Object.keys(config).length) {
      return NextResponse.json({});
    }

    const login = (config.login as Record<string, string>) ?? {};
    // Per-user keys (mirrors USER_CONFIG_KEYS) — readable by everyone via the
    // Account page; the password is masked so the secret never leaves the server.
    const userPayload = {
      ad_defaults: config.ad_defaults ?? {},
      login: {
        username: login.username ?? '',
        password: login.password ? MASKED_PASSWORD : '',
      },
    };

    // Server-wide keys affect every workspace and are admin-only — non-admins
    // never receive them (same authorization contract as PUT).
    if (user.role !== 'admin') {
      return NextResponse.json(userPayload);
    }

    const ai = (config.ai as Record<string, unknown>) ?? {};
    return NextResponse.json({
      ...userPayload,
      publishing: config.publishing ?? {},
      deleting: config.deleting ?? {},
      timeouts: config.timeouts ?? {},
      download: config.download ?? {},
      update_check: config.update_check ?? {},
      diagnostics: config.diagnostics ?? {},
      // The api_key is a secret — never leave the server. Mask it like the
      // password; siblings (model, prompts, referer, app_name) pass through so
      // the client can edit and write them back without losing fields.
      ai: { ...ai, api_key: ai.api_key ? MASKED_PASSWORD : '' },
      // Browser config — only the mode field is surfaced in the UI; the full
      // object is round-tripped so sibling keys (arguments, binary_location, …)
      // are never lost on save.
      browser: config.browser ?? {},
      // Publish limit plus read-only facts the settings UI needs (the client cannot read config or users files).
      publish_limit: toStoredPublishLimit(readPublishLimit()),
      publish_limit_meta: {
        accounts: Math.max(1, loadUsers()?.users.length ?? 1),
        auto_restart: autoRestartOn(),
        restart_delay: autoRestartDelay(),
      },
    });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function PUT(request: NextRequest) {
  try {
    const user = await getCurrentUser(request);
    if (!user) {
      return NextResponse.json({ detail: 'Anmeldung erforderlich' }, { status: 401 });
    }

    const body = await request.json().catch(() => ({}));
    const parsed = configUpdateSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { detail: parsed.error.issues[0]?.message ?? 'Ungültige Eingabe' },
        { status: 400 },
      );
    }

    const updates = parsed.data as Record<string, unknown>;

    // Server-wide keys (publishing, deleting, …) live in the root config.yaml and
    // affect every workspace, so only admins may change them. The per-account keys
    // (login/ad_defaults) are editable by everyone via the Account page.
    if (user.role !== 'admin' && Object.keys(updates).some((key) => !USER_CONFIG_KEYS.has(key))) {
      return NextResponse.json(
        { detail: 'Diese Einstellungen gelten für alle Workspaces und dürfen nur von Administratoren geändert werden.' },
        { status: 403 },
      );
    }

    // Restore the stored AI api_key when the field was left masked or empty, so
    // an unchanged form never wipes the secret (same contract as the password).
    const aiUpdate = updates.ai as Record<string, unknown> | undefined;
    if (aiUpdate) {
      const submittedKey = aiUpdate.api_key;
      if (!submittedKey || submittedKey === MASKED_PASSWORD) {
        const currentAi = (readMergedConfig(user.workspace).ai ?? {}) as Record<string, unknown>;
        aiUpdate.api_key = currentAi.api_key ?? '';
      }
    }

    const loginUpdate = updates.login as Record<string, string> | undefined;

    // ${VAR} placeholders are expanded by the bot from the server environment,
    // so only admins may set them.
    if (
      user.role !== 'admin' &&
      (isEnvPlaceholder(loginUpdate?.username) || isEnvPlaceholder(loginUpdate?.password))
    ) {
      return NextResponse.json(
        { detail: 'Umgebungsvariablen-Platzhalter dürfen nur von Administratoren verwendet werden.' },
        { status: 403 },
      );
    }

    // A real password change = client sent a non-empty, non-masked value.
    // Env-var placeholders (${VAR}) are managed by the bot, never synced to
    // the app login.
    const submittedPassword = loginUpdate?.password;
    const newPassword = submittedPassword
      && submittedPassword !== MASKED_PASSWORD
      && !isEnvPlaceholder(submittedPassword)
      ? submittedPassword
      : null;

    // Restore the stored password when the field was left masked or empty, so
    // an unchanged form never wipes the credential. A typed placeholder is kept
    // as-is (not restored), so env-var externalization survives an edit.
    if (loginUpdate && (!submittedPassword || submittedPassword === MASKED_PASSWORD)) {
      const currentLogin = (readMergedConfig(user.workspace).login ?? {}) as Record<string, string>;
      loginUpdate.password = currentLogin.password ?? '';
    }

    // The KA login (config.yaml) doubles as the GUI account login — keep both
    // 1:1 in sync. An env-var placeholder username is bot-managed: leave it in
    // config.yaml but never validate or sync it to the app login.
    const submittedUsername = loginUpdate?.username?.trim();
    const usernameIsPlaceholder = isEnvPlaceholder(submittedUsername);
    const newEmail = usernameIsPlaceholder ? undefined : submittedUsername;
    const emailChanged = !!newEmail && newEmail !== user.email;

    if (emailChanged) {
      // The username doubles as the GUI login email, which requires a valid
      // address — reject before writing so the user can't lock themselves out.
      if (!emailSchema.safeParse(newEmail).success) {
        return NextResponse.json(
          { detail: 'Ungültige E-Mail-Adresse' },
          { status: 400 },
        );
      }

      // Reject a duplicate email before writing anything, so config.yaml and
      // users.yaml can never drift apart on a rejected change.
      const existing = loadUsers();
      const collision = isEmailTaken(existing?.users ?? [], newEmail!, { excludeId: user.id });
      if (collision) {
        return NextResponse.json(
          { detail: 'Diese E-Mail wird bereits von einem anderen Benutzer verwendet.' },
          { status: 409 },
        );
      }
    }

    // Write config (auto-splits user vs server keys in multi-user mode)
    const previousMode = resolveBrowserMode(readMergedConfig(user.workspace));
    const previousSettings = updates.publish_limit === undefined ? null : readPublishLimit();
    const previousLimit = previousSettings && JSON.stringify(previousSettings);
    writeUserConfig(user.workspace, updates);

    // New limits apply at once to the ads that wait: what the settings allow now starts without waiting for the old timer.
    let started = 0;
    const flipped = previousSettings !== null && readPublishLimit().enabled !== previousSettings.enabled;
    // Stops, holds, marks and failure counts of the other period are history: either way the queues start clean (admin pause and quota stops stay).
    if (flipped) for (const ws of queueWorkspaces()) await resumeAccount(ws);
    if (flipped && !readPublishLimit().enabled) await freeWaitingMfaReservations();
    if (previousLimit !== null && JSON.stringify(readPublishLimit()) !== previousLimit) {
      for (const released of (await releaseNow('settings')).values()) if (released.jobs.length > 0) started += released.release.files.length;
    }
    // The cron expressions are read in another time zone with the switch on than off: the schedules are registered again.
    if (flipped) initScheduler();

    // The learned AUTO preference ("visible for 7 days") belongs to the old browser mode, which is
    // server-wide: after a change every workspace starts fresh.
    if (updates.browser && resolveBrowserMode(readMergedConfig(user.workspace)) !== previousMode) {
      const workspaces = new Set([user.workspace, ...(loadUsers()?.users ?? []).map((u) => getUserWorkspace(u.id))]);
      await Promise.all([...workspaces].map((ws) => clearAutoVisible(ws)));
    }

    // Sync login changes to the app account (users.yaml) so GUI + KA stay 1:1.
    let reissue: { token: string; refreshToken: string } | null = null;
    if (newPassword || emailChanged) {
      const usersData = loadUsers();
      const userEntry = usersData?.users.find((u) => u.id === user.id);
      if (usersData && userEntry) {
        if (newPassword) {
          userEntry.password_hash = await hashPassword(newPassword);
          // Other devices are signed out and lose push; this session continues on fresh tokens
          await revokeSessions(userEntry, user.workspace);
        }
        if (emailChanged) userEntry.email = newEmail!;
        saveUsers(usersData);
        if (newPassword) {
          const secret = ensureJwtSecret(usersData);
          reissue = { token: createJwt(userEntry, secret), refreshToken: createRefreshToken(userEntry, secret, false) };
        }
      }
    }

    const response = NextResponse.json({ status: 'ok', started });
    if (reissue) {
      response.cookies.set(REFRESH_COOKIE, reissue.refreshToken, REFRESH_COOKIE_OPTIONS);
      response.cookies.set(ACCESS_COOKIE, reissue.token, ACCESS_COOKIE_OPTIONS);
    }
    return response;
  } catch (error) {
    return handleApiError(error);
  }
}
