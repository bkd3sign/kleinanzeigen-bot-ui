'use client';

import { PageAction, UiIcon, showConfirm } from '@/components/ui';
import type { DashboardEditor } from '@/hooks/useDashboardEditor';

/**
 * Page-head buttons of the dashboard: „Anpassen“ starts edit mode, „Fertig“ stores the changes and ends it, and (while
 * editing) „Zurücksetzen“ stores the standard arrangement at once and leaves edit mode.
 */
export function BoardEditActions({ editor }: { editor: DashboardEditor }) {
  const { editing, isError, isLoading, isSaving, unseen, start, finish, resetToDefault } = editor;
  const blocked = !editing && (isError || isLoading);
  const hasNew = !editing && !blocked && unseen.length > 0;

  const reset = async () => {
    const confirmed = await showConfirm(
      'Anordnung auf Standard zurücksetzen?',
      'Deine Widgets, ihre Reihenfolge und Größen werden durch die Standard-Anordnung ersetzt und sofort gespeichert.',
      'Zurücksetzen',
    );
    if (confirmed) resetToDefault();
  };

  return (
    <>
      {editing && (
        <PageAction onClick={reset} disabled={isSaving}>
          <UiIcon name="rotateCcw" size={14} />
          Zurücksetzen
        </PageAction>
      )}
      <PageAction
        primary={editing}
        onClick={editing ? finish : start}
        disabled={blocked || isSaving}
        loading={isSaving}
        title={blocked ? (isError ? 'Die Anordnung wurde nicht geladen – lade die Seite neu, bevor du sie änderst.' : 'Die Anordnung wird geladen …') : hasNew ? 'Neue Widgets verfügbar' : undefined}
        marker={hasNew}
        aria-label={hasNew ? 'Anpassen – neue Widgets verfügbar' : undefined}
      >
        <UiIcon name={editing ? 'check' : 'sliders'} size={14} />
        {editing ? 'Fertig' : 'Anpassen'}
      </PageAction>
    </>
  );
}
