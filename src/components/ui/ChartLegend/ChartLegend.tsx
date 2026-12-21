import { SampleLink as Link } from '../SamplePreview/SampleLink';
import type { ReactElement, ReactNode } from 'react';
import styles from './ChartLegend.module.scss';

export interface ChartLegendItem {
  key: string;
  label: ReactNode;
  /** Class that sets `--tone`, the colour the item shares with its part of the chart */
  tone: string;
  /** Figure after the label (count, share) */
  value?: ReactNode;
  /** The item links to a filtered list */
  href?: string;
}

interface ChartLegendProps {
  items: readonly ChartLegendItem[];
  /** `column` (default): one item a line, label left, figure right; `row`: items side by side, wrapping (under a chart) */
  layout?: 'column' | 'row';
  /** Two columns in a wide cell, one in a narrow cell */
  twoColumns?: boolean;
  /** Tighter rows beside a large chart */
  compact?: boolean;
  className?: string;
  'data-testid'?: string;
  'data-legend'?: string;
}

/** Legend of a chart: one dot per part in the part's colour, its label and an optional figure. */
export function ChartLegend({ items, layout = 'column', twoColumns = false, compact = false, className, ...data }: ChartLegendProps): ReactElement {
  const classes = [styles.legend, layout === 'row' && styles.row, twoColumns && styles.twoColumns, compact && styles.compact, className].filter(Boolean).join(' ');
  return (
    <ul className={classes} {...data}>
      {items.map((item) => {
        const content = (
          <>
            <span className={styles.dot} data-legend-dot="" aria-hidden="true" />
            <span className={styles.label}>{item.label}</span>
            {item.value != null && <span className={styles.value} data-legend-value="">{item.value}</span>}
          </>
        );
        return (
          <li key={item.key} className={`${styles.item} ${item.tone}`}>
            {item.href
              ? <Link href={item.href} className={`${styles.content} ${styles.link}`}>{content}</Link>
              : <span className={styles.content}>{content}</span>}
          </li>
        );
      })}
    </ul>
  );
}
