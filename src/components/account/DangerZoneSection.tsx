'use client';

import { useCallback, useMemo, useState } from 'react';
import { Button, Notice, Section, showTypedConfirm, useToast } from '@/components/ui';
import { api } from '@/lib/api/client';
import { useAdStats } from '@/hooks/useAdStats';
import { useUnsupportedCommandGuard } from '@/lib/bot/outdated-guard';
import { DELETE_ONLINE_ALL_PHRASE } from '@/validation/schemas';
import type { Job } from '@/types/bot';

/** Ads the account lists on Kleinanzeigen per the own sync (the bot deletes every one, whatever its state); null before the first sync. */
function onlineCount(stats: ReturnType<typeof useAdStats>['data']): number | null {
  return stats?.last_updated ? Object.keys(stats.ads).length : null;
}

/** Title of the confirmation and the ads the notice names, by the known count. */
function wording(count: number | null): { title: string; ads: string } {
  if (count === null) return { title: 'Alle Online-Anzeigen löschen?', ads: 'alle Anzeigen' };
  if (count === 1) return { title: 'Die eine Online-Anzeige löschen?', ads: 'die eine Anzeige' };
  return { title: `Alle ${count} Online-Anzeigen löschen?`, ads: `alle ${count} Anzeigen` };
}

/**
 * Irreversible actions on the user's own Kleinanzeigen account, last section of the profile. Always
 * visible: an older binary explains itself through the „Bot veraltet“ modal on click, the typed
 * phrase is checked again by the server.
 */
export function DangerZoneSection({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  const guard = useUnsupportedCommandGuard();
  const { data: stats } = useAdStats();
  const { toast } = useToast();
  const [starting, setStarting] = useState(false);
  const count = useMemo(() => onlineCount(stats), [stats]);
  const { title, ads } = wording(count);

  const handleDelete = useCallback(async () => {
    // The section stays visible for older bots: the click explains what is missing.
    if (!(await guard.feature('delete-online-all', 'Alle Online-Anzeigen löschen'))) return;
    const confirmed = await showTypedConfirm({
      title,
      message: `Tippe „${DELETE_ONLINE_ALL_PHRASE}“ ein, um fortzufahren.`,
      phrase: DELETE_ONLINE_ALL_PHRASE,
      confirmText: 'Endgültig löschen',
    });
    if (!confirmed) return;
    setStarting(true);
    try {
      await api.post<Job>('/api/bot/delete-online-all', { confirm: DELETE_ONLINE_ALL_PHRASE, verbose: true });
      toast('success', 'Löschen aller Online-Anzeigen gestartet – Fortschritt unter Jobs');
    } catch (err) {
      toast('error', (err as Error).message);
    } finally {
      setStarting(false);
    }
  }, [title, guard, toast]);


  return (
    <Section danger icon="trash" title="Gefahrenzone" desc="Unumkehrbare Aktionen für dein Kleinanzeigen-Konto." open={open} onToggle={onToggle}>
      <Notice
        tone="danger"
        title="Alle Online-Anzeigen löschen"
        actions={(
          <Button variant="dangerSolid" size="sm" loading={starting} disabled={count === 0} onClick={handleDelete}>
            {'Alle Online-Anzeigen löschen'}
          </Button>
        )}
      >
        {count === 0
          ? 'Laut letztem Abgleich hat dein Konto keine Online-Anzeigen.'
          : `Löscht ${ads}, die dein Konto laut Kleinanzeigen online hat, auch solche ohne lokale Datei. Lokale Anzeigendateien bleiben erhalten.`}
      </Notice>
    </Section>
  );
}
