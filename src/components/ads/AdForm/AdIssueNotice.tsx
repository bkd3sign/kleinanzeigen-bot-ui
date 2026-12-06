'use client';

import { useEffect, useRef, type ReactNode } from 'react';
import { Notice } from '@/components/ui';
import type { AdIssue, AdIssueArea } from '@/types/bot';
import styles from './AdIssueNotice.module.scss';

interface AdIssueNoticeProps {
  jobId: string;
  cause: string;
  /** The fix is in the form already: say that saving is the last step instead of offering it. */
  resolved?: boolean;
  /** Catalog sentence for the same field (e.g. category gone): leads the box, the rejection becomes a point under it. */
  intro?: string;
  /** Suggested fix, e.g. the values Kleinanzeigen offers. */
  children?: ReactNode;
  /** Part of the run's result the issue belongs to; delete/extend/reserve results are no publish rejection. */
  area?: AdIssueArea;
  /** Result of a draft run: the notice says whether the draft may exist instead of calling it a rejected publish. */
  draft?: AdIssue['draft'];
}

/** Why the last run skipped this ad, at the field it concerns, in one box; scrolls itself into view once. */
export function AdIssueNotice({ jobId, cause, resolved = false, intro, children, area, draft }: AdIssueNoticeProps) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }, []);

  // A skipped or failed bot action is no rejected publish: warning tone, no alert, own title. A draft run has its own titles.
  const botRun = area === 'account' || area === 'action' || draft !== undefined;
  const rejection = draft
    ? `Entwurf beim letzten Lauf abgelehnt (Job ${jobId}): ${cause}.`
    : `Beim letzten Veröffentlichen abgelehnt (Job ${jobId}): ${cause}.`;
  return (
    <div ref={ref} className={styles.wrap}>
      <Notice
        tone={botRun ? 'warning' : 'danger'}
        role={botRun ? 'status' : 'alert'}
        compact
        title={draft
          ? (draft === 'uncertain' ? 'Entwurf eventuell gespeichert' : 'Entwurf nicht gespeichert')
          : botRun
            ? (area === 'account' ? 'Nicht in deinem Kleinanzeigen-Konto' : 'Beim letzten Bot-Lauf fehlgeschlagen')
            : intro ? 'Kategorie bitte neu wählen' : 'Beim letzten Veröffentlichen abgelehnt'}
        items={intro ? [rejection] : undefined}
        extra={resolved ? undefined : children}
        done={resolved ? `Übernommen. Jetzt speichern, dann ist die Anzeige beim nächsten ${draft ? 'Entwurf-Lauf' : 'Veröffentlichen'} wieder dabei.` : undefined}
      >
        {intro ?? `Job ${jobId}: ${cause}.`}
      </Notice>
    </div>
  );
}
