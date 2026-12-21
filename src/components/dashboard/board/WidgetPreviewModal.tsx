'use client';

import { type ReactNode, useRef, useState } from 'react';
import { Badge, Button, Modal, ModalStack, SegmentButton, Segmented, SegmentedRow, UiIcon } from '@/components/ui';
import { familyOf, nearestSize } from '@/lib/dashboard/layout';
import { DATA_SOURCE_LABELS, DATA_SOURCE_REFRESH, WIDGET_CATEGORY_LABELS, sourcesOf } from '@/lib/dashboard/widget-meta';
import type { WidgetSize } from '@/lib/dashboard/widget-types';
import { WIDGETS, getWidget } from '../widgets/registry';
import type { DashboardData, WidgetDefinition } from '../widgets/types';
import { ScaledWidget } from './ScaledWidget';
import { ALL_SIZES, SIZE_HINTS, SIZE_LABELS, SIZE_WIDTHS } from './widget-sizes';
import styles from './WidgetPreviewModal.module.scss';

interface WidgetPreviewModalProps {
  /** The look shown first */
  widgetId: string | null;
  size: WidgetSize;
  /** The board's dashboard data, so the preview does not compute it a second time */
  data: DashboardData;
  /** The family's widget on the board (id and size), the preview then switches it; unset when it adds a widget */
  placed?: { id: string; size: WidgetSize };
  onClose: () => void;
  /** Placed: switch to the shown look and size; not placed: add the shown look at the shown size */
  onConfirm?: (id: string, size: WidgetSize) => void;
}

/** What a widget shows and helps with, live at each of its sizes and in every look of its family. */
export function WidgetPreviewModal({ widgetId, size, data, placed, onClose, onConfirm }: WidgetPreviewModalProps) {
  const [chosen, setChosen] = useState<{ opened: string | null; id: string | null; size: WidgetSize }>({ opened: widgetId, id: widgetId, size });
  // Every opening starts at the look and size it was opened with
  if (chosen.opened !== widgetId) setChosen({ opened: widgetId, id: widgetId, size });

  // The last widget stays rendered while the dialog fades out
  const lastRef = useRef<WidgetDefinition | undefined>(undefined);
  const current = widgetId && chosen.id ? getWidget(chosen.id) : undefined;
  if (current) lastRef.current = current;
  const widget = current ?? lastRef.current;
  if (!widget) return null;

  const looks = familyOf(WIDGETS, widget.id);
  const shownSize = widget.sizes.includes(chosen.size) ? chosen.size : nearestSize(widget.sizes, chosen.size);
  // `placed` is the only look of the family on the board, so every look can be applied
  const unchanged = placed?.id === widget.id && placed.size === shownSize;
  const sources = sourcesOf(widget);
  const refresh = [...new Set(sources.map((source) => DATA_SOURCE_REFRESH[source]))].join(', ');
  const facts: Array<[string, ReactNode]> = [
    ['Zeigt', widget.description],
    ['Hilft bei', widget.helps],
    ['In dieser Größe', widget.sizeNotes[shownSize] ?? '–'],
    ['Datenquelle', <span key="sources" className={styles.sources}>{sources.map((source) => <Badge key={source} variant="muted">{DATA_SOURCE_LABELS[source]}</Badge>)}</span>],
    ['Aktualisiert', refresh],
    ['Größen', widget.sizes.map((option) => `${SIZE_LABELS[option]} – ${SIZE_WIDTHS[option]}`).join(' · ')],
    ...(looks.length >= 2 ? [['Darstellungen', looks.map((look, i) => `V${i + 1} ${look.lookLabel}`).join(' · ')] as [string, ReactNode]] : []),
  ];
  return (
    <Modal
      open={current !== undefined}
      onClose={onClose}
      title={widget.title}
      icon={<UiIcon name="info" size={null} />}
      description={WIDGET_CATEGORY_LABELS[widget.category]}
      wide
      footer={
        <>
          <Button size="sm" onClick={onClose}>Schließen</Button>
          {onConfirm && (
            <Button
              size="sm"
              variant="primary"
              disabled={unchanged}
              onClick={() => onConfirm(widget.id, shownSize)}
            >
              {placed ? (placed.id === widget.id ? 'Größe übernehmen' : 'Darstellung übernehmen') : `Hinzufügen (${SIZE_LABELS[shownSize]})`}
            </Button>
          )}
        </>
      }
    >
      <ModalStack>
        <SegmentedRow>
          <Segmented label="Größe der Vorschau" size="sm">
            {ALL_SIZES.map((option) => {
              const offered = widget.sizes.includes(option);
              return (
                <SegmentButton
                  key={option}
                  size="sm"
                  active={option === shownSize}
                  disabled={!offered}
                  title={offered ? SIZE_HINTS[option] : `Diese Größe gibt es für „${widget.title}“${looks.length >= 2 ? ' in dieser Darstellung' : ''} nicht`}
                  onClick={() => setChosen({ ...chosen, size: option })}
                >
                  {SIZE_LABELS[option]}
                </SegmentButton>
              );
            })}
          </Segmented>
          {looks.length >= 2 && (
            <Segmented label="Darstellung der Vorschau" size="sm">
              {looks.map((look, i) => (
                <SegmentButton
                  key={look.id}
                  size="sm"
                  active={look.id === widget.id}
                  title={`Darstellung ${i + 1}: ${look.lookLabel}`}
                  ariaLabel={`Darstellung ${i + 1}: ${look.lookLabel}`}
                  onClick={() => setChosen({ ...chosen, id: look.id, size: shownSize })}
                >
                  {`V${i + 1} ${look.lookLabel}`}
                </SegmentButton>
              ))}
            </Segmented>
          )}
        </SegmentedRow>
        <div className={styles.stage}>
          <ScaledWidget widget={widget} size={shownSize} data={data} />
        </div>
        <dl className={styles.facts}>
          {facts.map(([label, value]) => (
            <div key={label} className={styles.fact}>
              <dt className={styles.factLabel}>{label}</dt>
              <dd className={styles.factValue}>{value}</dd>
            </div>
          ))}
        </dl>
      </ModalStack>
    </Modal>
  );
}
