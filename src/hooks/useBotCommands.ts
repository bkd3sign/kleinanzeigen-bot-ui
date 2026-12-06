'use client';

import { useCallback } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api/client';

export const BOT_COMMANDS_QUERY_KEY = ['bot-commands'];

/**
 * Commands and optional features (e.g. `download-drafts`) the installed bot binary supports.
 * Older installs keep older binaries, so UI entries for newer commands/selectors must only
 * appear when supported. Both are false while loading or when the binary is unreachable.
 */
export function useBotCommands(): { supports: (command: string) => boolean; hasFeature: (feature: string) => boolean } {
  const { data } = useQuery<{ commands: string[] | null; features?: string[] | null }>({
    queryKey: BOT_COMMANDS_QUERY_KEY,
    queryFn: () => api.get('/api/bot/capabilities'),
    staleTime: 5 * 60_000,
  });
  const commands = data?.commands;
  const features = data?.features;
  const supports = useCallback((command: string) => !!commands?.includes(command), [commands]);
  const hasFeature = useCallback((feature: string) => !!features?.includes(feature), [features]);
  return { supports, hasFeature };
}
