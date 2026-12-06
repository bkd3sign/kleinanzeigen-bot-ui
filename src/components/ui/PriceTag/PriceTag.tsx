import type { ReactElement, ReactNode } from 'react';
import { formatInt } from '@/lib/format-number';
import styles from './PriceTag.module.scss';

/** inline: ad card; stacked: ad table; column: right-aligned price column of a choice row; hero: dashboard sales value (big number, small unit). */
export type PriceTagVariant = 'inline' | 'stacked' | 'column' | 'hero';

interface PriceTagProps {
  /** Price to show; null renders `empty`. */
  price: number | null;
  /** Former price, struck through when it is higher than `price`. */
  was?: number | null;
  /** Appended to both amounts (the negotiable suffix). */
  suffix?: string;
  variant?: PriceTagVariant;
  /** Thousands separator (de-DE: 1.234 €); off prints the plain number like the ad list does. */
  localized?: boolean;
  /** Shown without a price; `null` renders nothing (the column variant keeps its box). */
  empty?: ReactNode;
  /** Layout only (margins); never colours or sizes. */
  className?: string;
}

/** Price with the struck-through former price: reduced ads in the card, table and choice rows. */
export function PriceTag({ price, was = null, suffix = '', variant = 'inline', localized = false, empty = '–', className }: PriceTagProps): ReactElement {
  const euro = (n: number) => `${localized ? formatInt(n) : n} €${suffix}`;
  const former = price !== null && was !== null && was > price ? was : null;
  const cls = (...extra: Array<string | undefined>) => [styles[variant], ...extra].filter(Boolean).join(' ');

  if (variant === 'hero') {
    // Size comes from the surrounding heading; the unit and the former price are set smaller
    return (
      <span className={cls(className)}>
        <span>{price === null ? empty : <>{localized ? formatInt(price) : price} <span className={styles.heroUnit}>€{suffix}</span></>}</span>
        {former !== null && <span className={styles.heroWas}>{euro(former)}</span>}
      </span>
    );
  }
  if (variant === 'column') {
    return (
      <span className={cls(className)}>
        <span>{price === null ? empty : euro(price)}</span>
        {former !== null && <span className={styles.columnWas}>{euro(former)}</span>}
      </span>
    );
  }
  if (price === null) return <>{empty}</>;
  if (former === null) return <>{euro(price)}</>;
  return (
    <span className={cls(className)}>
      <span>{euro(price)}</span>
      <span className={styles[`${variant}Was`]}>{euro(former)}</span>
    </span>
  );
}
