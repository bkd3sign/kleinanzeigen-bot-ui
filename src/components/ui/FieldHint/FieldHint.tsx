import type { ReactNode } from 'react';
import styles from './FieldHint.module.scss';

interface FieldHintProps {
  children: ReactNode;
  /** Spacing in its context only; the text style always comes from the hint itself. */
  className?: string;
  /** Warning colour for a hint that points at a cost or risk. */
  tone?: 'warning';
  /** A live status line (`role="status"`): a leading spinner or icon and the text sit in one row. */
  status?: boolean;
}

/** Hint under or beside a form control: the one hint style of the app (`text-hint`: 12px, secondary colour), the same look as an
 *  Input's `hint`. Descriptions of sections, cards and modals are not hints (`text-desc`). */
export function FieldHint({ children, className, tone, status = false }: FieldHintProps) {
  const classes = [styles.hint, status && styles.status, tone === 'warning' && styles.warning, className].filter(Boolean).join(' ');
  return status ? <div className={classes} role="status">{children}</div> : <p className={classes}>{children}</p>;
}
