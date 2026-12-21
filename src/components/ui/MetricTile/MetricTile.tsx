'use client';

import { SampleLink as Link } from '../SamplePreview/SampleLink';
import type { ReactNode } from 'react';
import { Badge } from '../Badge/Badge';
import { usePanelFlush } from '../Panel/Panel';
import styles from './MetricTile.module.scss';

/** Row of overview tiles (4 per row, 2 on phones). */
export function MetricGrid({ children, label }: { children: ReactNode; label?: string }) {
  return <section className={styles.grid} aria-label={label}>{children}</section>;
}

/**
 * One overview tile: uppercase label at the top, value, optional hint. `small` for dates (value at the bottom, so a
 * row of tiles shares one value line), `large` for headline figures (content from the top: value, hint). The `spark`
 * trend line, with `large` or `small`, lies behind the text along the bottom edge. `badge` sits at the right of the label (a
 * change such as +11 %), or on its own line under it with `badgeBelow` (a tile without a badge then keeps that line
 * empty, so a row's values share one height); `href` makes the whole tile a link. `panel`
 * gives the tile the radius and padding of the dashboard cards it sits among.
 */
type MetricTileProps = {
  label: string;
  value: ReactNode;
  hint?: ReactNode;
  small?: boolean;
  panel?: boolean;
  tone?: 'danger' | 'success';
  /** Highlights the tile: accent border and accent value colour. */
  accent?: boolean;
  badge?: ReactNode;
  /** Puts the badge under the label at every width instead of beside it; without a badge the line stays reserved. */
  badgeBelow?: boolean;
  /** Large tile in one column of dashboard tiles (cell under 320 px): badge beside the label, hint beside the value. */
  compactInColumn?: boolean;
  href?: string;
} & (
  | { large: true; small?: false; /** Trend line: a faint layer behind the text along the bottom edge. */ spark?: ReactNode }
  | { large?: false; small: true; /** Trend line, as on a large tile. */ spark?: ReactNode }
  | { large?: false; small?: false; spark?: never }
);

export function MetricTile({
  label,
  value,
  hint,
  small = false,
  large = false,
  panel = false,
  tone,
  accent = false,
  badge,
  badgeBelow = false,
  compactInColumn = false,
  spark,
  href,
}: MetricTileProps) {
  const toneClass = tone === 'danger' ? styles.toneDanger : tone === 'success' ? styles.toneSuccess : '';
  const sizeClass = small ? styles.valueSm : large ? styles.valueLg : styles.value;
  const labelEl = <span className={styles.label}>{label}</span>;
  const valueEl = <span className={`${sizeClass} ${toneClass} ${accent ? styles.valueAccent : ''}`}>{value}</span>;
  const hintEl = hint != null ? <span className={styles.hint}>{hint}</span> : null;
  const hasSpark = (large || small) && spark != null;
  const bottom = large ? (
    <span className={`${styles.bottom} ${styles.bottomStacked}`}>{valueEl}{hintEl}</span>
  ) : (
    <span className={styles.bottom}><span className={styles.row}>{valueEl}{hintEl}</span></span>
  );
  let head: ReactNode = labelEl;
  if (badgeBelow) {
    const slot = badge ?? <span className={styles.badgeSlot} aria-hidden="true"><Badge variant="muted">{'\u00a0'}</Badge></span>;
    head = <span className={styles.headStacked}>{labelEl}{slot}</span>;
  } else if (badge != null) {
    head = <span className={styles.head}>{labelEl}{badge}</span>;
  }
  const content = (
    <>
      {hasSpark && <span className={styles.sparkBack}>{spark}</span>}
      {head}
      {bottom}
    </>
  );
  const flush = usePanelFlush() && panel;
  const tileClass = [
    styles.tile, panel && styles.tilePanel, accent && styles.tileAccent, hasSpark && styles.tileSpark, flush && styles.tileFlush,
    compactInColumn && styles.tileCompactInColumn,
  ].filter(Boolean).join(' ');
  return href ? <Link href={href} className={`${tileClass} ${styles.link}`}>{content}</Link> : <div className={tileClass}>{content}</div>;
}
