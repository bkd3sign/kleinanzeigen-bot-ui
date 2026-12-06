import type { ButtonHTMLAttributes, ReactElement, ReactNode } from 'react';
import styles from './TreemapTile.module.scss';

interface TreemapTileProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'> {
  /** `lead`/`accent`: accent fill; `dark`: inverse of the theme. */
  tone: 'lead' | 'accent' | 'dark';
  /** Larger padding and label for the biggest tile. */
  big?: boolean;
  label: ReactNode;
  foot: ReactNode;
}

/** Clickable tile of a treemap: label on top, footer below; it fills its share of the parent row/column equally. */
export function TreemapTile({ tone, big = false, label, foot, className, type = 'button', ...rest }: TreemapTileProps): ReactElement {
  const classes = [styles.tile, styles[tone], big && styles.big, className].filter(Boolean).join(' ');
  return (
    <button type={type} className={classes} {...rest}>
      <span className={styles.label}>{label}</span>
      <span className={styles.foot}>{foot}</span>
    </button>
  );
}
