import Link from 'next/link';
import type { ReactNode } from 'react';
import styles from './MetricTile.module.scss';

/** Row of overview tiles (4 per row, 2 on phones). */
export function MetricGrid({ children, label }: { children: ReactNode; label?: string }) {
  return <section className={styles.grid} aria-label={label}>{children}</section>;
}

/**
 * One overview tile: uppercase label at the top, value at the bottom (so a row of tiles shares one value line), optional
 * mono hint. `small` for dates, `large` for headline figures (hint under the value). `badge` sits at the right of the
 * label (a change such as +11 %), `spark` at the right of the value (a trend line), `href` makes the whole tile a link.
 * `panel` gives the tile the radius and padding of the dashboard cards it sits among.
 */
export function MetricTile({
  label,
  value,
  hint,
  small = false,
  large = false,
  panel = false,
  tone,
  badge,
  spark,
  href,
}: {
  label: string;
  value: ReactNode;
  hint?: ReactNode;
  small?: boolean;
  large?: boolean;
  panel?: boolean;
  tone?: 'danger' | 'success';
  badge?: ReactNode;
  spark?: ReactNode;
  href?: string;
}) {
  const toneClass = tone === 'danger' ? styles.toneDanger : tone === 'success' ? styles.toneSuccess : '';
  const sizeClass = small ? styles.valueSm : large ? styles.valueLg : styles.value;
  const labelEl = <span className={styles.label}>{label}</span>;
  const valueEl = <span className={`${sizeClass} ${toneClass}`}>{value}</span>;
  const hintEl = hint != null ? <span className={styles.hint}>{hint}</span> : null;
  const withSpark = (node: ReactNode) => (spark != null ? <span className={styles.withSpark}>{node}<span className={styles.spark}>{spark}</span></span> : node);
  const content = (
    <>
      {badge != null ? <span className={styles.head}>{labelEl}{badge}</span> : labelEl}
      {large ? (
        <span className={`${styles.bottom} ${styles.bottomStacked}`}>{withSpark(valueEl)}{hintEl}</span>
      ) : (
        <span className={styles.bottom}>{withSpark(<span className={styles.row}>{valueEl}{hintEl}</span>)}</span>
      )}
    </>
  );
  const tileClass = panel ? `${styles.tile} ${styles.tilePanel}` : styles.tile;
  return href ? <Link href={href} className={`${tileClass} ${styles.link}`}>{content}</Link> : <div className={tileClass}>{content}</div>;
}
