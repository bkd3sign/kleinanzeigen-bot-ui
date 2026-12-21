'use client';

import type { ReactNode } from 'react';
import { CloseButton } from '../CloseButton/CloseButton';
import styles from './PopoverHint.module.scss';

interface PopoverHintProps {
  /** Visible name for screen readers (e.g. „App installieren“). */
  label: string;
  /** Headline of the hint card. */
  title: ReactNode;
  /** Explanatory text under the title. */
  children: ReactNode;
  /** Controls at the bottom (buttons in one row). */
  actions?: ReactNode;
  /** Close button top right (e.g. „Später erinnern“). */
  onClose?: () => void;
  /** Accessible name of the close button. */
  closeLabel?: string;
}

/** Floating hint card: popover surface bottom right on desktop, a bottom sheet on phones. Placed and sized
 *  by the component itself (fixed above the job pill), content and actions come from the caller. */
export function PopoverHint({ label, title, children, actions, onClose, closeLabel }: PopoverHintProps) {
  return (
    <aside className={styles.hint} aria-label={label}>
      {onClose && <CloseButton className={styles.close} onClick={onClose} aria-label={closeLabel} />}
      <h3 className={styles.title}>{title}</h3>
      <p className={styles.text}>{children}</p>
      {actions && <div className={styles.actions}>{actions}</div>}
    </aside>
  );
}
