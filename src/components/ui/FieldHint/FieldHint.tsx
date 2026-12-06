import type { ReactNode } from 'react';
import styles from './FieldHint.module.scss';

/** Footnote text next to a field or control (12px, muted) — the same look as an Input's `hint`.
 *  `className` only for spacing in its context. */
export function FieldHint({ children, className }: { children: ReactNode; className?: string }) {
  return <p className={className ? `${styles.hint} ${className}` : styles.hint}>{children}</p>;
}
