'use client';

import { useCallback } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useToast } from '@/components/ui';
import { api } from '@/lib/api/client';
import { isStaleRevision, STALE_REVISION_TEXT } from '@/lib/api/stale-revision';

const SETTINGS_KEY = ['settings'] as const;
const SETTINGS_URL = '/api/settings';

interface SettingEntry {
  value: unknown;
  revision: number;
  revisioned: boolean;
}

interface SettingsResponse {
  settings: Record<string, SettingEntry>;
}

interface Patch {
  key: string;
  value: unknown;
}

/**
 * One account-level setting of the server (`/api/settings`), shared by every device of the user. The value is
 * `undefined` until the first answer arrived. `set` shows the change at once and saves in order; the revision of a
 * revisioned key is carried forward, so one tab's quick saves never clash, while a change made on another device
 * since the last read is refused and announced.
 */
export function useSetting<T>(key: string): [T | undefined, (value: T) => Promise<void>] {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const { data } = useQuery<SettingsResponse>({
    queryKey: SETTINGS_KEY,
    queryFn: () => api.get(SETTINGS_URL),
    staleTime: 5 * 60_000,
  });

  const { mutateAsync } = useMutation<{ value: unknown; revision: number }, Error, Patch>({
    mutationKey: [...SETTINGS_KEY, 'save', key],
    scope: { id: `setting:${key}` },
    mutationFn: ({ key: k, value }) => {
      const entry = queryClient.getQueryData<SettingsResponse>(SETTINGS_KEY)?.settings[k];
      return api.patch(SETTINGS_URL, { key: k, value, expectedRevision: entry?.revisioned ? entry.revision : undefined });
    },
    // The next save of the key carries this revision; the value stays the newest optimistic one
    onSuccess: (saved, { key: k }) => {
      queryClient.setQueryData<SettingsResponse>(SETTINGS_KEY, (current) =>
        current?.settings[k] ? { settings: { ...current.settings, [k]: { ...current.settings[k], revision: saved.revision } } } : current);
    },
    onError: (error) => {
      if (isStaleRevision(error)) toast('error', STALE_REVISION_TEXT);
      else toast('error', 'Einstellung konnte nicht gespeichert werden');
      queryClient.invalidateQueries({ queryKey: SETTINGS_KEY });
    },
  });

  const set = useCallback(async (value: T) => {
    const loaded = queryClient.getQueryData<SettingsResponse>(SETTINGS_KEY) !== undefined;
    if (loaded) await queryClient.cancelQueries({ queryKey: SETTINGS_KEY });
    // Before the first answer there is nothing cached yet: the new value still shows at once and the reload afterwards brings the rest
    queryClient.setQueryData<SettingsResponse>(SETTINGS_KEY, (current) => ({
      settings: { ...current?.settings, [key]: { ...(current?.settings[key] ?? { revision: 0, revisioned: false }), value } },
    }));
    try {
      await mutateAsync({ key, value });
    } catch {
      // already reported by onError; the caller continues with the reloaded value
    } finally {
      if (!loaded) await queryClient.invalidateQueries({ queryKey: SETTINGS_KEY });
    }
  }, [key, mutateAsync, queryClient]);

  return [data?.settings[key]?.value as T | undefined, set];
}
