import { handleApiError } from '@/lib/api/error-handler';
import { NextRequest, NextResponse } from 'next/server';
import { getCurrentUser } from '@/lib/auth/middleware';
import { startVncLogin, stopVncLogin, getVncSession, getVncKioskPort, isVncLoggedIn, touchVncWindow, shouldReapVncSession } from '@/lib/vnc/lifecycle';
import { insertTextIntoBrowser } from '@/lib/browser/cdp';
import { clearLoginLoop, getLoginLoop } from '@/lib/vnc/loop-state';
import { isWorkspaceJobRunning, isWorkspaceLoginRequired, runningJobCdpPort } from '@/lib/bot/jobs';
import { readMergedConfig } from '@/lib/yaml/config';
import { hasNativeDisplay, resolveBrowserMode, runsOnVncDisplay } from '@/lib/bot/browser-mode';
import { isVncStackAvailable } from '@/lib/vnc/stack';

const MAX_PASTE_LENGTH = 4096;

// Start a VNC login session for the authenticated user's workspace
export async function POST(request: NextRequest) {
  try {
    const user = await getCurrentUser(request);
    if (!user) {
      return NextResponse.json({ detail: 'Anmeldung erforderlich' }, { status: 401 });
    }

    // Without Xvnc the start can only fail: answer at once and name the way forward for this host.
    if (!isVncStackAvailable()) {
      const detail = hasNativeDisplay()
        ? 'Auf diesem Rechner gibt es kein VNC-Anmeldefenster. Zum Anmelden einen Bot-Befehl starten: Im Browser-Modus „Immer sichtbar (VNC)“ öffnet der Bot dafür ein normales Chrome-Fenster.'
        : 'VNC ist nicht installiert (Xvnc fehlt). Bitte install.sh --update ausführen oder das Docker-Image verwenden.';
      return NextResponse.json({ detail }, { status: 409 });
    }

    const session = await startVncLogin(user.workspace);
    return NextResponse.json({ token: session.token, status: session.status });
  } catch (error) {
    return handleApiError(error);
  }
}

// Get the current VNC session status for the authenticated user's workspace
export async function GET(request: NextRequest) {
  try {
    const user = await getCurrentUser(request);
    if (!user) {
      return NextResponse.json({ detail: 'Anmeldung erforderlich' }, { status: 401 });
    }

    // jobRunning tells the client to treat an open window as a read-only viewer:
    // the bot's own visible browser runs on this display, so it must not be torn down.
    const jobRunning = isWorkspaceJobRunning(user.workspace);

    // Client heartbeat: ?open=1 means the login window is currently open → keep alive.
    if (request.nextUrl.searchParams.get('open') === '1') {
      touchVncWindow(user.workspace);
    }
    // Browser mode drives where "Chrome öffnen" controls appear:
    // headless → nowhere; auto → only on login-required; visible → always.
    const mode = resolveBrowserMode(readMergedConfig(user.workspace));
    // visibleOnDisplay is the single source of truth for "visible runs happen on this display"
    // (visible + no native display). The client must NOT recompute it from mode alone —
    // it can't see hasNativeDisplay() — so it drives the auto-close teardown guard from this.
    const visibleOnDisplay = runsOnVncDisplay(mode);
    // Idle reap (same rule as the background reaper): skipped in visible mode; AUTO/headless close the kiosk once idle.
    if (await shouldReapVncSession(user.workspace)) {
      await stopVncLogin(user.workspace);
    }
    // loginRequired drives the auto-mode section: show it only while a login is pending.
    const loginRequired = isWorkspaceLoginRequired(user.workspace);
    const session = getVncSession(user.workspace);
    if (session) {
      const loggedIn = await isVncLoggedIn(user.workspace);
      // A successful login ends the loop report: nothing left to explain.
      if (loggedIn) clearLoginLoop(user.workspace);
      return NextResponse.json({ status: session.status, token: session.token, loggedIn, jobRunning, mode, visibleOnDisplay, loginRequired, loginLoop: getLoginLoop(user.workspace) });
    }
    return NextResponse.json({ status: 'none', loggedIn: false, jobRunning, mode, visibleOnDisplay, loginRequired, loginLoop: getLoginLoop(user.workspace) });
  } catch (error) {
    return handleApiError(error);
  }
}

// Paste text into the focused field of the browser on the workspace's VNC display via CDP: the
// kiosk (login) browser, or the bot's own browser during a visible run (e.g. an SMS code).
// The clipboard is read client-side and forwarded here — it never reaches KA directly.
export async function PUT(request: NextRequest) {
  try {
    const user = await getCurrentUser(request);
    if (!user) {
      return NextResponse.json({ detail: 'Anmeldung erforderlich' }, { status: 401 });
    }

    const session = getVncSession(user.workspace);
    const port = getVncKioskPort(user.workspace) ?? runningJobCdpPort(user.workspace);
    if (!session || session.status !== 'ready' || port === undefined) {
      return NextResponse.json({ detail: 'Keine aktive VNC-Sitzung.' }, { status: 409 });
    }

    const body = await request.json().catch(() => ({}));
    const text = typeof body?.text === 'string' ? body.text : '';
    if (!text) {
      return NextResponse.json({ detail: 'Kein Text zum Einfügen.' }, { status: 400 });
    }
    if (text.length > MAX_PASTE_LENGTH) {
      return NextResponse.json({ detail: 'Text zu lang.' }, { status: 400 });
    }

    await insertTextIntoBrowser(port, text);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return handleApiError(error);
  }
}

// Stop and clean up the VNC session for the authenticated user's workspace
export async function DELETE(request: NextRequest) {
  try {
    const user = await getCurrentUser(request);
    if (!user) {
      return NextResponse.json({ detail: 'Anmeldung erforderlich' }, { status: 401 });
    }

    // Guard: never tear down while a bot job runs (or waits at a login wall) on this display.
    // Closing the viewer window then only hides it; the session lives until the job ends.
    if (isWorkspaceJobRunning(user.workspace)) {
      return NextResponse.json({ ok: true, skipped: 'job-running' });
    }

    await stopVncLogin(user.workspace);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return handleApiError(error);
  }
}
