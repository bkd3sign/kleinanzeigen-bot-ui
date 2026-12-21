import type { ReactElement } from 'react';
import { UiIcon } from '../UiIcon/UiIcon';
import styles from './DropOverlay.module.scss';

/** Full-screen dim with a dashed drop box while files are dragged over a page. Render it only while dragging; it never takes pointer events. */
export function DropOverlay({ label = 'Bilder hier ablegen' }: { label?: string }): ReactElement {
  return (
    <div className={styles.overlay}>
      <div className={styles.box}>
        <UiIcon name="image" size="4xl" strokeWidth={1.5} />
        <span>{label}</span>
      </div>
    </div>
  );
}
