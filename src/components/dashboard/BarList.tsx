import Link from 'next/link';
import type { ReactNode } from 'react';
import { ProgressBar } from '@/components/ui';
import styles from './BarList.module.scss';

export type BarTone = 'accent' | 'green' | 'blue' | 'purple' | 'red';

export interface BarItem {
  key: string;
  label: ReactNode;
  /** Figure at the right of the label. */
  value: ReactNode;
  /** Bar length, 0–1 (clamped). */
  share: number;
  tone?: BarTone;
  href?: string;
  title?: string;
}

/** Rows of label, figure and a bar below; a row with `href` is a link. The one bar list of the dashboard cards. */
export function BarList({ items, id }: { items: readonly BarItem[]; id?: string }) {
  return (
    <ul id={id} className={styles.list}>
      {items.map((item) => {
        const body = (
          <>
            <span className={styles.line}>
              <span className={styles.label}>{item.label}</span>
              <span className={styles.value}>{item.value}</span>
            </span>
            <ProgressBar percent={Math.round(Math.min(Math.max(item.share, 0), 1) * 100)} tone={item.tone ?? 'accent'} />
          </>
        );
        return (
          <li key={item.key}>
            {item.href ? <Link href={item.href} className={`${styles.row} ${styles.rowLink}`} title={item.title}>{body}</Link> : <div className={styles.row} title={item.title}>{body}</div>}
          </li>
        );
      })}
    </ul>
  );
}
