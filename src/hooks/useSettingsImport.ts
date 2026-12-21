'use client';

import { useEffect } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { importBrowserSettings } from '@/lib/settings-import';

// One attempt per page load; a failed one is repeated at the next load.
let attempted = false;

/** Hands the old localStorage keys of this browser to the account settings once the user is signed in. */
export function useSettingsImport(enabled: boolean): void {
  const queryClient = useQueryClient();
  useEffect(() => {
    if (!enabled || attempted) return;
    attempted = true;
    importBrowserSettings()
      .then((imported) => {
        if (imported) void queryClient.invalidateQueries({ queryKey: ['settings'] });
      })
      .catch(() => {
        // offline or refused: the keys stay in the browser
      });
  }, [enabled, queryClient]);
}
