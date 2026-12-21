'use client';

import { useEffect, useRef } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { showConfirm, useToast } from '@/components/ui';
import { api } from '@/lib/api/client';

const ACCOUNT_POLL_MS = 60_000;

type Choice = 'continue' | 'restart';

/**
 * Asks once whether the stored history continues or starts over when another Kleinanzeigen account was seen.
 * The "later" answer (or Esc) changes nothing; the question returns on the next visit. Starting over asks a second time,
 * because it deletes the history.
 */
export function AccountSwitchPrompt(): null {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const { data } = useQuery<{ pending: boolean }>({
    queryKey: ['data-account'],
    queryFn: () => api.get('/api/data/account'),
    refetchInterval: ACCOUNT_POLL_MS,
    staleTime: ACCOUNT_POLL_MS / 2,
    retry: 0,
  });
  const asking = useRef(false);

  useEffect(() => {
    if (!data?.pending || asking.current) return;
    asking.current = true;

    const decide = async (): Promise<Choice | null> => {
      let restart = false;
      const keep = await showConfirm(
        'Anderes Kleinanzeigen-Konto erkannt',
        'Fortsetzen führt den bisherigen Verlauf mit dem neuen Konto weiter. Neu beginnen löscht den Verlauf und startet leer.',
        'Fortsetzen',
        'Später',
        undefined,
        'accent',
        { text: 'Neu beginnen', href: '', button: true, onSelect: () => { restart = true; } },
        'Der Verlauf ist angehalten, bis du entscheidest.',
      );
      if (keep) return 'continue';
      if (!restart) return null;
      const sure = await showConfirm(
        'Neu beginnen?',
        'Der bisherige Verlauf (Tageswerte, Wiederveröffentlichungen, Bewertungsverlauf, Kontingent) wird gelöscht. Anzeigen und Einstellungen bleiben.',
        'Neu beginnen',
        'Abbrechen',
        undefined,
        'dangerSolid',
      );
      return sure ? 'restart' : null;
    };

    void (async () => {
      try {
        const choice = await decide();
        if (!choice) return;
        await api.post('/api/data/account', { choice });
        toast('success', choice === 'continue' ? 'Verlauf wird fortgesetzt' : 'Neuer Verlauf begonnen');
        queryClient.invalidateQueries({ queryKey: ['data-account'] });
        queryClient.invalidateQueries({ queryKey: ['data'] });
        queryClient.invalidateQueries({ queryKey: ['storage'] });
      } catch (err) {
        toast('error', (err as Error).message);
      }
    })();
  }, [data, queryClient, toast]);

  // The question may come back after an answer: the next change of account asks again.
  useEffect(() => {
    if (data && !data.pending) asking.current = false;
  }, [data]);

  return null;
}
