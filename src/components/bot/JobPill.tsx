'use client';

import { useState, useMemo, useEffect, useRef, useCallback } from 'react';
import { useJobs, useCancelJob } from '@/hooks/useJobs';
import { useRefreshOnJobFinish } from '@/hooks/useRefreshOnJobFinish';
import { useAuth } from '@/hooks/useAuth';
import { JobOutputModal } from './JobOutputModal';
import { Badge, Button, CloseButton, IconTile, TextLink, UiIcon, showConfirm, useToast } from '@/components/ui';
import { pillSummary } from './jobSummary';
import { jobStatusShortLabel } from '@/lib/bot/job-status';
import { jobStatusVariant } from '@/lib/bot/job-status-variant';
import { formatDayMonthTime } from '@/lib/format-date';
import styles from './JobPill.module.scss';
import { useGuiUpdateCheck } from '@/hooks/useGuiUpdateCheck';
import { useAboutModal } from '@/contexts/AboutModalContext';
import { usePillClearance } from '@/hooks/usePillClearance';

export function JobPill() {
  const { data } = useJobs();
  // JobPill is always mounted in the AppShell — the single place that watches job ends.
  useRefreshOnJobFinish(data?.jobs);
  const { user } = useAuth();
  const [expanded, setExpanded] = useState(false);
  const [selectedJobId, setSelectedJobId] = useState<string | null>(null);
  const [dismissedJobId, setDismissedJobId] = useState<string | null>(() => {
    if (typeof window !== 'undefined') return sessionStorage.getItem('job-pill-dismissed');
    return null;
  });
  const wrapperRef = useRef<HTMLDivElement>(null);
  const pillRef = useRef<HTMLButtonElement & HTMLDivElement>(null);
  const cancelJob = useCancelJob();
  const { toast } = useToast();
  const isAdmin = user?.role === 'admin';
  const { latestVersion, visible: updateVisible, dismiss: dismissUpdate } = useGuiUpdateCheck(isAdmin);
  const { openAbout } = useAboutModal();

  const handleCancel = useCallback(async (jobId: string, command: string, e: React.MouseEvent) => {
    e.stopPropagation();
    const confirmed = await showConfirm(
      'Job abbrechen',
      `Soll der Job „${command}“ wirklich abgebrochen werden?`,
      'Abbrechen',
      'Zurück',
      undefined,
      'dangerSolid',
    );
    if (confirmed) {
      try {
        await cancelJob.mutateAsync(jobId);
        toast('success', 'Job abgebrochen');
      } catch {
        toast('error', 'Job konnte nicht abgebrochen werden');
      }
    }
  }, [cancelJob, toast]);

  // Close panel on outside click
  useEffect(() => {
    if (!expanded) return;
    const handleClick = (e: MouseEvent) => {
      if (wrapperRef.current && !wrapperRef.current.contains(e.target as Node)) {
        setExpanded(false);
      }
    };
    document.addEventListener('click', handleClick);
    return () => document.removeEventListener('click', handleClick);
  }, [expanded]);

  const recentJobs = useMemo(() => {
    if (!data?.jobs) return [];
    const now = Date.now();
    const thirtyMinAgo = now - 1800000;
    const mfaTimeout = now - 15 * 60 * 1000;
    return data.jobs
      .filter((j) => {
        if (j.status === 'running') return true;
        // MFA jobs: only show for 15 minutes after completion
        if (j.status === 'mfa_required') {
          const endTime = j.finished_at ? new Date(j.finished_at).getTime() : new Date(j.started_at).getTime();
          return endTime > mfaTimeout;
        }
        return new Date(j.started_at).getTime() > thirtyMinAgo;
      })
      .slice(0, 5);
  }, [data?.jobs]);

  const running = useMemo(() => recentJobs.filter((j) => j.status === 'running').length, [recentJobs]);
  const { tone, text: pillText } = useMemo(() => pillSummary(recentJobs), [recentJobs]);

  // Check if pill should be hidden (all current jobs were dismissed)
  const newestJobId = recentJobs[0]?.job_id ?? null;
  const isDismissed = dismissedJobId !== null && newestJobId === dismissedJobId;
  const hasJobs = recentJobs.length > 0 && !isDismissed;

  // Jobs take priority; the update state fills the same slot when idle.
  const showUpdate = !hasJobs && updateVisible;
  usePillClearance(pillRef, hasJobs || showUpdate, hasJobs ? 'jobs' : 'update');

  if (!hasJobs && !showUpdate) return null;

  // Update-available state: same pill slot, opens the About modal on click.
  if (showUpdate && latestVersion) {
    return (
      <div className={styles.tracker}>
        <div ref={pillRef} className={`${styles.pill} ${styles.pillUpdate}`}>
          <Button variant="bare" className={styles.updateBody} onClick={openAbout} title="Details anzeigen">
            <IconTile size="sm" tone="accent" round><span className={styles.dot} /></IconTile>
            <span className={styles.pillText}>
              <span className={styles.pillTitle}>Update verfügbar</span>
              <span className={styles.pillSub}>Version {latestVersion}</span>
            </span>
          </Button>
          <CloseButton size="sm" aria-label="Ausblenden" onClick={dismissUpdate} />
        </div>
      </div>
    );
  }

  // Second line: the command of the job the title is about
  const subject = recentJobs.find((j) => (running > 0 ? j.status === 'running' : true));

  return (
    <>
      <div className={styles.tracker} ref={wrapperRef}>
        {/* Panel */}
        {expanded && (
          <div className={styles.panel}>
            <div className={styles.panelHeader}>
              <span className={styles.panelTitle}>Aufträge</span>
              <CloseButton
                size="sm"
                onClick={(e) => {
                  e.stopPropagation();
                  setExpanded(false);
                  if (newestJobId) {
                    setDismissedJobId(newestJobId);
                    sessionStorage.setItem('job-pill-dismissed', newestJobId);
                  }
                }}
              />
            </div>
            <div className={styles.panelList}>
              {recentJobs.map((job) => (
                <div
                  key={job.job_id}
                  className={styles.item}
                  onClick={() => { setSelectedJobId(job.job_id); setExpanded(false); }}
                >
                  <div className={styles.itemBadge}>
                    <Badge variant={jobStatusVariant(job.status)}>
                      {jobStatusShortLabel(job.status, job.queue_position, job.retry_at)}
                    </Badge>
                  </div>
                  <div className={styles.itemInfo}>
                    <div className={styles.itemCmd}>{job.command}</div>
                    <div className={styles.itemTime}>
                      {isAdmin && job.user_id ? `${job.user_label || job.user_id} · ` : ''}
                      {formatDayMonthTime(job.started_at)}
                    </div>
                  </div>
                  {job.status === 'running' && (
                    <Button
                      variant="danger"
                      size="iconSm"
                      aria-label="Abbrechen"
                      onClick={(e) => handleCancel(job.job_id, job.command, e)}
                    ><UiIcon name="close" size={14} /></Button>
                  )}
                </div>
              ))}
            </div>
            {isAdmin && (
              <div className={styles.panelFooter}>
                <TextLink href="/logs" tone="muted" onClick={() => setExpanded(false)}>Alle Aufträge in den Logs</TextLink>
              </div>
            )}
          </div>
        )}

        {/* Pill */}
        <Button
          variant="bare"
          ref={pillRef}
          className={`${styles.pill}${running > 0 ? ` ${styles.pillRunning}` : ''}`}
          onClick={() => setExpanded(!expanded)}
          aria-expanded={expanded}
        >
          <IconTile size="sm" tone={tone} round>
            <span className={`${styles.dot}${running > 0 ? ` ${styles.dotPulse}` : ''}`} />
          </IconTile>
          <span className={styles.pillText}>
            <span className={styles.pillTitle}>{pillText}</span>
            {subject && <span className={styles.pillSub}>{subject.command}</span>}
          </span>
          <span className={`${styles.chevron} ${expanded ? styles.chevronOpen : ''}`} aria-hidden="true">
            <UiIcon name="chevronDown" size={12} />
          </span>
        </Button>
      </div>

      {selectedJobId && (
        <JobOutputModal jobId={selectedJobId} onClose={() => setSelectedJobId(null)} />
      )}
    </>
  );
}
