'use client';

import { createContext, useCallback, useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import type { User } from '@/types/auth';
import { tryRefreshTokenDetailed } from '@/lib/api/client';
import { isTokenNearExpiry } from '@/lib/auth/token-utils';
import { broadcast, listenTabMessages } from '@/lib/pwa/tab-sync';
import { reloadPage } from '@/lib/pwa/reload';
import { runLogoutGuards } from '@/lib/pwa/logout-guards';
import { unsubscribeThisDevice, waitForHeal, withTimeout } from '@/lib/pwa/push-device';
import { clearUserCaches } from '@/lib/pwa/sw-client';
import { claimShares, deleteOwnedShares, rememberPendingShare, setShareViewer } from '@/lib/pwa/share-inbox';
import { PWA_USER_KEY } from '@/lib/pwa/draft-store';

// Sync interval: check server for role/profile changes every 30 seconds
const SYNC_INTERVAL_MS = 30_000;
// Every logout cleanup step is best effort: a dead network must never keep the user signed in.
const LOGOUT_STEP_TIMEOUT_MS = 3000;

interface AuthContextType {
  user: User | null;
  token: string | null;
  isLoading: boolean;
  login: (token: string, user: User) => void;
  /** Resolves true once signed out, false when a guard (unsaved input, pending offline drafts) kept the user here. */
  logout: () => Promise<boolean>;
  updateUser: (updates: Partial<User>) => void;
}

export const AuthContext = createContext<AuthContextType>({
  user: null,
  token: null,
  isLoading: true,
  login: () => {},
  logout: async () => true,
  updateUser: () => {},
});


export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const syncRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const initDoneRef = useRef(false);
  const router = useRouter();
  const queryClient = useQueryClient();

  // Clears all session state and cookies, then optionally redirects to login.
  // Stops the sync interval immediately to prevent stale syncUser calls after logout.
  // `notifyOtherWindows` is false for a logout that came from another window (no echo).
  const clearSession = useCallback((redirect = true, notifyOtherWindows = true) => {
    if (syncRef.current) {
      clearInterval(syncRef.current);
      syncRef.current = null;
    }
    setToken(null);
    setUser(null);
    localStorage.removeItem('token');
    localStorage.removeItem('user');
    // Client-side navigation keeps this cache alive: the next user on this device must never see this user's data.
    queryClient.clear();
    // The device no longer belongs to this user: the sessionless draft page must not act as them.
    localStorage.removeItem(PWA_USER_KEY);
    fetch('/api/auth/logout', { method: 'POST' }).catch(() => {});
    if (notifyOtherWindows) broadcast({ type: 'logout' });
    if (redirect) rememberPendingShare();
    // The share inbox belongs to the session that received the shares; unowned (logged-out) shares stay for the next sign-in.
    setShareViewer(null);
    void deleteOwnedShares();
    if (redirect) router.replace('/login');
  }, [router, queryClient]);

  /**
   * Sync user profile from server. Proactively refreshes the access token
   * when it is within REFRESH_THRESHOLD_MS of expiry.
   */
  const syncUser = useCallback(async (currentToken: string): Promise<boolean> => {
    let tokenToUse = currentToken;

    // Proactive refresh: if token expires soon, renew before the API call
    if (isTokenNearExpiry(currentToken)) {
      const refreshed = await tryRefreshTokenDetailed();
      if ('token' in refreshed) {
        tokenToUse = refreshed.token;
        setToken(refreshed.token);
      } else if (refreshed.error === 'invalid') {
        clearSession();
        return false;
      } else {
        // Offline or server restarting: the session is still good, the next interval tries again.
        return true;
      }
    }

    try {
      const res = await fetch('/api/auth/me', {
        headers: { Authorization: `Bearer ${tokenToUse}` },
        signal: AbortSignal.timeout(10000),
      });

      if (res.status === 401) {
        clearSession();
        return false;
      }

      if (!res.ok) return true;

      const serverUser: User = await res.json();

      setUser((prev) => {
        if (!prev) return prev;
        if (
          prev.role !== serverUser.role ||
          prev.display_name !== serverUser.display_name ||
          prev.email !== serverUser.email
        ) {
          const updated = { ...prev, ...serverUser };
          localStorage.setItem('user', JSON.stringify(updated));
          return updated;
        }
        return prev;
      });
      return true;
    } catch {
      // Network error or timeout — silently ignore, retry on next interval
      return true;
    }
  }, [clearSession]);

  // Stable refs so the one-time init closure always calls the latest callbacks
  // without needing them in the dependency array (which would re-fire init on
  // every router navigation in Next.js App Router).
  const syncUserRef = useRef(syncUser);
  const clearSessionRef = useRef(clearSession);
  syncUserRef.current = syncUser;
  clearSessionRef.current = clearSession;

  // Initial load: restore from localStorage and handle expired/near-expired tokens.
  // Runs exactly once per mount — initDoneRef prevents a second run if React
  // strict-mode or a dep change triggers the effect again.
  useEffect(() => {
    if (initDoneRef.current) return;
    initDoneRef.current = true;

    const init = async () => {
      const savedToken = localStorage.getItem('token');
      const savedUser = localStorage.getItem('user');

      if (savedToken && savedUser) {
        try {
          if (!isTokenNearExpiry(savedToken)) {
            // Always refresh on init so the kb_token access cookie is set before
            // any <img> requests fire. Falls back to savedToken if refresh fails.
            const refreshed = await tryRefreshTokenDetailed();
            const tokenToUse = 'token' in refreshed ? refreshed.token : savedToken;
            setToken(tokenToUse);
            setUser(JSON.parse(savedUser));
            await syncUserRef.current(tokenToUse);
          } else {
            // Token expired or near-expiry — try refresh before showing app
            const refreshed = await tryRefreshTokenDetailed();
            if ('token' in refreshed) {
              setToken(refreshed.token);
              setUser(JSON.parse(savedUser));
              await syncUserRef.current(refreshed.token);
            } else if (refreshed.error === 'network') {
              // Offline (e.g. /offline-draft opened without a connection): the stored session stays.
              setToken(savedToken);
              setUser(JSON.parse(savedUser));
            } else {
              // No valid refresh cookie — clear everything and let user log in again
              clearSessionRef.current(false);
            }
          }
        } catch {
          clearSessionRef.current(false);
        }
      }

      setIsLoading(false);
    };
    init();
  }, []);

  // Keep React token state in sync when client.ts or QueryProvider refreshes the token
  // (e.g. proactive focus-refresh from QueryProvider without going through syncUser)
  useEffect(() => {
    const handler = (e: Event) => {
      const newToken = (e as CustomEvent<string>).detail;
      if (newToken) setToken(newToken);
    };
    window.addEventListener('kb:token-refreshed', handler);
    return () => window.removeEventListener('kb:token-refreshed', handler);
  }, []);

  // Periodic sync while logged in — only when tab is visible
  useEffect(() => {
    if (syncRef.current) {
      clearInterval(syncRef.current);
      syncRef.current = null;
    }

    if (!token) return;

    syncRef.current = setInterval(() => {
      if (!document.hidden) syncUser(token);
    }, SYNC_INTERVAL_MS);

    const handleVisibility = () => {
      if (!document.hidden) syncUser(token);
    };
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      if (syncRef.current) {
        clearInterval(syncRef.current);
        syncRef.current = null;
      }
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [token, syncUser]);

  const login = useCallback((newToken: string, newUser: User) => {
    setShareViewer(newUser.id); // before anything reads a share: another user's shares read as gone
    setToken(newToken);
    setUser(newUser);
    localStorage.setItem('token', newToken);
    localStorage.setItem('user', JSON.stringify(newUser));
    broadcast({ type: 'login', userId: newUser.id });
  }, []);

  // Shares seen while signed in belong to this user (see share-inbox.ts).
  const userId = user?.id;
  useEffect(() => {
    if (!userId) return;
    // The offline draft page runs without the server: it needs to know whose drafts it may show (removed when the session ends).
    localStorage.setItem(PWA_USER_KEY, userId);
    setShareViewer(userId);
    void claimShares(userId);
  }, [userId]);

  // Order matters: guards ask first, a running push self-repair finishes (its POST must not land after the cleanup),
  // then this device's push record goes while the token is still valid, then the user's caches, and only then the session itself.
  const logout = useCallback(async (): Promise<boolean> => {
    if (!(await runLogoutGuards())) return false;
    if (userId) await withTimeout(waitForHeal(userId), LOGOUT_STEP_TIMEOUT_MS);
    await withTimeout(unsubscribeThisDevice(LOGOUT_STEP_TIMEOUT_MS), LOGOUT_STEP_TIMEOUT_MS);
    await withTimeout(clearUserCaches(), LOGOUT_STEP_TIMEOUT_MS);
    clearSession(false);
    return true;
  }, [clearSession, userId]);

  // Signals from the other windows of this browser, for every page under the provider (also the sessionless
  // /offline-draft window, which must not keep showing the previous user's drafts after a logout or a login elsewhere).
  const userIdRef = useRef(userId);
  userIdRef.current = userId;
  useEffect(() => listenTabMessages((message) => {
    const current = userIdRef.current;
    if (!current) return;
    if (message.type === 'logout') clearSessionRef.current(true, false);
    // Another account signed in over this one in the other window: this window's data is no longer that user's.
    else if (message.type === 'login' && message.userId !== current) reloadPage();
  }), []);

  const updateUser = useCallback((updates: Partial<User>) => {
    setUser((prev) => {
      if (!prev) return prev;
      const updated = { ...prev, ...updates };
      localStorage.setItem('user', JSON.stringify(updated));
      return updated;
    });
  }, []);

  return (
    <AuthContext.Provider value={{ user, token, isLoading, login, logout, updateUser }}>
      {children}
    </AuthContext.Provider>
  );
}
