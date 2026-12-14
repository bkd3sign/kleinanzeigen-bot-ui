'use client';

import { LiveDataStatus } from '@/components/shared/LiveDataStatus';
import { PageContainer, PageHeader, PageSections } from '@/components/ui';
import { RetainedOldAdBanner } from '@/components/ads/RetainedOldAdBanner';
import { BoardEditActions } from '@/components/dashboard/board/BoardEditActions';
import { WidgetBoard } from '@/components/dashboard/board/WidgetBoard';
import { useDashboardEditor } from '@/hooks/useDashboardEditor';
import { useLeaveGuard } from '@/hooks/useLeaveGuard';
import type { LeaveCopy } from '@/lib/navigation/leave-guard';

const LEAVE_COPY: LeaveCopy = {
  title: 'Ungespeicherte Änderungen verwerfen?',
  message: 'Deine Änderungen am Dashboard sind noch nicht gespeichert und gehen verloren. Gespeichert wird mit „Fertig“.',
};

export default function DashboardPage() {
  const editor = useDashboardEditor();
  // Changes are stored with „Fertig“: leaving before asks first
  useLeaveGuard(editor.dirty, LEAVE_COPY);
  return (
    <PageContainer>
      <PageHeader
        eyebrow="Übersicht"
        title="Dashboard"
        subtitle="Verkaufswert, offene Aufgaben, die nächsten 7 Tage und die Zahlen deiner Anzeigen auf einen Blick."
        actions={
          <>
            <LiveDataStatus />
            <BoardEditActions editor={editor} />
          </>
        }
      />
      <PageSections>
        <RetainedOldAdBanner />
        <WidgetBoard editor={editor} />
      </PageSections>
    </PageContainer>
  );
}
