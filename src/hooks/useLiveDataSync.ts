'use client';

import { useState, useEffect } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ApiError } from '@/lib/api/client';
import { useToast } from '@/components/ui';
import { useAdStats } from '@/hooks/useAdStats';
import { useReloadAdsAfterSync } from '@/hooks/useReloadAdsAfterSync';
import { refreshFailureMessage } from '@/lib/stats/sync-labels';
import { refreshLiveData } from '@/lib/stats/refresh-client';

// The server allows one explicit refresh per workspace and minute (statsRefreshLimiter): the button
// counts the wait down instead of answering a second click with a 429 toast.
const REFRESH_COOLDOWN_MS = 60_000;

/**
 * State of the live Kleinanzeigen data for the „Stand … · Aktualisieren“ line: age of the last sync, the server's background
 * sync (polled by useAdStats; a failed one shows nothing) and the explicit refresh, whose toast names the reason.
 * A finished sync reloads the ad list (useReloadAdsAfterSync).
 */
export function useLiveDataSync() {
  const { data } = useAdStats();
  useReloadAdsAfterSync();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const syncing = data?.syncing === true;

  const [cooldownUntil, setCooldownUntil] = useState(0);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (cooldownUntil <= Date.now()) return;
    const timer = window.setInterval(() => {
      setNow(Date.now());
      if (Date.now() >= cooldownUntil) window.clearInterval(timer);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [cooldownUntil]);

  const startCooldown = (): void => {
    setNow(Date.now());
    setCooldownUntil(Date.now() + REFRESH_COOLDOWN_MS);
  };

  const refresh = useMutation({
    mutationFn: () => refreshLiveData(queryClient),
    onSuccess: ({ outcome }) => {
      if (outcome.status === 'ok') {
        // An empty answer leaves the stored data (and the Stand line) untouched: say so.
        if (outcome.ads === 0) toast('info', 'Kleinanzeigen meldet keine Anzeigen – gespeicherte Daten bleiben unverändert');
      } else if (outcome.status !== 'skipped') {
        // A busy browser is nothing the user did wrong: the sync follows by itself.
        toast(outcome.status === 'deferred' ? 'info' : 'error', refreshFailureMessage(outcome.status));
      } else if (outcome.reason === 'job-running') {
        toast('info', 'Ein Bot-Lauf ist aktiv – er gleicht selbst mit Kleinanzeigen ab');
      }
    },
    onError: (err) => {
      // Refused by the per-minute limit (e.g. clicked in another tab): show the wait on the button.
      if (err instanceof ApiError && err.status === 429) startCooldown();
      else toast('error', 'Aktualisieren fehlgeschlagen');
    },
  });

  const cooldownSeconds = Math.max(0, Math.ceil((cooldownUntil - now) / 1000));

  return {
    loaded: data !== undefined,
    lastUpdated: data?.last_updated ?? null,
    busy: syncing || refresh.isPending,
    /** The last sync found the browser busy (bot run or login window) and follows by itself. */
    deferred: data?.sync_status === 'deferred',
    cooldownSeconds,
    refresh: () => {
      if (cooldownSeconds > 0) return;
      startCooldown();
      refresh.mutate();
    },
  };
}
