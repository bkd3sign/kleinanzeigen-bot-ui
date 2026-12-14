'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useJobs, useCancelJob, useRepeatJob, useResumeJob, JOBS_MAX, JOBS_PAGE } from '@/hooks/useJobs';
import { useAuth } from '@/hooks/useAuth';
import { useSort } from '@/hooks/useSort';
import { useResponderStatus, useMessagingStatus } from '@/hooks/useMessages';
import { getResponderBadge, canLoadInbox, type ResponderMode } from '@/lib/messaging/responderBadge';
import { useVncLogin } from '@/hooks/useVncLogin';
import { useQuery } from '@tanstack/react-query';
import { Badge, Button, CountBadge, DropdownMenu, MetricGrid, MetricTile, PageLoader, SectionHeading, Segmented, SegmentButton, ShowMoreButton, ShowMoreList, Table, TableActions, TableCard, Td, Th, Tr, UiIcon, showConfirm, useToast } from '@/components/ui';
import type { DropdownMenuItem } from '@/components/ui';
import { isRepeatable } from '@/lib/bot/ads-selector';
import { repeatErrorMessage } from '@/lib/bot/repeat-error';
import { repeatToasts } from '@/lib/publish-toast';
import { JobOutputModal } from './JobOutputModal';
import { VncLoginModal } from './VncLoginModal';
import { jobStatusShortLabel, SKIPPED_LABEL_DE } from '@/lib/bot/job-status';
import { jobStatusVariant, type JobStatusVariant } from '@/lib/bot/job-status-variant';
import { formatDateTime, formatDayMonthTime } from '@/lib/format-date';
import { formatPercent1 } from '@/lib/format-number';
import { formatCron } from '@/lib/bot/cron-label';
import type { Job, JobStatus, Schedule } from '@/types/bot';
import { GROUP_STATUSES, jobGroup, summarizeJobs, formatRelativeTime, type JobGroup } from './jobSummary';
import { api } from '@/lib/api/client';
import styles from './JobTracker.module.scss';

type View = 'jobs' | 'scheduled' | 'ki_messaging';
type JobSortKey = 'job_id' | 'command' | 'status' | 'started_at' | 'duration';
type GroupFilter = 'all' | JobGroup;

// What the section shows: the job history, or one of the two special tables
const VIEWS: { value: View; label: string }[] = [
  { value: 'jobs', label: 'Aufträge' },
  { value: 'scheduled', label: 'Zeitpläne' },
  { value: 'ki_messaging', label: 'KI-Nutzung' },
];

// Sub-pills under a group: one exact status each, filtered server-side like before
const STATUS_FILTER_LABEL: Record<JobStatus, string> = {
  running: 'Laufend',
  queued: 'Wartend',
  completed: 'Abgeschlossen',
  completed_with_errors: 'Mit Fehlern',
  failed: 'Fehlgeschlagen',
  mfa_required: 'MFA ausstehend',
  login_required: 'Login erforderlich',
  waiting_for_user: 'Wartet auf dich',
  skipped: SKIPPED_LABEL_DE,
};

function formatDuration(startIso: string, endIso?: string): string {
  const start = new Date(startIso).getTime();
  const end = endIso ? new Date(endIso).getTime() : Date.now();
  const diffMs = end - start;
  if (diffMs < 0) return '–';
  const seconds = Math.floor(diffMs / 1000);
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  const remainingSeconds = seconds % 60;
  if (minutes < 60) return `${minutes}m ${remainingSeconds}s`;
  const hours = Math.floor(minutes / 60);
  const remainingMinutes = minutes % 60;
  return `${hours}h ${remainingMinutes}m`;
}

function durationMs(job: Job): number {
  const start = new Date(job.started_at).getTime();
  const end = job.finished_at ? new Date(job.finished_at).getTime() : Date.now();
  return end - start;
}

const STATUS_ORDER: Record<JobStatus, number> = { running: 0, waiting_for_user: 1, mfa_required: 2, login_required: 3, queued: 4, completed: 5, skipped: 6, completed_with_errors: 7, failed: 8 };

function compareJobs(a: Job, b: Job, key: JobSortKey): number {
  if (key === 'job_id') return a.job_id.localeCompare(b.job_id);
  if (key === 'command') return a.command.localeCompare(b.command, 'de');
  if (key === 'status') return (STATUS_ORDER[a.status] ?? 9) - (STATUS_ORDER[b.status] ?? 9);
  if (key === 'started_at') return new Date(a.started_at).getTime() - new Date(b.started_at).getTime();
  if (key === 'duration') return durationMs(a) - durationMs(b);
  return 0;
}

const STATUS_DOT: Record<JobStatusVariant, string> = {
  success: styles.statusDotSuccess,
  danger: styles.statusDotDanger,
  warning: styles.statusDotWarning,
  running: styles.statusDotRunning,
  muted: styles.statusDotMuted,
};

/** Overview tiles above the job history (same tiles as the automation page). */
export function JobMetrics() {
  const { data } = useJobs();
  const { total, active, action, errors, successRate, lastStartedAt } = useMemo(() => summarizeJobs(data?.jobs ?? []), [data?.jobs]);
  // Same buckets as the group bar: running/queued, and paused until the user acts
  const busy = [active > 0 && `${active} aktiv`, action > 0 && `${action} warten auf dich`].filter(Boolean).join(' · ');
  return (
    <MetricGrid label="Übersicht">
      <MetricTile label="Aufträge" value={total} hint={busy || 'keiner aktiv'} />
      <MetricTile
        label="Erfolgreich"
        value={successRate === null ? '–' : formatPercent1(successRate)}
        tone={successRate === null ? undefined : 'success'}
      />
      <MetricTile label="Fehler" value={errors} tone={errors > 0 ? 'danger' : undefined} hint={errors > 0 ? 'prüfen' : 'alles ok'} />
      <MetricTile label="Letzter Lauf" value={lastStartedAt ? formatRelativeTime(lastStartedAt) : '–'} small />
    </MetricGrid>
  );
}

export function JobTracker() {
  const [view, setView] = useState<View>('jobs');
  const [group, setGroup] = useState<GroupFilter>('all');
  // One exact status inside the chosen group (sub-pill); null = the whole group
  const [status, setStatus] = useState<JobStatus | null>(null);
  const [selectedJobId, setSelectedJobId] = useState<string | null>(null);
  const [schedules, setSchedules] = useState<Schedule[]>([]);
  // Each load-more click asks the server for another page of the history (it caps at JOBS_MAX).
  const [limit, setLimit] = useState(JOBS_PAGE);
  const { data } = useJobs(status ?? undefined, false, limit);
  // Unfiltered history: the segmented control counts from it (same query as the page header, deduplicated).
  const { data: allData } = useJobs();
  const { user } = useAuth();
  const isAdmin = user?.role === 'admin';
  const jobs = useMemo(() => data?.jobs ?? [], [data?.jobs]);
  const counts = useMemo(() => summarizeJobs(allData?.jobs ?? []), [allData?.jobs]);
  const visibleJobs = useMemo(
    () => (group === 'all' ? jobs : jobs.filter((j) => jobGroup(j.status) === group)),
    [jobs, group],
  );

  // Counts render as a round bubble next to the label (yellow: needs the user, red: errors), never as „(n)“ text
  const segments: { value: GroupFilter; label: string; count?: number; tone?: 'warning' | 'danger' }[] = [
    { value: 'all', label: 'Alle' },
    { value: 'success', label: 'Erfolgreich' },
    { value: 'active', label: 'In Arbeit', count: counts.active },
    { value: 'action', label: 'Aktion nötig', count: counts.action, tone: 'warning' },
    { value: 'error', label: 'Fehler', count: counts.errors, tone: 'danger' },
    { value: 'skipped', label: SKIPPED_LABEL_DE },
  ];
  const subStatuses = group === 'all' ? [] : GROUP_STATUSES[group];

  const selectGroup = useCallback((next: GroupFilter) => {
    setGroup(next);
    setStatus(null);
  }, []);

  useEffect(() => {
    if (view !== 'scheduled') return;
    api.get<{ schedules: Schedule[] }>('/api/schedules?view=active')
      .then((d) => setSchedules(d.schedules))
      .catch(() => {});
  }, [view]);

  const cancelJob = useCancelJob();
  const repeatJob = useRepeatJob();
  const resumeJob = useResumeJob();
  const { toast } = useToast();

  const handleClose = useCallback(() => setSelectedJobId(null), []);

  const handleCancel = useCallback(async (jobId: string, command: string) => {
    const confirmed = await showConfirm(
      'Job abbrechen',
      `Soll der Job „${command}" wirklich abgebrochen werden?`,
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

  const handleRepeat = useCallback(async (jobId: string, command: string) => {
    try {
      // null: the quota dialog was declined — nothing started, nothing to report.
      const response = await repeatJob.mutateAsync(jobId);
      if (response) for (const t of repeatToasts(response, `„${command}" erneut gestartet`)) toast(t.type, t.message);
    } catch (err) {
      toast('error', repeatErrorMessage(err));
    }
  }, [repeatJob, toast]);

  const { sorted: sortedJobs, handleSort, sortIcon } = useSort<Job, JobSortKey>(visibleJobs, 'started_at', compareJobs);

  // Once the manual login succeeds: a paused job (waiting_for_user) just needs to resume
  // (the bot is still running in its own browser on the VNC display); a finished login_required job
  // needs a fresh retry. Resume wins — repeating a paused job would orphan it. A job paused at the
  // order form waits for the user's own resume: being signed in says nothing about the payment.
  const handleVncSuccess = useCallback(() => {
    const waitingJob = jobs.find((j) => j.status === 'waiting_for_user');
    if (waitingJob) {
      if (waitingJob.pause_reason !== 'payment') resumeJob.mutate(waitingJob.job_id);
      return;
    }
    const loginJob = jobs.find((j) => j.status === 'login_required');
    if (loginJob) repeatJob.mutate(loginJob.job_id, { onError: (err) => toast('error', repeatErrorMessage(err)) });
  }, [jobs, repeatJob, resumeJob, toast]);

  const vnc = useVncLogin(handleVncSuccess);

  return (
    <div className={styles.wrapper}>
      {(vnc.mode === 'visible' || (vnc.mode === 'auto' && vnc.loginRequired)) && (
        <div className={`${styles.vncBar} scrollRowX`}>
          <span className={styles.vncBarLabel}>Chrome-Browser</span>
          <Badge variant={vnc.active ? 'success' : 'muted'}>
            {vnc.active ? 'aktiv' : 'aus'}
          </Badge>
          <Button size="sm" variant="secondary" loading={vnc.busy} disabled={vnc.busy || vnc.modalOpen} onClick={vnc.openWindow}>
            {vnc.active ? 'Ansehen' : 'Chrome öffnen'}
          </Button>
          {vnc.active && (
            <Button
              size="sm"
              variant="ghost"
              disabled={vnc.jobRunning}
              title={vnc.jobRunning ? 'Läuft gerade ein Job — zum Stoppen den Job abbrechen' : undefined}
              onClick={vnc.stop}
            >
              Beenden
            </Button>
          )}
        </div>
      )}

      <SectionHeading
        title="Letzte Ausführungen"
        desc="Übersicht aller ausgeführten Bot-Befehle und deren Status."
        aside={
          <Segmented label="Ansicht">
            {VIEWS.map((v) => (
              <SegmentButton key={v.value} active={view === v.value} onClick={() => setView(v.value)}>
                {v.label}
              </SegmentButton>
            ))}
          </Segmented>
        }
      />

      {view === 'jobs' && (
        <div className={styles.filterRows}>
          <Segmented label="Verlauf filtern">
            {segments.map((s) => (
              <SegmentButton key={s.value} active={group === s.value} onClick={() => selectGroup(s.value)}>
                {s.label}
                <CountBadge count={s.count ?? 0} label="Aufträge" tone={s.tone} />
              </SegmentButton>
            ))}
          </Segmented>

          {subStatuses.length > 1 && (
            <Segmented label="Status filtern" size="sm">
              <SegmentButton size="sm" active={status === null} onClick={() => setStatus(null)}>
                Alle
              </SegmentButton>
              {subStatuses.map((s) => (
                <SegmentButton key={s} size="sm" active={status === s} onClick={() => setStatus((prev) => (prev === s ? null : s))}>
                  {STATUS_FILTER_LABEL[s]}
                </SegmentButton>
              ))}
            </Segmented>
          )}
        </div>
      )}

      {view === 'scheduled' ? (
        schedules.length === 0 ? (
          <div className={styles.empty}>
            <div className={styles.emptyTitle}>Keine aktiven Zeitpläne</div>
            <div className={styles.emptyDesc}>
              Aktiviere Zeitpläne auf der Automatisierung-Seite.
            </div>
          </div>
        ) : (
          <ShowMoreList items={schedules}>
            {(shown, listId) => (
          <TableCard>
            {/* Same column order as the job table: Befehl, Benutzer, details, time (only active schedules, so no status) */}
            <Table id={listId} className={styles.table}>
              <thead>
                <tr>
                  <Th>Befehl</Th>
                  {isAdmin && <Th>Benutzer</Th>}
                  <Th>Name</Th>
                  <Th>Zeitplan</Th>
                  <Th>Nächste Ausf.</Th>
                  <Th>Letzte Ausf.</Th>
                </tr>
              </thead>
              <tbody>
                {shown.map((s, i) => (
                  <Tr key={s.id} animateDelay={i * 30}>
                    <Td nowrap><span className={styles.cmd}>{s.command}</span></Td>
                    {isAdmin && <Td nowrap>{s.created_by === 'system' ? 'System' : s.created_by_label || s.created_by || '–'}</Td>}
                    <Td nowrap>{s.name}</Td>
                    <Td nowrap>{formatCron(s.cron)}</Td>
                    <Td nowrap>
                      {s.next_run ? formatDayMonthTime(s.next_run) : '–'}
                    </Td>
                    <Td nowrap>
                      {s.last_run ? formatDayMonthTime(s.last_run) : '–'}
                    </Td>
                  </Tr>
                ))}
              </tbody>
            </Table>
          </TableCard>
            )}
          </ShowMoreList>
        )
      ) : view === 'ki_messaging' ? (
        <KiMessagingTable />
      ) : visibleJobs.length === 0 ? (
        <div className={styles.empty}>
          <div className={styles.emptyIcon}>
            <UiIcon name="loaderPath" size={40} strokeWidth={1.5} />
          </div>
          <div className={styles.emptyTitle}>
            {jobs.length === 0 ? 'Noch keine Aufträge ausgeführt' : 'Keine Aufträge in dieser Ansicht'}
          </div>
          <div className={styles.emptyDesc}>
            {jobs.length === 0 ? 'Wähle oben einen Bot-Befehl aus, um loszulegen.' : 'Wähle oben „Alle“, um den ganzen Verlauf zu sehen.'}
          </div>
        </div>
      ) : (
        <>
        <TableCard>
          {/* Same table look as /admin and the ads list view: uppercase sortable head, hairline rows */}
          <Table className={styles.table}>
            <thead>
              <tr>
                <Th onSort={() => handleSort('status')} sortIcon={sortIcon('status')}>Status</Th>
                <Th onSort={() => handleSort('command')} sortIcon={sortIcon('command')}>Befehl</Th>
                {isAdmin && <Th>Benutzer</Th>}
                <Th hideNarrow onSort={() => handleSort('job_id')} sortIcon={sortIcon('job_id')}>Job ID</Th>
                <Th hideNarrow onSort={() => handleSort('duration')} sortIcon={sortIcon('duration')}>Dauer</Th>
                <Th onSort={() => handleSort('started_at')} sortIcon={sortIcon('started_at')}>Gestartet</Th>
                <Th actions>Aktion</Th>
              </tr>
            </thead>
            <tbody>
              {sortedJobs.map((job, i) => (
                <Tr
                  key={job.job_id}
                  data-job-row=""
                  animateDelay={Math.min(i * 30, 450)}
                  clickable
                  onClick={() => setSelectedJobId(job.job_id)}
                >
                  <Td>
                    <span className={styles.statusCell}>
                      <span className={`${styles.statusDot} ${STATUS_DOT[jobStatusVariant(job.status)]}`} aria-hidden="true" />
                      <Badge variant={jobStatusVariant(job.status)}>{jobStatusShortLabel(job.status, job.queue_position, job.retry_at)}</Badge>
                    </span>
                  </Td>
                  <Td nowrap><span className={styles.cmd}>{job.command}</span></Td>
                  {isAdmin && <Td nowrap>{job.user_label || job.user_id || '–'}</Td>}
                  <Td hideNarrow nowrap mono>{job.job_id}</Td>
                  <Td hideNarrow nowrap>{formatDuration(job.started_at, job.finished_at)}</Td>
                  <Td nowrap title={formatDateTime(job.started_at)}>{formatRelativeTime(job.started_at)}</Td>
                  <Td actions nowrap onClick={(e) => e.stopPropagation()}>
                    <JobActionMenu
                      job={job}
                      onDetails={setSelectedJobId}
                      onRepeat={handleRepeat}
                      onCancel={handleCancel}
                      showOpenChrome={vnc.mode === 'visible' && job.status === 'running'}
                      onOpenChrome={vnc.openWindow}
                    />
                  </Td>
                </Tr>
              ))}
            </tbody>
          </Table>
        </TableCard>
        {(data?.total ?? 0) > jobs.length && limit < JOBS_MAX && (
          <ShowMoreButton label="Mehr laden" onClick={() => setLimit((n) => Math.min(n + JOBS_PAGE, JOBS_MAX))} />
        )}
        </>
      )}

      {selectedJobId && (
        <JobOutputModal jobId={selectedJobId} onClose={handleClose} />
      )}

      {vnc.modalOpen && (
        <VncLoginModal open={vnc.modalOpen} token={vnc.token} onClose={vnc.close} scaleToFit={vnc.jobRunning} />
      )}
    </div>
  );
}

function JobActionMenu({
  job,
  onDetails,
  onRepeat,
  onCancel,
  showOpenChrome,
  onOpenChrome,
}: {
  job: Job;
  onDetails: (jobId: string) => void;
  onRepeat: (jobId: string, command: string) => void;
  onCancel: (jobId: string, command: string) => void;
  showOpenChrome: boolean;
  onOpenChrome: () => void;
}) {
  const [menuPos, setMenuPos] = useState<{ top: number; right: number } | null>(null);
  const menuBtnRef = useRef<HTMLButtonElement>(null);

  const items: DropdownMenuItem[] = [
    {
      label: 'Details ansehen',
      icon: <UiIcon name="eyeFeather" size={14} />,
      onClick: () => onDetails(job.job_id),
    },
    ...(job.status !== 'running' && job.status !== 'queued' && isRepeatable(job) ? [{
      label: 'Wiederholen',
      icon: <UiIcon name="rotateCcw" size={14} />,
      onClick: () => onRepeat(job.job_id, job.command),
    }] : []),
    // Visible mode only: open the bot's display to watch it live.
    ...(showOpenChrome ? [{
      label: 'Chrome öffnen',
      icon: <UiIcon name="monitor" size={14} />,
      onClick: () => onOpenChrome(),
    }] : []),
    ...(job.status === 'running' || job.status === 'queued' || job.status === 'waiting_for_user' ? [{
      label: 'Abbrechen',
      icon: <UiIcon name="closeCircle" size={14} />,
      onClick: () => onCancel(job.job_id, job.command),
      danger: true,
    }] : []),
  ];

  return (
    <TableActions>
      <Button
        ref={menuBtnRef}
        variant="ghost"
        size="iconSm"
        aria-label="Aktionen"
        onClick={(e) => {
          e.stopPropagation();
          const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
          setMenuPos(menuPos ? null : { top: rect.bottom + 4, right: window.innerWidth - rect.right });
        }}
      ><UiIcon name="more" size={16} /></Button>
      {menuPos && (
        <DropdownMenu items={items} pos={menuPos} anchorRef={menuBtnRef} onClose={() => setMenuPos(null)} />
      )}
    </TableActions>
  );
}

interface AdminUserMessaging {
  id: string;
  display_name: string;
  email: string;
  messaging: { sessionStatus: string; mode: string; running: boolean; lastPoll: number; sentCount: number; oooSentCount: number; pendingCount: number };
  aiAdGen: { adGenerations: number; adImageAnalyses: number };
}

function KiMessagingTable() {
  const { user } = useAuth();
  const isAdmin = user?.role === 'admin';
  const { data: responder } = useResponderStatus();
  const { data: session } = useMessagingStatus();
  const { data: adminData } = useQuery<{ users: AdminUserMessaging[] }>({
    queryKey: ['admin-messaging'],
    queryFn: () => api.get('/api/admin/messaging'),
    refetchInterval: 15000,
    enabled: isAdmin,
  });

  // Single-user fallback when not admin
  const users: AdminUserMessaging[] = isAdmin && adminData?.users
    ? adminData.users
    : [{
        id: user?.id ?? '',
        display_name: user?.display_name ?? user?.email ?? '',
        email: user?.email ?? '',
        messaging: {
          sessionStatus: session?.status ?? 'not_started',
          mode: responder?.mode ?? 'off',
          running: responder?.running ?? false,
          lastPoll: responder?.lastPoll ?? 0,
          sentCount: responder?.sentCount ?? 0,
          oooSentCount: responder?.oooSentCount ?? 0,
          pendingCount: responder?.pendingCount ?? 0,
        },
        aiAdGen: responder?.aiAdGen ?? { adGenerations: 0, adImageAnalyses: 0 },
      }];

  if (isAdmin && !adminData) return <PageLoader />;

  if (users.every(u => u.messaging.mode === 'off')) {
    return (
      <div className={styles.empty}>
        <div className={styles.emptyIcon}>
          <UiIcon name="loaderPath" size={40} strokeWidth={1.5} />
        </div>
        <div className={styles.emptyTitle}>KI-Nutzung ist deaktiviert</div>
        <div className={styles.emptyDesc}>Aktiviere den KI-Modus unter Einstellungen → KI-Nachrichten.</div>
      </div>
    );
  }

  return (
    <ShowMoreList items={users}>
      {(shown, listId) => (
    <TableCard>
      <Table id={listId} className={styles.table}>
        <thead>
          <tr>
            <Th>Benutzer</Th>
            <Th>KI-Modus</Th>
            <Th>Nachrichten</Th>
            <Th>Letzter Poll</Th>
            <Th>Ausstehend</Th>
            <Th>OOO-Antworten</Th>
            <Th>KI-Antworten</Th>
            <Th>KI-Anzeigen</Th>
            <Th>KI-Bilder</Th>
          </tr>
        </thead>
        <tbody>
          {shown.map((u, i) => {
            const modeBadge = getResponderBadge(u.messaging.mode as ResponderMode, true, canLoadInbox(u.messaging.sessionStatus));
            return (
            <Tr key={u.id} animateDelay={i * 30}>
              <Td nowrap>{u.email || u.id}</Td>
              <Td>
                {modeBadge ? (
                  <Badge variant={modeBadge.variant}>{modeBadge.short}</Badge>
                ) : (
                  <Badge variant="muted">Aus</Badge>
                )}
              </Td>
              <Td>
                <Badge variant={
                  u.messaging.sessionStatus === 'ready' ? 'success'
                  : u.messaging.sessionStatus === 'error' ? 'danger'
                  : u.messaging.sessionStatus === 'awaiting_mfa' ? 'warning'
                  : u.messaging.sessionStatus === 'browserless' ? 'info'
                  : (u.messaging.mode === 'off' || u.messaging.sessionStatus === 'not_started') ? 'muted'
                  : 'warning'
                }>
                  {u.messaging.sessionStatus === 'ready' ? (u.messaging.running ? 'Aktiv' : 'Bereit')
                  : u.messaging.sessionStatus === 'error' ? 'Fehler'
                  : u.messaging.sessionStatus === 'awaiting_mfa' ? 'MFA'
                  : u.messaging.sessionStatus === 'browserless' ? 'Bot läuft'
                  : u.messaging.sessionStatus === 'starting' || u.messaging.sessionStatus === 'logging_in' ? 'Startet'
                  : 'Aus'}
                </Badge>
              </Td>
              <Td nowrap>
                {u.messaging.lastPoll ? `vor ${Math.round((Date.now() - u.messaging.lastPoll) / 1000)}s` : '–'}
              </Td>
              <Td>{u.messaging.mode === 'off' ? '–' : u.messaging.pendingCount > 0 ? (
                  <Badge variant="warning">{u.messaging.pendingCount}</Badge>
                ) : 0}
              </Td>
              <Td>{u.messaging.oooSentCount}</Td>
              <Td>{u.messaging.mode === 'off' ? '–' : u.messaging.sentCount}</Td>
              <Td>{u.aiAdGen.adGenerations}</Td>
              <Td>{u.aiAdGen.adImageAnalyses}</Td>
            </Tr>
            );
          })}
        </tbody>
      </Table>
    </TableCard>
      )}
    </ShowMoreList>
  );
}
