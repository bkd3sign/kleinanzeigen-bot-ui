'use client';

import { useState, type ReactElement, type ReactNode } from 'react';
import { UiIcon } from '../UiIcon/UiIcon';
import { IconTile } from '../IconTile/IconTile';
import styles from './Thumb.module.scss';

/**
 * choice: 40 px rounded box in choice rows · draft: 40 px, own border when empty · stack: overlapping 28 px circles ·
 * row: 44 px bordered frame of the ad table / phone list · card: full-width ad card photo ·
 * conv / header: 48 px list and 44 px chat-header frames of a conversation's ad.
 */
export type ThumbVariant = 'choice' | 'draft' | 'stack' | 'row' | 'card' | 'conv' | 'header';

interface ThumbProps {
  variant: ThumbVariant;
  /** Photo URL; without one the variant's placeholder shows (the row variant stays empty). */
  src?: string | null;
  srcSet?: string;
  sizes?: string;
  /** Alt text; leave empty for a purely decorative photo. */
  alt?: string;
  /** The ad is gone: bin instead of the image glyph. Conversation frames show the bin over the photo while
   *  Kleinanzeigen still serves it (with `failSafe`, a missing photo leaves the bin alone). */
  deleted?: boolean;
  /** Fall back to the placeholder when the photo fails or the proxy answers a 1×1 "no image". */
  failSafe?: boolean;
  /** Hide the whole frame from assistive tech (choice rows). */
  decorative?: boolean;
  /** Layout only (margins, state outlines, filters on the frame). */
  className?: string;
  /** Class on the photo itself (hover zoom, filters). */
  imgClassName?: string;
  /** Overlays inside the frame (count, check, badges). */
  children?: ReactNode;
}

const GLYPHS: Record<ThumbVariant, { image: ReactElement; deleted: ReactElement } | null> = {
  choice: { image: <UiIcon name="image" size="md" strokeWidth={1.75} />, deleted: <UiIcon name="trash" size="md" strokeWidth={1.75} /> },
  draft: { image: <UiIcon name="imageLucide" strokeWidth={1.75} />, deleted: <UiIcon name="trash" strokeWidth={1.75} /> },
  stack: { image: <UiIcon name="imageLucide" strokeWidth={1.75} />, deleted: <UiIcon name="trash" strokeWidth={1.75} /> },
  row: null,
  card: { image: <UiIcon name="image" size="3xl" strokeWidth={1.5} />, deleted: <UiIcon name="trash" size="3xl" strokeWidth={1.5} /> },
  conv: { image: <UiIcon name="imageRound" size={null} />, deleted: <UiIcon name="trashPath" size={null} /> },
  header: { image: <UiIcon name="imageRound" size={null} />, deleted: <UiIcon name="trashPath" size={null} /> },
};

/** Ad photo in a fixed frame; every list, drawer and chat header shows its photo through this one box. */
export function Thumb({ variant, src, srcSet, sizes, alt = '', deleted = false, failSafe = false, decorative = false, className, imgClassName, children }: ThumbProps): ReactElement {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const tiled = variant === 'conv' || variant === 'header';
  const shown = src && (!deleted || tiled) && !(failSafe && failedSrc === src) ? src : null;
  const glyph = GLYPHS[variant];
  const placeholder = !glyph ? null : (deleted ? glyph.deleted : glyph.image);
  const classes = [styles.frame, styles[variant], !shown && glyph && styles.empty, className].filter(Boolean).join(' ');

  return (
    <span className={classes} aria-hidden={decorative || undefined}>
      {shown && (
        <img
          className={[styles.img, deleted && styles.imgGone, imgClassName].filter(Boolean).join(' ')}
          src={shown}
          srcSet={srcSet}
          sizes={sizes}
          alt={alt}
          loading="lazy"
          onLoad={failSafe ? (e) => { if (e.currentTarget.naturalWidth <= 1) setFailedSrc(shown); } : undefined}
          onError={failSafe ? () => setFailedSrc(shown) : undefined}
        />
      )}
      {tiled ? (
        shown ? (
          deleted && <span className={`${styles.tileLayer} ${styles.tileLayerOnPhoto}`}>{placeholder}</span>
        ) : (
          <span className={styles.tileLayer}>
            <IconTile size="md" tone="muted">{placeholder}</IconTile>
          </span>
        )
      ) : !shown && (variant === 'card' ? <span className={styles.cardPlaceholder}>{placeholder}</span> : placeholder)}
      {children}
    </span>
  );
}
