import type { ReactElement } from 'react';
import styles from './CountBadge.module.scss';

/** Small round number bubble (segments, list rows); hidden at 0. `label` names what is counted for screen readers.
    `quiet`: smaller, beside a navigation label. */
export function CountBadge({ count, label, tone, quiet = false }: { count: number; label: string; tone?: 'warning' | 'danger'; quiet?: boolean }): ReactElement | null {
  if (!count) return null;
  const classes = [styles.count, tone === 'warning' && styles.warning, tone === 'danger' && styles.danger, quiet && styles.quiet].filter(Boolean).join(' ');
  return <span className={classes} aria-label={`${count} ${label}`}>{count}</span>;
}
