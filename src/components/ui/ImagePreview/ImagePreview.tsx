'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { MAX_SCALE, usePinchZoom, type SwipeDirection } from '@/hooks/usePinchZoom';
import { Button } from '../Button/Button';
import { CloseButton } from '../CloseButton/CloseButton';
import { UiIcon } from '../UiIcon/UiIcon';
import styles from './ImagePreview.module.scss';

interface ImagePreviewProps {
  src: string;
  onClose: () => void;
  images?: string[];
  initialIndex?: number;
}

export function ImagePreview({ src, onClose, images, initialIndex = 0 }: ImagePreviewProps) {
  const isGallery = images && images.length > 1;
  const [currentIndex, setCurrentIndex] = useState(initialIndex);
  const displaySrc = isGallery ? images[currentIndex] : src;
  const imgRef = useRef<HTMLImageElement>(null);
  const overlayRef = useRef<HTMLDivElement>(null);

  const navigate = useCallback((dir: 'prev' | 'next') => {
    if (!isGallery) return;
    setCurrentIndex(i =>
      dir === 'next'
        ? (i + 1) % images.length
        : (i - 1 + images.length) % images.length,
    );
  }, [isGallery, images]);

  const handleSwipe = useCallback((direction: SwipeDirection) => {
    if (direction === 'down') onClose();
    else navigate(direction === 'left' ? 'next' : 'prev');
  }, [onClose, navigate]);

  const { scale, x, y, isZoomed, reset, zoomIn, zoomOut } = usePinchZoom(imgRef, { onSwipe: handleSwipe, surface: overlayRef });

  // Every image starts unzoomed.
  useEffect(() => { reset(); }, [displaySrc, reset]);

  useEffect(() => {
    function handleKey(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose();
      if (e.key === 'ArrowLeft') navigate('prev');
      if (e.key === 'ArrowRight') navigate('next');
      // Browser zoom shortcuts (Ctrl/Cmd + + - 0) and typing in a field behind the overlay are not image zoom.
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.isContentEditable || t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement)) return;
      if (e.key === '+') zoomIn();
      if (e.key === '-') zoomOut();
      if (e.key === '0') reset();
    }
    document.addEventListener('keydown', handleKey);
    return () => document.removeEventListener('keydown', handleKey);
  }, [onClose, navigate, zoomIn, zoomOut, reset]);

  return createPortal(
    <div
      ref={overlayRef}
      className={styles.overlay}
      role="dialog"
      aria-modal="true"
      onClick={onClose}
    >
      <img
        ref={imgRef}
        src={displaySrc}
        alt=""
        className={styles.img}
        style={{
          '--zoom-scale': scale,
          '--zoom-x': `${x}px`,
          '--zoom-y': `${y}px`,
        } as React.CSSProperties}
        onClick={e => e.stopPropagation()}
        draggable={false}
      />

      <div className={styles.zoomControls} onClick={e => e.stopPropagation()}>
        <Button
          variant="darkSecondary"
          size="icon"
          onClick={zoomOut}
          disabled={!isZoomed}
          aria-label="Verkleinern"
        ><UiIcon name="minus" size="lg" /></Button>
        <Button
          variant="darkSecondary"
          size="icon"
          onClick={zoomIn}
          disabled={scale >= MAX_SCALE}
          aria-label="Vergrößern"
        ><UiIcon name="plus" size="lg" /></Button>
      </div>

      {isGallery && (
        <Button
          variant="darkSecondary"
          size="icon"
          className={`${styles.navBtn} ${styles.navBtnPrev}`}
          onClick={e => { e.stopPropagation(); navigate('prev'); }}
          aria-label="Vorheriges Bild"
        ><UiIcon name="chevronLeft" size="2xl" /></Button>
      )}

      {isGallery && (
        <Button
          variant="darkSecondary"
          size="icon"
          className={`${styles.navBtn} ${styles.navBtnNext}`}
          onClick={e => { e.stopPropagation(); navigate('next'); }}
          aria-label="Nächstes Bild"
        ><UiIcon name="chevronRight" size="2xl" /></Button>
      )}

      {isGallery && (
        <div className={styles.counter} onClick={e => e.stopPropagation()}>
          {currentIndex + 1} / {images.length}
        </div>
      )}

      <CloseButton
        className={styles.close}
        onClick={e => { e.stopPropagation(); onClose(); }}
      />
    </div>,
    document.body,
  );
}
