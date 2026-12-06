'use client';

import { useState } from 'react';
import { Button, EmptyState, UiIcon } from '@/components/ui';
import { describeBlocked, type BlockedInfo } from '@/lib/messaging/blocked';
import styles from './Messages.module.scss';

interface Props {
  blocked: BlockedInfo;
  /** The server's sentence, shown for a refusal without a known retry time. */
  detail: string;
  onRetry: () => void;
  retrying: boolean;
  /** Closes the login window; offered when it is what holds the browser. The button spins until it settles. */
  onCloseLoginWindow: () => Promise<void> | void;
  /** `page`: nothing loaded yet, fills the page. `inline`: sits above the loaded list. */
  variant: 'page' | 'inline';
}

/** Why Nachrichten cannot be fetched right now (browser busy / refused) — never worded like an error. */
export function MessagesBlockedNotice({ blocked, detail, onRetry, retrying, onCloseLoginWindow, variant }: Props) {
  const [closing, setClosing] = useState(false);
  const message = describeBlocked(blocked, detail);
  const closeLoginWindow = async () => {
    if (closing) return;
    setClosing(true);
    try { await onCloseLoginWindow(); } finally { setClosing(false); }
  };
  const actions = (
    <div className={`${styles.blockedActions} ${variant === 'inline' ? styles.blockedActionsStart : ''}`}>
      <Button size="sm" variant="primary" className={styles.blockedButton} loading={retrying} onClick={onRetry}>Jetzt erneut versuchen</Button>
      {blocked.reason === 'profile-busy' && blocked.owner === 'login-window' && (
        <Button size="sm" variant="outline" className={styles.blockedButton} loading={closing} onClick={closeLoginWindow}>Login-Fenster schließen</Button>
      )}
    </div>
  );

  if (variant === 'page') {
    return (
      <div className={styles.blockedPage}>
        <EmptyState
          icon={<UiIcon name="clockHand" size={48} strokeWidth={1.5} />}
          title="Nachrichten gerade nicht abrufbar"
          message={message}
          action={actions}
        />
      </div>
    );
  }

  return (
    <div className={styles.blockedNotice} role="status">
      <strong className={styles.blockedTitle}>Nachrichten gerade nicht abrufbar</strong>
      <span>{message}</span>
      {actions}
    </div>
  );
}
