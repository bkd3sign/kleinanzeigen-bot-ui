'use client';

import { useCallback, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api/client';
import { showConfirm, useToast } from '@/components/ui';
import { LOGIN_RESET_CONFIRM } from '@/lib/vnc/loop-messages';

export interface KleinanzeigenLoginReset {
  /** A reset request is running. */
  pending: boolean;
  /** Ask for confirmation, then reset the Kleinanzeigen login (and open a fresh login window when `restart`). Resolves true when it was reset. */
  reset: (opts: { restart: boolean }) => Promise<boolean>;
}

const REFRESHED_QUERIES = ['vnc-status', 'messaging-status', 'responder-status', 'conversations'];

/**
 * "Kleinanzeigen-Login zurücksetzen": deletes the saved login and the bot browser's Kleinanzeigen
 * login state (server: POST /api/bot/login-reset, refused while a bot job runs).
 */
export function useKleinanzeigenLoginReset(): KleinanzeigenLoginReset {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [pending, setPending] = useState(false);

  const reset = useCallback(async ({ restart }: { restart: boolean }): Promise<boolean> => {
    const confirmed = await showConfirm(LOGIN_RESET_CONFIRM.title, LOGIN_RESET_CONFIRM.message, LOGIN_RESET_CONFIRM.confirm, 'Abbrechen', undefined, 'dangerSolid');
    if (!confirmed) return false;
    setPending(true);
    try {
      await api.post('/api/bot/login-reset', { restart });
      for (const key of REFRESHED_QUERIES) queryClient.invalidateQueries({ queryKey: [key] });
      toast('success', 'Kleinanzeigen-Login wurde zurückgesetzt. Bitte neu anmelden.');
      return true;
    } catch (e) {
      toast('error', e instanceof Error ? e.message : 'Zurücksetzen fehlgeschlagen.');
      return false;
    } finally {
      setPending(false);
    }
  }, [queryClient, toast]);

  return { pending, reset };
}
