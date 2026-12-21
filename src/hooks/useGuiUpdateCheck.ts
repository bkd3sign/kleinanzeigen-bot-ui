'use client';

import { useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/api/client';
import { useSetting } from '@/hooks/useSetting';
import {
  type GuiUpdateResult,
  todayStamp,
  shouldCheckToday,
  shouldShowPill,
  parseStoredVersion,
  FALLBACK_VERSION,
} from '@/lib/update-check/pill-state';

// The running GUI version, inlined at build time.
const currentVersion = process.env.NEXT_PUBLIC_APP_VERSION ?? FALLBACK_VERSION;

interface UseGuiUpdateCheck {
  latestVersion: string | null;
  visible: boolean;
  dismiss: () => void;
}

// Checks the GUI version against its latest release at most once per day and keeps the answer in the account settings,
// so every device of the admin shares the day's check and the dismissed version. Only runs when `enabled` (admin);
// independent of the bot's own update check (Über dialog).
export function useGuiUpdateCheck(enabled: boolean): UseGuiUpdateCheck {
  const [checkDate, setCheckDate] = useSetting<string | null>('update.checkDate');
  const [checkResult, setCheckResult] = useSetting<string | null>('update.checkResult');
  const [dismissed, setDismissed] = useSetting<string | null>('update.dismissed');
  const [fetched, setFetched] = useState<string | null>(null);
  const loaded = checkDate !== undefined;

  useEffect(() => {
    if (!enabled || !loaded) return;
    const today = todayStamp(new Date());
    if (!shouldCheckToday(checkDate, today)) return;

    let cancelled = false;
    api.get<GuiUpdateResult>('/api/system/gui-version-check')
      .then((result) => {
        if (cancelled) return;
        // Mark the day as checked only on success, so a failed fetch retries
        // on the next load instead of being suppressed until tomorrow.
        void setCheckDate(today);
        void setCheckResult(result.latestVersion);
        setFetched(result.latestVersion);
      })
      .catch(() => {
        // Release host unreachable or 403 (non-admin) — stay silent, use the stored answer.
      });

    return () => { cancelled = true; };
  }, [enabled, loaded, checkDate, setCheckDate, setCheckResult]);

  const latestVersion = enabled ? fetched ?? parseStoredVersion(checkResult ?? null) : null;

  const dismiss = useCallback(() => {
    if (latestVersion) void setDismissed(latestVersion);
  }, [latestVersion, setDismissed]);

  return {
    latestVersion,
    visible: shouldShowPill(latestVersion, dismissed ?? null, currentVersion),
    dismiss,
  };
}
