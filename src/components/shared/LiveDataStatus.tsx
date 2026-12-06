'use client';

import { Badge, PageAction, Spinner, UiIcon } from '@/components/ui';
import { useLiveDataSync } from '@/hooks/useLiveDataSync';
import { useNow } from '@/hooks/useNow';
import { formatStand } from '@/lib/stats/sync-labels';

/**
 * Page-head actions (like the messages limit): last-sync status pill + refresh button.
 * A background sync that brought nothing changes nothing here; the reason only shows as the toast after a click.
 * The one wait on the button is the per-minute limit after a click.
 */
export function LiveDataStatus() {
  const { loaded, lastUpdated, busy, deferred, cooldownSeconds, refresh } = useLiveDataSync();
  const now = useNow();

  if (!loaded) return null;

  const waiting = busy || cooldownSeconds > 0;

  return (
    <>
      <Badge variant="muted" dot wrap>
        {deferred && !busy ? 'Abgleich folgt, sobald der Browser frei ist' : formatStand(lastUpdated, now)}
      </Badge>
      {/* aria-disabled instead of disabled: a focused button must keep the keyboard focus while it runs. */}
      <PageAction aria-disabled={waiting} onClick={waiting ? undefined : refresh}>
        {busy ? <Spinner size="sm" /> : <UiIcon name="refresh" />}
        Aktualisieren
        {/* The ticking wait is visual only: the focused button's name must not change every second. */}
        {cooldownSeconds > 0 && !busy && <span aria-hidden="true"> (in {cooldownSeconds} s)</span>}
      </PageAction>
      {/* Only the running text is a live region (always rendered): the ticking age must not be announced every minute. */}
      <span role="status" className="srOnly">{busy ? 'Aktualisiere …' : ''}</span>
    </>
  );
}
