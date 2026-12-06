import type { ReactElement } from 'react';
import styles from './BrandMark.module.scss';

/** sm: 32px (header) · md: 56px (sign-in pages) · lg: 64px (setup). */
export type BrandMarkSize = 'sm' | 'md' | 'lg';

/** The logo: white bar and chevron on the orange tile, as in the light app icon. `className` is for layout and motion only. */
export function BrandMark({ size, className }: { size: BrandMarkSize; className?: string }): ReactElement {
  return (
    <span className={[styles.tile, styles[size], className].filter(Boolean).join(' ')} aria-hidden="true">
      <svg className={styles.glyph} viewBox="0 0 512 512">
        <g transform="translate(156 136)" strokeWidth="12" strokeLinejoin="round">
          <path d="M-18 6L30 6L30 234L-18 234Z" />
          <path d="M152.9 6L211.7 6L122.4 120L211.7 234L152.9 234L63.6 120Z" />
        </g>
      </svg>
    </span>
  );
}
