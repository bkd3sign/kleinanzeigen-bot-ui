'use client';

import { useQuota } from '@/hooks/useQuota';
import { useAuth } from '@/hooks/useAuth';
import { usePublishQueue } from '@/hooks/usePublishQueue';
import { useNow } from '@/hooks/useNow';
import { usePublishQueueActions, type QueueAction } from '@/hooks/usePublishQueueActions';
import { barHiddenUntil, barSettingKey, hiddenUntilFrom, isBarHidden } from '@/lib/ads/quota-bar';
import { useSetting } from '@/hooks/useSetting';
import { publishBanner, type PublishBanner } from '@/lib/publish-banner';
import type { PublishQueueState } from '@/types/publish-queue';
import { Button, Notice } from '@/components/ui';
import styles from './PublishStatusBar.module.scss';

/** The queue's buttons of a message (same actions and toasts everywhere); one button runs at a time, the running one spins. */
function QueueActions({ queue, banner }: { queue: PublishQueueState; banner: PublishBanner }) {
  const { busy, resume, adminResume, check, clear, ignoreLimit } = usePublishQueueActions(queue);
  const button = (action: QueueAction, label: string, onClick: () => void) => (
    <Button key={action} variant="secondary" size="sm" className={styles.action} disabled={busy !== null && busy !== action} loading={busy === action} onClick={onClick}>{label}</Button>
  );
  return (
    <>
      {banner.actions.includes('resume') && button('resume', 'Jetzt fortsetzen', resume)}
      {banner.actions.includes('admin-resume') && button('admin-resume', (queue.accounts ?? 1) > 1 ? 'Alle fortsetzen' : 'Fortsetzen', adminResume)}
      {banner.actions.includes('check') && button('check', 'Jetzt prüfen', check)}
      {banner.actions.includes('clear') && button('clear', 'Warteschlange leeren', clear)}
      {banner.actions.includes('ignore') && button('ignore', 'Alle jetzt (Limit ignorieren)', ignoreLimit)}
    </>
  );
}

/**
 * The status bar under the header on every page, in the page width: one publish message at a time (admin pause, stop, quota stop,
 * quota, waiting ads; see `publishBanner`). Only the blue quota warning and the red full stage without a queue stop can be hidden
 * for 24 hours, each on its own.
 */
export function PublishStatusBar() {
  const { view } = useQuota();
  const { data: queue } = usePublishQueue();
  const { user } = useAuth();
  const now = useNow();
  const [warnUntil, setWarnUntil] = useSetting<number | null>(barSettingKey('warn'));
  const [stopUntil, setStopUntil] = useSetting<number | null>(barSettingKey('stop'));
  const hiddenUntil = { warn: barHiddenUntil(warnUntil), stop: barHiddenUntil(stopUntil) };

  const banner = publishBanner(view?.limited ?? null, queue, user?.role === 'admin', { warn: isBarHidden(hiddenUntil.warn, now), stop: isBarHidden(hiddenUntil.stop, now) });
  if (!banner) return null;
  const { dismissKey } = banner;
  const hide = () => void (dismissKey === 'stop' ? setStopUntil : setWarnUntil)(hiddenUntilFrom(Date.now()));
  return (
    <div className={styles.wrap} role="region" aria-label="Veröffentlichen">
      <Notice
        tone={banner.tone}
        actions={(
          <>
            {queue && <QueueActions queue={queue} banner={banner} />}
            {dismissKey && (
              <Button variant="secondary" size="sm" className={styles.action} onClick={hide}>Ausblenden</Button>
            )}
          </>
        )}
      >
        <span><b>{banner.strong}</b>{banner.rest}</span>
      </Notice>
    </div>
  );
}
