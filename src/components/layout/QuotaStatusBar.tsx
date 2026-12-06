'use client';

import { useState } from 'react';
import { useQuota } from '@/hooks/useQuota';
import { useNow } from '@/hooks/useNow';
import { hideBar, isBarHidden, quotaBarCopy, readBarHiddenUntil } from '@/lib/ads/quota-bar';
import { LinkButton, TextLink } from '@/components/ui/LinkButton/LinkButton';
import { Notice } from '@/components/ui';
import styles from './QuotaStatusBar.module.scss';

const browserStore = (): Storage | null => (typeof window === 'undefined' ? null : window.localStorage);

/**
 * Quota notice under the header on every page, in the page width: from 90 % of the free new ads a blue hint
 * („Noch N kostenlose Anzeigen“, can be hidden for 24 hours), at 100 % red („Veröffentlichen angehalten“, not
 * dismissible). Nothing below 90 %, for a bucket without a limit and without quota data.
 */
export function QuotaStatusBar() {
  const { view } = useQuota();
  const now = useNow();
  const [hiddenUntil, setHiddenUntil] = useState(() => readBarHiddenUntil(browserStore()));

  const copy = quotaBarCopy(view?.limited ?? null);
  if (!copy) return null;
  if (copy.dismissible && isBarHidden(hiddenUntil, now)) return null;

  return (
    <div className={styles.wrap} role="region" aria-label="Kontingent">
      <Notice
        tone={copy.tone === 'danger' ? 'danger' : 'info'}
        actions={(
          <>
            <TextLink href="/dashboard#quota" className={styles.action}>Details</TextLink>
            {copy.dismissible && (
              <LinkButton tone="muted" className={styles.action} onClick={() => setHiddenUntil(hideBar(browserStore(), Date.now()))}>Ausblenden</LinkButton>
            )}
          </>
        )}
      >
        <span className={styles.long}><b>{copy.strong}</b>{copy.rest}</span>
        <span className={styles.short} data-short><b>{copy.shortStrong}</b>{copy.shortRest}</span>
      </Notice>
    </div>
  );
}
