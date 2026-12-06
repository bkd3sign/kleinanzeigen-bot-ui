import type { ReactElement } from 'react';
import { Spinner } from '../Spinner/Spinner';
import styles from './PageLoader.module.scss';

/** Centered loading spinner — the one loading state for every page while its data loads.
 *  `fullScreen` centers it in the viewport (app start, before the shell renders). */
export function PageLoader({ fullScreen = false }: { fullScreen?: boolean }): ReactElement {
  return (
    <div className={fullScreen ? `${styles.pageLoader} ${styles.fullScreen}` : styles.pageLoader} role="status" aria-label="Wird geladen">
      <Spinner size="lg" />
    </div>
  );
}
