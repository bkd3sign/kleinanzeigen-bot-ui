import type { ReactNode } from 'react';
import { UiIcon } from '../UiIcon/UiIcon';
import { Segmented, SegmentButton, SegmentDivider } from '../Segmented/Segmented';
import styles from './Section.module.scss';

/** Row above an accordion stack: section count + note, „Alle öffnen“ / „Alle schließen“ segment. */
export function SectionToolbar({
  count,
  note,
  onOpenAll,
  onCloseAll,
}: {
  count: number;
  note?: ReactNode;
  onOpenAll: () => void;
  onCloseAll: () => void;
}) {
  return (
    <div className={styles.toolbar}>
      <div className={styles.toolbarInfo}>
        <span className={styles.toolbarCount}>{count} Abschnitte</span>
        {note && (
          <>
            <span aria-hidden="true">·</span>
            <span>{note}</span>
          </>
        )}
      </div>
      <Segmented label="Abschnitte">
        <SegmentButton onClick={onOpenAll}>
          <UiIcon name="expandArrows" size={14} />
          Alle öffnen
        </SegmentButton>
        <SegmentDivider />
        <SegmentButton onClick={onCloseAll}>
          <UiIcon name="collapseArrows" size={14} />
          Alle schließen
        </SegmentButton>
      </Segmented>
    </div>
  );
}
