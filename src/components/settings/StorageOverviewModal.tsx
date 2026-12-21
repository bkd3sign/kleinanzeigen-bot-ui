'use client';

import { Button, FieldHint, Modal, ModalList, ModalListItem, ModalSectionLabel, ModalStack, Notice, UiIcon } from '@/components/ui';
import { formatDay, localClock } from '@/lib/format-date';
import { formatInt } from '@/lib/format-number';
import { formatBytes } from '@/lib/pwa/storage';
import { periodLabel } from '@/lib/store/retention-periods';
import { CATEGORY_LABEL, categoryNoteParts, groupedCategories } from '@/lib/store/storage-labels';
import type { AdminStorage, CategoryStat, SharedSize, WorkspaceSize } from '@/types/storage';

interface Props {
  open: boolean;
  onClose: () => void;
  /** Whose workspace this is: the caller's own or a user's name. */
  title: string;
  size: WorkspaceSize | null;
  /** Installation-wide block with free disk space (admins only). */
  shared?: SharedSize | null;
  measuring: boolean;
  onRefresh: () => void;
  lowDisk?: boolean;
  shorter?: AdminStorage['shorter'];
}

const files = (n: number) => `${formatInt(n)} ${n === 1 ? 'Datei' : 'Dateien'}`;

/** „214 Dateien · 10 Anzeigen · 392 Bilder“ for a category that keeps ads with their photos, else just the file count. */
export function filesText(stat: CategoryStat): string {
  if (!stat.parts) return files(stat.files);
  const { ads, images } = stat.parts;
  return `${files(stat.files)} · ${formatInt(ads)} ${ads === 1 ? 'Anzeige' : 'Anzeigen'} · ${formatInt(images)} ${images === 1 ? 'Bild' : 'Bilder'}`;
}

/** One count block of the shared area as a list row; skipped when the layout counts it in the workspace. */
function sharedRow(title: string, count: { bytes: number; files: number } | null) {
  return count ? <ModalListItem key={title} title={title} text={files(count.files)} value={formatBytes(count.bytes)} /> : null;
}

/**
 * Read-only view of what a workspace keeps on disk, by category: sizes and file counts, never names or content.
 * Categories the app does not clean up name their folder, so the admin knows where to look on the server.
 */
export function StorageOverviewModal({ open, onClose, title, size, shared, measuring, onRefresh, lowDisk, shorter }: Props) {
  const stand = size ? localClock(size.measuredAt) : null;
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title}
      icon={<UiIcon name="outlineDatabase" size={null} />}
      description={stand ? `Stand: ${stand}` : 'Wird gemessen …'}
      wide
      footer={
        <>
          <Button variant="secondary" size="sm" loading={measuring} onClick={onRefresh}>Aktualisieren</Button>
          <Button variant="primary" size="sm" onClick={onClose}>Schließen</Button>
        </>
      }
    >
      <ModalStack>
        {lowDisk && (
          <Notice tone="warning" title="Wenig freier Speicherplatz">
            {shorter
              ? `Ein kürzerer Zeitraum für „Anzeigen“ (${periodLabel(shorter.option)}) würde ${formatInt(shorter.entriesRemoved)} Einträge aus ${formatInt(shorter.filesRemoved)} Dateien entfernen. Wenig Platz löst kein automatisches Löschen aus.`
              : 'Wenig Platz löst kein automatisches Löschen aus.'}
          </Notice>
        )}
        {!size && <FieldHint>Die Größen werden im Hintergrund gemessen und erscheinen hier, sobald sie fertig sind.</FieldHint>}
        {size && (
          <>
            {groupedCategories((category) => size.categories[category].bytes).map((group) => (
              <div key={group.id}>
                <ModalSectionLabel>{group.label}</ModalSectionLabel>
                <ModalList>
                  {group.categories.map((category) => {
                    const stat = size.categories[category];
                    const note = [filesText(stat), ...categoryNoteParts(category, stat.folders)].join(' · ');
                    return <ModalListItem key={category} title={CATEGORY_LABEL[category]} text={note} value={formatBytes(stat.bytes)} />;
                  })}
                </ModalList>
              </div>
            ))}
            <ModalList>
              <ModalListItem title="Gesamt" text={files(size.files)} value={formatBytes(size.bytes)} />
            </ModalList>

            {size.datasets.length > 0 && (
              <div>
                <ModalSectionLabel>Verlauf im Detail</ModalSectionLabel>
                <ModalList>
                  {size.datasets.map((d) => (
                    <ModalListItem
                      key={d.name}
                      title={d.name}
                      text={[
                        d.oldest ? `ältester Eintrag ${formatDay(d.oldest)}` : null,
                        d.lastWrite ? `zuletzt geschrieben ${formatDay(d.lastWrite)}` : null,
                        d.version !== null ? `Version ${d.version}` : null,
                      ].filter(Boolean).join(' · ') || files(d.files)}
                      value={formatBytes(d.bytes)}
                    />
                  ))}
                </ModalList>
              </div>
            )}
          </>
        )}

        {shared && (
          <div>
            <ModalSectionLabel>Gemeinsam genutzt</ModalSectionLabel>
            <ModalList>
              {sharedRow('Einstellungen und Systemdateien', shared.config)}
              {sharedRow('Bot-Protokoll', shared.botLog)}
              {sharedRow('Gemeinsame Daten', shared.data)}
              {sharedRow('Sonstiges', shared.other)}
              {shared.botBinaryBytes !== null && <ModalListItem title="Programm: Bot" value={formatBytes(shared.botBinaryBytes)} />}
              {shared.freeBytes !== null && (
                <ModalListItem
                  title="Freier Speicherplatz"
                  text={shared.totalBytes !== null ? `von ${formatBytes(shared.totalBytes)}` : undefined}
                  value={formatBytes(shared.freeBytes)}
                />
              )}
            </ModalList>
          </div>
        )}
      </ModalStack>
    </Modal>
  );
}
