import type { ReactElement, ReactNode } from 'react';
import styles from './IconTile.module.scss';

export type IconTileSize = 'sm' | 'md' | 'lg';
export type IconTileTone = 'accent' | 'neutral' | 'danger' | 'muted' | 'success' | 'warning' | 'info';

interface IconTileProps {
  /** The glyph: any svg, sized by the tile. */
  children: ReactNode;
  size?: IconTileSize;
  tone?: IconTileTone;
  /** Circle instead of the rounded square: inside round controls (job pill). */
  round?: boolean;
  /** Layout only (margins); never colours or radii. */
  className?: string;
}

/** Decorative rounded-square (or round) tile around a glyph. Not interactive. */
export function IconTile({ children, size = 'md', tone = 'accent', round = false, className }: IconTileProps): ReactElement {
  const classes = [styles.tile, styles[size], styles[tone], round && styles.round, className].filter(Boolean).join(' ');
  return (
    <span className={classes} aria-hidden="true">
      {children}
    </span>
  );
}
