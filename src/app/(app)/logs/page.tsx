'use client';

import { LogViewer } from '@/components/bot/LogViewer';
import { JobTracker, JobMetrics } from '@/components/bot/JobTracker';
import { PageContainer, PageHeader, PageSections } from '@/components/ui';
import { useAuth } from '@/hooks/useAuth';

export default function BotPage() {
  const { user } = useAuth();
  // GET /api/logs merges every user's log, so it is admin-only; users see their jobs above.
  const isAdmin = user?.role === 'admin';
  return (
    <PageContainer width="subpage" className="animStagger">
      <PageHeader
        eyebrow="System-Logs"
        title="Logs & Verlauf"
        subtitle="Übersicht aller ausgeführten Bot-Befehle, Cron-Jobs und Echtzeit-Systemprotokolle."
      />

      <PageSections>
        <JobMetrics />

        <section aria-label="Job-Verlauf">
          <JobTracker />
        </section>

        {isAdmin && (
          <section aria-label="Logs">
            <LogViewer />
          </section>
        )}
      </PageSections>
    </PageContainer>
  );
}
