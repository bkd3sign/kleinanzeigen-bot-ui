'use client';

import type { ReactNode } from 'react';

import styles from './ReplyComposer.module.scss';

interface ReplyComposerProps {
  /** Header line: lead icon and label (e.g. „KI-Antwortvorschlag“). */
  header?: ReactNode;
  /** Editable draft text area (Textarea or the composer's own field). */
  field?: ReactNode;
  /** Controls under the field (Senden, Verwerfen …). */
  actions?: ReactNode;
}

/** Composer box for a draft reply that needs confirmation (AI suggestion or escalation): accent-tinted surface,
 *  header line, editable field and action row. Visually a sibling of Notice (tone box), structurally its own
 *  primitive because it is an input area, not a message. */
export function ReplyComposer({ header, field, actions }: ReplyComposerProps) {
  return (
    <div className={styles.composer}>
      {header && <div className={styles.header}>{header}</div>}
      {field}
      {actions && <div className={styles.actions}>{actions}</div>}
    </div>
  );
}
