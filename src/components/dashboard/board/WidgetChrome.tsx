'use client';

import { Button, SegmentButton, Segmented, SegmentedRow, UiIcon } from '@/components/ui';
import type { DragHandlers } from '@/hooks/useWidgetDrag';
import type { WidgetMeta, WidgetSize } from '@/lib/dashboard/widget-types';
import styles from './WidgetChrome.module.scss';
import { SIZE_HINTS, SIZE_LABELS } from './widget-sizes';

/** One look of the widget's family in the V-switch. */
export interface LookOption {
  id: string;
  label: string;
}

interface WidgetChromeProps {
  widget: Pick<WidgetMeta, 'id' | 'title' | 'sizes'>;
  size: WidgetSize;
  /** The looks of the widget's family in order; the switch shows from two on */
  looks: readonly LookOption[];
  isFirst: boolean;
  isLast: boolean;
  /** Phones hide the size choice (every widget is full width there); the size chosen on wider screens decides what a phone shows */
  showSizes: boolean;
  /** Present on wide screens only: the handle then starts a drag */
  dragHandlers?: DragHandlers;
  /** The widget sits in a stack (wide screens only): the bar offers to take it out */
  stacked: boolean;
  onResize: (size: WidgetSize) => void;
  onLook: (id: string) => void;
  onUnstack: () => void;
  onMove: (delta: -1 | 1) => void;
  onRemove: () => void;
  onInfo: () => void;
}

/** Edit-mode bar above a widget: drag handle, its sizes and the looks of its family, leave the stack, move up/down, remove and the explanation. */
export function WidgetChrome({ widget, size, looks, isFirst, isLast, showSizes, dragHandlers, stacked, onResize, onLook, onUnstack, onMove, onRemove, onInfo }: WidgetChromeProps) {
  const showLooks = looks.length >= 2;
  return (
    <div className={styles.chrome}>
      {dragHandlers && (
        <span className={styles.handle} data-drag-handle title="Ziehen zum Verschieben" {...dragHandlers}>
          <UiIcon name="grip" size={18} strokeWidth={3} />
        </span>
      )}
      {(showSizes || showLooks) && (
        <div className={styles.switches}>
          <SegmentedRow>
            {showSizes && (
              <Segmented label={`Größe von ${widget.title}`} size="sm">
                {widget.sizes.map((option) => (
                  <SegmentButton key={option} size="sm" active={option === size} title={SIZE_HINTS[option]} onClick={() => onResize(option)}>
                    {SIZE_LABELS[option]}
                  </SegmentButton>
                ))}
              </Segmented>
            )}
            {showLooks && (
              <Segmented label={`Darstellung von ${widget.title}`} size="sm">
                {looks.map((option, i) => {
                  const name = `Darstellung ${i + 1}: ${option.label}`;
                  const current = option.id === widget.id;
                  return (
                    <SegmentButton
                      key={option.id}
                      size="sm"
                      active={current}
                      title={name}
                      ariaLabel={name}
                      onClick={() => onLook(option.id)}
                    >
                      {`V${i + 1}`}
                    </SegmentButton>
                  );
                })}
              </Segmented>
            )}
          </SegmentedRow>
        </div>
      )}
      <div className={styles.actions}>
        {stacked && (
          <Button size="iconSm" variant="outline" aria-label={`${widget.title} aus dem Stapel lösen`} title="Aus dem Stapel lösen" onClick={onUnstack}>
            <UiIcon name="unlink" />
          </Button>
        )}
        <Button size="iconSm" variant="outline" disabled={isFirst} aria-label={`${widget.title} nach oben verschieben`} title="Nach oben" onClick={() => onMove(-1)}>
          <UiIcon name="chevronUp" />
        </Button>
        <Button size="iconSm" variant="outline" disabled={isLast} aria-label={`${widget.title} nach unten verschieben`} title="Nach unten" onClick={() => onMove(1)}>
          <UiIcon name="chevronDown" />
        </Button>
        <Button size="iconSm" variant="outline" aria-label={`${widget.title} entfernen`} title="Entfernen" onClick={onRemove}>
          <UiIcon name="close" />
        </Button>
        <Button size="iconSm" variant="outline" aria-label={`Vorschau und Erklärung zu ${widget.title}`} title="Vorschau und Erklärung" onClick={onInfo}>
          <UiIcon name="info" />
        </Button>
      </div>
    </div>
  );
}
