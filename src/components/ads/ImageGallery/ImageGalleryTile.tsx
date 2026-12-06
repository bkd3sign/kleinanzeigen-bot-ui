'use client';

import { useRef } from 'react';
import { REORDER_INDEX_ATTR, type PointerHandlers } from '@/hooks/useTouchReorder';
import { Button, TileRemoveButton, UiIcon } from '@/components/ui';
import styles from './ImageGallery.module.scss';

export interface TileDragHandlers {
  start: (e: React.DragEvent, index: number) => void;
  over: (e: React.DragEvent, index: number) => void;
  leave: () => void;
  drop: (e: React.DragEvent, index: number) => void;
  end: () => void;
}

interface ImageGalleryTileProps {
  name: string;
  index: number;
  count: number;
  /** Full-size URL; null while the file is neither local nor reachable (placeholder with the name). */
  url: string | null;
  thumbSrc: string | null;
  isDragging: boolean;
  isDragOver: boolean;
  drag: TileDragHandlers;
  touch: PointerHandlers;
  onPreview: () => void;
  onRemove: () => void;
  onMove: (from: number, to: number) => void;
}

export function ImageGalleryTile({
  name, index, count, url, thumbSrc, isDragging, isDragOver, drag, touch, onPreview, onRemove, onMove,
}: ImageGalleryTileProps) {
  // A long press on touch would also start the browser's native HTML5 drag: the touch reorder owns it.
  const touchPointer = useRef(false);

  return (
    <div
      className={`${styles.item} ${index === 0 ? styles.itemMain : ''} ${isDragging ? styles.itemDragging : ''} ${isDragOver ? styles.itemDragOver : ''}`}
      {...{ [REORDER_INDEX_ATTR]: index }}
      draggable
      onDragStart={(e) => {
        if (touchPointer.current) { e.preventDefault(); return; }
        drag.start(e, index);
      }}
      onDragOver={(e) => drag.over(e, index)}
      onDragLeave={drag.leave}
      onDrop={(e) => drag.drop(e, index)}
      onDragEnd={drag.end}
      onPointerDown={(e) => { touchPointer.current = e.pointerType === 'touch'; touch.onPointerDown(e); }}
      onPointerMove={touch.onPointerMove}
      onPointerUp={touch.onPointerUp}
      onPointerCancel={touch.onPointerCancel}
      onContextMenu={(e) => { if (touchPointer.current) e.preventDefault(); }}
    >
      {url ? (
        // Not draggable itself: Chromium would attach the image as a file, which the form treats as an upload (drop overlay during a reorder)
        <img
          src={thumbSrc ?? url}
          alt={name}
          className={styles.thumb}
          loading="lazy"
          draggable={false}
          onClick={onPreview}
        />
      ) : (
        <div className={styles.placeholder}>{name}</div>
      )}
      {/* The bot uploads the images in this order; the first one becomes the ad's main photo */}
      {index === 0
        ? <span className={styles.badgeMain}>Hauptbild</span>
        : <span className={styles.badge}>{index + 1}</span>}
      <span className={styles.name} title={name}>{name}</span>
      <TileRemoveButton
        className={styles.deleteBtn}
        onClick={(e) => { e.stopPropagation(); onRemove(); }}
        aria-label="Bild entfernen"
        title="Bild entfernen"
      />
      {index > 0 && (
        <Button
          variant="darkSecondary"
          size="iconSm"
          className={`${styles.moveBtn} ${styles.moveBtnLeft}`}
          data-move="left"
          onClick={(e) => { e.stopPropagation(); onMove(index, index - 1); }}
          aria-label="Nach links verschieben"
          title="Nach links verschieben"
        ><UiIcon name="chevronLeft" size={16} /></Button>
      )}
      {index < count - 1 && (
        <Button
          variant="darkSecondary"
          size="iconSm"
          className={`${styles.moveBtn} ${styles.moveBtnRight}`}
          data-move="right"
          onClick={(e) => { e.stopPropagation(); onMove(index, index + 1); }}
          aria-label="Nach rechts verschieben"
          title="Nach rechts verschieben"
        ><UiIcon name="chevronRight" size={16} /></Button>
      )}
    </div>
  );
}
