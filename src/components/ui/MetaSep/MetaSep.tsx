import type { ReactElement } from 'react';
import styles from './MetaSep.module.scss';

/** The „·“ between items of a meta line (title · price · state), with the shared spacing around it. */
export function MetaSep(): ReactElement {
  return <span className={styles.sep} aria-hidden="true">·</span>;
}
