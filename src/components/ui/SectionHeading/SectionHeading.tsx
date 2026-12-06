import type { ReactNode } from 'react';
import styles from './SectionHeading.module.scss';

/**
 * Heading of a section inside a page (18px bold title, 12px muted description). `aside` sits at the right,
 * bottom-aligned (a view switch); on phones it moves under the title. Owns the gap to the content below.
 */
export function SectionHeading({ title, desc, aside }: { title: ReactNode; desc?: ReactNode; aside?: ReactNode }) {
  return (
    <div className={styles.row}>
      <div className={styles.head}>
        <h3 className={styles.title}>{title}</h3>
        {desc && <p className={styles.desc}>{desc}</p>}
      </div>
      {aside != null && <div className={styles.aside}>{aside}</div>}
    </div>
  );
}
