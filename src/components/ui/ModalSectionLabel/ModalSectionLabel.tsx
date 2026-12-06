import type { ReactElement, ReactNode } from 'react';
import styles from './ModalSectionLabel.module.scss';

/** 12px uppercase muted label above a group of fields or choices inside a dialog body. */
export function ModalSectionLabel({ children }: { children: ReactNode }): ReactElement {
  return <span className={styles.label}>{children}</span>;
}
