'use client';

import { useCallback, useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api/client';
import type { LoginLoopState } from '@/lib/vnc/loop-state';
import { hasMessagesView } from '@/lib/messaging/status-view';
import { useToast } from '@/components/ui';

interface VncStatusResponse {
  status: 'none' | 'starting' | 'ready' | 'error';
  token?: string;
  loggedIn?: boolean;
  /** A bot job runs (or waits at a login wall) on this display — treat the window as a read-only viewer. */
  jobRunning?: boolean;
  /** Configured browser mode — drives where "Chrome öffnen" controls appear. */
  mode?: 'auto' | 'headless' | 'visible';
  /** Visible runs happen on this VNC display (the bot's own browser) — server-computed from mode +
   *  hasNativeDisplay. Authoritative; the client can't derive it from mode alone. */
  visibleOnDisplay?: boolean;
  /** The workspace's newest job is waiting for a manual login (auto mode). */
  loginRequired?: boolean;
  /** The last login attempt ran into a Kleinanzeigen redirect loop (see loop-state). */
  loginLoop?: LoginLoopState;
}

export interface UseVncLogin {
  /** Whether the embedded login window should be visible. */
  modalOpen: boolean;
  /** Token routing noVNC to this workspace's Xvnc instance (null when no session). */
  token: string | null;
  /** A start/teardown request is in flight. */
  busy: boolean;
  /** A finished login is being handed to messaging (the window just closed) — show „Verbinde …“. */
  adopting: boolean;
  /** A VNC session exists for this workspace (starting or ready). */
  active: boolean;
  /** Configured browser mode. undefined until the status query first resolves
   *  (lets callers avoid a render flash before the mode is known). */
  mode: 'auto' | 'headless' | 'visible' | undefined;
  /** The workspace's newest job is waiting for a manual login (drives auto-mode section). */
  loginRequired: boolean;
  /** A bot job runs on this display — the window is a read-only viewer. */
  jobRunning: boolean;
  /** Start a fresh session and open the window. */
  start: () => Promise<void>;
  /** Open the window for an already-active session, or start one if none exists. */
  openWindow: () => void;
  /** Close the viewer. In visible mode this only hides it (the display stays up);
   *  in auto/headless mode it also tears the session down. */
  close: () => Promise<void>;
  /** Explicitly stop the session (kill the browser), regardless of mode ("Beenden"). */
  stop: () => Promise<void>;
}

const VNC_QUERY_KEY = ['vnc-status'];
const MESSAGING_STATUS_KEY = ['messaging-status'];
// Adoption on the server is bounded (3 s); a slow network may need a moment more.
const ADOPT_POLL_TRIES = 5;
const ADOPT_POLL_MS = 1000;
const sleep = (ms: number): Promise<void> => new Promise(resolve => setTimeout(resolve, ms));

// Consecutive logged-in polls required before auto-closing the recovery window: the VNC browser's URL can briefly
// match isLoggedInUrl during a redirect hop, and the wait gives the browser time to persist the session cookies.
const LOGIN_CONFIRM_POLLS = 2;

// Escape-hatch deadline for the connecting state. MUST exceed the server's cold-start CDP
// wait (CDP_COLD_START_TIMEOUT_MS = 90s in lifecycle.ts) plus a poll interval, so a
// legitimately slow cold start is never closed before the server resolves.
const VNC_CONNECTING_TIMEOUT_MS = 120_000;

/** What the last login attempt ran into at Kleinanzeigen (redirect loop), from the shared status query. */
export function useVncLoginLoop(): LoginLoopState | undefined {
  // Reads the cache of useVncLogin's polling query; never fetches by itself.
  const { data } = useQuery<VncStatusResponse>({ queryKey: VNC_QUERY_KEY, enabled: false });
  return data?.loginLoop;
}

/**
 * Manage the per-workspace VNC login session: start, poll status, auto-detect a successful manual login, and tear down.
 * Shared by the job-detail banner and the jobs-overview status control (one polling query).
 * @param onLoginSuccess optional caller action after login is detected (e.g. re-run the job); must be stable (useCallback).
 */
export function useVncLogin(onLoginSuccess?: () => void): UseVncLogin {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [modalOpen, setModalOpen] = useState(false);
  const [token, setToken] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // The server adopts a finished login while the window closes; the messaging view must wait for it.
  const [adopting, setAdopting] = useState(false);
  // Whether this window was opened for login recovery (start) vs. just viewing (openWindow).
  // Only the recovery flow auto-closes + re-runs the job once logged in; viewing stays open.
  const [autoCloseOnLogin, setAutoCloseOnLogin] = useState(false);

  const { data, dataUpdatedAt } = useQuery<VncStatusResponse>({
    queryKey: VNC_QUERY_KEY,
    // ?open=1 is a heartbeat that keeps the session alive while the window is open;
    // without it the server reaps the idle session after a timeout.
    queryFn: () => api.get<VncStatusResponse>(modalOpen ? '/api/bot/vnc?open=1' : '/api/bot/vnc'),
    // Poll fast while the window is open (catch the login), slowly otherwise (keep
    // the status indicator fresh without hammering the CDP endpoint).
    refetchInterval: modalOpen ? 3000 : 8000,
  });

  // Count consecutive logged-in polls so a transient start-URL flash doesn't trigger a
  // premature auto-close. dataUpdatedAt advances on every successful refetch (even when
  // the payload is identical via structural sharing), so this counts polls reliably.
  const [loginStreak, setLoginStreak] = useState(0);
  useEffect(() => {
    if (!modalOpen || !autoCloseOnLogin) {
      setLoginStreak(0);
      return;
    }
    setLoginStreak(prev => (data?.loggedIn ? prev + 1 : 0));
  }, [dataUpdatedAt, modalOpen, autoCloseOnLogin, data?.loggedIn]);

  const active = data?.status === 'ready' || data?.status === 'starting';

  const invalidate = useCallback(() => {
    queryClient.invalidateQueries({ queryKey: VNC_QUERY_KEY });
  }, [queryClient]);

  // After the server adopted (or refused) a login: refetch the messaging status until it left
  // "not logged in", so the Nachrichten page shows the inbox without a manual reload. Polls only
  // when a login is expected and a messaging view is mounted; gives up after a few tries.
  const syncMessaging = useCallback(async (expectLogin: boolean) => {
    try {
      // Only a mounted Nachrichten view is refreshed (and polled): the global MfaOverlay observes this status
      // on every page, and job pages show nothing of it.
      const viewed = hasMessagesView(queryClient.getQueryCache().find({ queryKey: MESSAGING_STATUS_KEY }));
      for (let attempt = 0; viewed && attempt < ADOPT_POLL_TRIES; attempt++) {
        await queryClient.refetchQueries({ queryKey: MESSAGING_STATUS_KEY, type: 'active' });
        const status = queryClient.getQueryData<{ status: string }>(MESSAGING_STATUS_KEY)?.status;
        if (!expectLogin || !status || (status !== 'not_started' && status !== 'error')) break;
        if (attempt < ADOPT_POLL_TRIES - 1) await sleep(ADOPT_POLL_MS);
      }
      for (const key of ['responder-status', 'conversations']) {
        queryClient.invalidateQueries({ queryKey: [key] });
      }
    } finally {
      setAdopting(false);
    }
  }, [queryClient]);

  const startSession = useCallback(async (autoClose: boolean) => {
    if (busy) return;
    setBusy(true);
    setAutoCloseOnLogin(autoClose);
    // Open the window immediately in its connecting state instead of blocking on the POST
    // (a cold Chromium+Xvnc start can take many seconds). The token fills in when ready.
    setModalOpen(true);
    try {
      // POST resolves only once startVncLogin reached 'ready' (it awaits CDP) or throws, so
      // the returned session is always connectable — safe to surface its token directly.
      const res = await api.post<{ token: string }>('/api/bot/vnc');
      setToken(res.token);
      invalidate();
    } catch (e) {
      setModalOpen(false);
      setAutoCloseOnLogin(false);
      toast('error', e instanceof Error ? e.message : 'VNC-Login konnte nicht gestartet werden.');
    } finally {
      setBusy(false);
    }
  }, [busy, invalidate, toast]);

  // Login-recovery entry (banner): close + re-run the job once logged in.
  const start = useCallback(() => startSession(true), [startSession]);

  // Viewing entry (jobs bar / pill / running-job modal): keep the window open.
  const openWindow = useCallback(() => {
    // Idempotent: if the window is already open (connecting or showing), repeated clicks
    // from any button must not start a second browser on the shared profile.
    if (modalOpen || busy) return;
    setAutoCloseOnLogin(false);
    // An existing session (ready or still starting) or a visible-mode job already bringing up its browser on the VNC display:
    // just open the viewer, never spawn a second Chromium on the shared profile. The token is surfaced by the ready-gated
    // sync effect once the backend is connectable, so a window opened mid-cold-start shows the connecting spinner.
    if (active || data?.jobRunning) {
      setModalOpen(true);
    } else {
      void startSession(false);
    }
  }, [modalOpen, busy, active, data?.jobRunning, startSession]);

  // Keep the local token in sync with the session token while the window is open: fills it after the optimistic connecting
  // state and updates it when the session changes (reopened after a reap/handover); not cleared on a momentary null.
  // Gated on status === 'ready': the token exists during cold start before the backend is routable, so the modal keeps the spinner.
  useEffect(() => {
    if (modalOpen && data?.status === 'ready' && data?.token && data.token !== token) {
      setToken(data.token);
    }
  }, [modalOpen, token, data?.status, data?.token]);

  // Escape hatch for the connecting state: if the session never becomes ready, surface an error and close. The grace period
  // exceeds the server's cold-start CDP wait (90s) plus a poll interval; cleared as soon as the token fills.
  useEffect(() => {
    if (!modalOpen || token) return;
    const timer = setTimeout(() => {
      toast('error', 'Browser konnte nicht gestartet werden — bitte erneut versuchen.');
      setModalOpen(false);
    }, VNC_CONNECTING_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [modalOpen, token, toast]);

  // Full teardown: hide the window and stop the session (kill Xvnc + Chromium); the server ignores this while a bot job runs.
  // The DELETE is also where the server adopts a login done in the window, so the messaging view refreshes after it returns.
  const teardown = useCallback(async () => {
    const loggedIn = !!data?.loggedIn;
    setModalOpen(false);
    setToken(null);
    if (loggedIn) setAdopting(true);
    try {
      await api.delete('/api/bot/vnc');
    } catch {
      // Best-effort: the session is reaped on idle / the next bot run anyway, but tell
      // the user the teardown request itself failed.
      toast('error', 'Browser-Sitzung konnte nicht beendet werden — wird automatisch bereinigt.');
    }
    invalidate();
    await syncMessaging(loggedIn);
  }, [data?.loggedIn, invalidate, syncMessaging, toast]);

  // Close the viewer window. In visible mode the display is meant to stay up (the user watches
  // the bot's runs there), so closing only HIDES it — the session lives on and is stopped
  // explicitly via stop() ("Beenden"). In auto/headless mode closing frees the browser.
  const close = useCallback(async () => {
    if (data?.visibleOnDisplay) { setModalOpen(false); return; }
    await teardown();
  }, [data?.visibleOnDisplay, teardown]);

  // Auto-close only when the window was opened for login recovery (start), once login succeeds: tear down the VNC browser,
  // notify and re-run the job. Viewing windows (openWindow) never auto-close; jobRunning guards a live bot run and
  // loginStreak requires the login to hold across polls.
  useEffect(() => {
    if (!modalOpen || data?.jobRunning || !autoCloseOnLogin) return;
    if (loginStreak < LOGIN_CONFIRM_POLLS) return;
    setModalOpen(false);
    setAutoCloseOnLogin(false);
    setToken(null);
    setAdopting(true);
    // Visible mode: the re-run opens the bot's own browser on this display, so it stays up. Headless/auto re-runs tear the VNC
    // session down; that DELETE is where the server adopts the login for messaging, so everything after it waits for it.
    // visibleOnDisplay is server-authoritative; never recompute here.
    const visibleOnDisplay = !!data?.visibleOnDisplay;
    void (async () => {
      if (!visibleOnDisplay) await api.delete('/api/bot/vnc').catch(() => { /* cleaned up next run */ });
      invalidate();
      await syncMessaging(true);
      toast('success', 'Anmeldung erkannt — Browser-Session ist jetzt aktiv.');
      onLoginSuccess?.();
    })();
  }, [modalOpen, loginStreak, data?.jobRunning, data?.visibleOnDisplay, autoCloseOnLogin, onLoginSuccess, invalidate, syncMessaging, toast]);

  return { modalOpen, token, busy, adopting, active: !!active, mode: data?.mode, loginRequired: !!data?.loginRequired, jobRunning: !!data?.jobRunning, start, openWindow, close, stop: teardown };
}
