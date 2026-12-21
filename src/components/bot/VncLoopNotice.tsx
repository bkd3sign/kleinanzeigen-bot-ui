'use client';

import type { LoginLoopState } from '@/lib/vnc/loop-state';
import { LOGIN_LOOP_TEXT, LOGIN_RESET_BUTTON } from '@/lib/vnc/loop-messages';
import { Button } from '@/components/ui/Button/Button';
import { Notice } from '@/components/ui/Notice/Notice';

export interface VncLoopNoticeProps {
  state: LoginLoopState;
  /** A reset is running. */
  busy?: boolean;
  /** Reset the login and open a fresh window; offered only when the loop came back after one automatic reset. */
  onReset: () => void;
}

/** Explains a Kleinanzeigen login redirect loop above the login window; offers the manual reset when it persists. */
export function VncLoopNotice({ state, busy = false, onReset }: VncLoopNoticeProps) {
  return (
    <Notice
      tone="warning"
      compact
      actions={state === 'stuck' ? (
        <Button type="button" size="sm" variant="secondary" loading={busy} onClick={onReset}>
          {LOGIN_RESET_BUTTON}
        </Button>
      ) : undefined}
    >
      {LOGIN_LOOP_TEXT[state]}
    </Notice>
  );
}
