'use client';

import { useState } from 'react';
import { Button, EmptyState, Notice, UiIcon } from '@/components/ui';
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
  const buttons = (
    <>
      <Button size="sm" variant="primary" loading={retrying} onClick={onRetry}>Jetzt erneut versuchen</Button>
      {blocked.reason === 'profile-busy' && blocked.owner === 'login-window' && (
        <Button size="sm" variant="secondary" loading={closing} onClick={closeLoginWindow}>Login-Fenster schließen</Button>
      )}
    </>
  );

  if (variant === 'page') {
    return (
      <div className={styles.blockedPage}>
        <EmptyState
          icon={<UiIcon name="clockHand" size="4xl" strokeWidth={1.5} />}
          title="Nachrichten gerade nicht abrufbar"
          message={message}
          action={<div className={styles.blockedActions}>{buttons}</div>}
        />
      </div>
    );
  }

  return (
    <Notice tone="info" compact className={styles.blockedNotice} title="Nachrichten gerade nicht abrufbar" actions={buttons}>
      {message}
    </Notice>
  );
}
