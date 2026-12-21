import { SampleLink as Link } from '../SamplePreview/SampleLink';
import type { ReactNode } from 'react';
import { ProgressBar, type ProgressTone } from '../ProgressBar/ProgressBar';
import styles from './BarList.module.scss';

export type BarTone = ProgressTone;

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
  /** Muted second line below the label row. */
  meta?: ReactNode;
  /** A row that stands for something gone: its label is muted (give it the `muted` tone too). */
  muted?: boolean;
  /** Makes the row a button (ignored with `href`); `expanded` sets `aria-expanded` for a row that unfolds something. */
  onClick?: () => void;
  expanded?: boolean;
}

/** Rows of label, figure and a bar below; a row with `href` is a link, one with `onClick` a button. The one bar list of the dashboard cards. */
export function BarList({ items, id, columns = 1, compact = false }: {
  items: readonly BarItem[];
  id?: string;
  /** Rows flow into this many columns (2 on wide cells). */
  columns?: 1 | 2;
  /** Thin bars (for narrow cells). */
  compact?: boolean;
}) {
  return (
    <ul id={id} className={styles.list} data-columns={columns === 2 ? 2 : undefined}>
      {items.map((item) => {
        const body = (
          <>
            <span className={`${styles.line} ${item.muted ? styles.lineMuted : ''}`}>
              <span className={styles.label}>{item.label}</span>
              <span className={styles.value}>{item.value}</span>
            </span>
            {item.meta != null && <span className={styles.meta}>{item.meta}</span>}
            <ProgressBar percent={Math.round(Math.min(Math.max(item.share, 0), 1) * 100)} tone={item.tone ?? 'accent'} size={compact ? 'sm' : 'md'} />
          </>
        );
        let row;
        if (item.href) {
          row = <Link href={item.href} className={`${styles.row} ${styles.rowLink}`} title={item.title}>{body}</Link>;
        } else if (item.onClick) {
          row = (
            <button type="button" className={`${styles.row} ${styles.rowLink} ${styles.rowButton}`} title={item.title} aria-expanded={item.expanded} onClick={item.onClick}>
              {body}
            </button>
          );
        } else {
          row = <div className={styles.row} title={item.title}>{body}</div>;
        }
        return <li key={item.key}>{row}</li>;
      })}
    </ul>
  );
}
