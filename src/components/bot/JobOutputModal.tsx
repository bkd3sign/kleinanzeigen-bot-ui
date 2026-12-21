'use client';

import { useRef, useEffect, useCallback, useMemo } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useJob, useCancelJob, useRepeatJob, useResumeJob } from '@/hooks/useJobs';
import { useAdStats } from '@/hooks/useAdStats';
import { useAuth } from '@/hooks/useAuth';
import { useVncLogin } from '@/hooks/useVncLogin';
import { Modal, Badge, Spinner, Button, LinkButton, Notice, UiIcon, useToast } from '@/components/ui';
import { KA_MY_ADS_URL } from '@/lib/ka/links';
import { MfaBanner } from './MfaBanner';
import { VncLoginModal } from './VncLoginModal';
import { isRepeatable } from '@/lib/bot/ads-selector';
import { repeatErrorMessage } from '@/lib/bot/repeat-error';
import { repeatToasts } from '@/lib/publish-toast';
import { nextStartText, waitingAds } from '@/lib/publish-queue-text';
import { outcomeOf } from '@/lib/ads/quota-publish';
import { AdIssueList } from './AdIssueList';
import { LogTerminal } from '@/components/ui/LogTerminal/LogTerminal';
import { TerminalCopyButton } from './TerminalCopyButton';
import { jobModalState } from '@/lib/bot/job-modal-state';
import { jobStatusLabel } from '@/lib/bot/job-status';
import { ORDER_FORM_HINT } from '@/lib/bot/diagnostics';
import { toLocalISO } from '@/lib/format-date';
import { jobStatusVariant } from '@/lib/bot/job-status-variant';
import { notifyQuotaLink } from '@/lib/dashboard/quota-link';
import styles from './JobOutputModal.module.scss';

interface JobOutputModalProps {
  jobId: string;
  onClose: () => void;
}

export function JobOutputModal({ jobId, onClose }: JobOutputModalProps) {
  const { data: job, isLoading } = useJob(jobId);
  const pathname = usePathname();
  const { user } = useAuth();
  const cancelJob = useCancelJob();
  const repeatJob = useRepeatJob();
  const { toast } = useToast();
  const { data: stats } = useAdStats();
  // „Wiederholen“ closes the dialog only once the repeat started: a full quota opens its own dialog on top (the job
  // stays open behind it), a failure is reported instead of vanishing with the modal.
  const repeat = useCallback(() => {
    repeatJob.mutate(jobId, {
      onSuccess: (response) => {
        if (!response) return;
        // A started job needs no success toast (the list shows it); queue notes of the answer and ads that only queued still say what happened.
        for (const t of repeatToasts(response, '')) if (t.type === 'info') toast(t.type, t.message);
        const outcome = outcomeOf(response);
        if (outcome.status === 'started' && (outcome.queue?.queued ?? 0) > 0) {
          const next = nextStartText(outcome.queue!.next_start_at);
          toast('info', `${waitingAds(outcome.queue!.queued!)}${next ? ` (${next})` : ''}`);
        }
        onClose();
      },
      onError: (err) => toast('error', repeatErrorMessage(err)),
    });
  }, [jobId, onClose, repeatJob, toast]);
  const resumeJob = useResumeJob();
  const outputRef = useRef<HTMLDivElement>(null);
  // Split once per output change, not on every poll re-render
  const outputLines = useMemo(() => (job?.output ? job.output.replace(/\n+$/, '').split('\n') : []), [job?.output]);
  const isAdmin = user?.role === 'admin';
  const isRunning = job?.status === 'running' || job?.status === 'queued' || job?.status === 'waiting_for_user';
  const isFinished = job?.status === 'completed' || job?.status === 'completed_with_errors' || job?.status === 'failed' || job?.status === 'login_required' || job?.status === 'skipped';

  // On detected login: a paused job (waiting_for_user) resumes in place (bot still running,
  // keep the modal open to watch it continue); a finished login_required job gets a fresh
  // retry (which runs visible and may pause again for confirmation). A payment pause never
  // resumes on its own: being signed in says nothing about the payment.
  const handleVncSuccess = useCallback(() => {
    if (job?.status === 'waiting_for_user') {
      if (job.pause_reason !== 'payment') resumeJob.mutate(jobId);
      return;
    }
    repeat();
  }, [jobId, job?.status, job?.pause_reason, repeat, resumeJob]);
  const vnc = useVncLogin(handleVncSuccess);

  // Signal to MfaOverlay that a job modal is open
  useEffect(() => {
    jobModalState.setOpen(true);
    return () => { jobModalState.setOpen(false); };
  }, []);

  // Auto-scroll output to bottom while running
  useEffect(() => {
    if (!outputRef.current || !job) return;
    const el = outputRef.current;
    const wasAtBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 30;
    if (wasAtBottom) {
      el.scrollTop = el.scrollHeight;
    }
  }, [job?.output, job]);

  return (
    <Modal
      open
      onClose={onClose}
      title={`Job ${jobId}`}
      description="Status und Ausgabe dieses Bot-Laufs."
      icon={<UiIcon name="terminal" size={null} />}
      wide
    >
      {isLoading || !job ? (
        <div className={styles.loading}>
          <Spinner size="md" />
        </div>
      ) : (
        <div className={styles.content}>
          {/* Metadata grid */}
          <div className={styles.meta}>
            <span className={styles.metaLabel}>Befehl</span>
            <span className={styles.metaValue}>{job.command}</span>

            <span className={styles.metaLabel}>Status</span>
            <span className={styles.metaValue}>
              <Badge variant={jobStatusVariant(job.status)}>
                {jobStatusLabel(job.status, job.queue_position, job.retry_at)}
              </Badge>
            </span>

            <span className={styles.metaLabel}>Gestartet</span>
            <span className={styles.metaValue}>{toLocalISO(job.started_at)}</span>

            {job.finished_at && (
              <>
                <span className={styles.metaLabel}>Beendet</span>
                <span className={styles.metaValue}>{toLocalISO(job.finished_at)}</span>
              </>
            )}

            {job.started_at && job.finished_at && (
              <>
                <span className={styles.metaLabel}>Dauer</span>
                <span className={styles.metaValue}>
                  {(() => {
                    const ms = new Date(job.finished_at).getTime() - new Date(job.started_at).getTime();
                    if (ms < 1000) return `${ms}ms`;
                    const s = Math.round(ms / 1000);
                    if (s < 60) return `${s}s`;
                    const m = Math.floor(s / 60);
                    return `${m}m ${s % 60}s`;
                  })()}
                </span>
              </>
            )}

            {isAdmin && job.user_id && (
              <>
                <span className={styles.metaLabel}>Benutzer</span>
                <span className={styles.metaValue}>{job.user_label || job.user_id}</span>
              </>
            )}

            {job.exit_code != null && (
              <>
                <span className={styles.metaLabel}>Exit Code</span>
                <span className={styles.metaValue}>{job.exit_code}</span>
              </>
            )}

            {isRunning && (
              <>
                <span className={styles.metaLabel}>Aktion</span>
                <span className={styles.metaValue}>
                  <LinkButton disabled={cancelJob.isPending} onClick={() => cancelJob.mutate(jobId)}>
                    {cancelJob.isPending ? 'Wird abgebrochen…' : 'Abbrechen'}
                  </LinkButton>
                  {vnc.mode === 'visible' && job.status !== 'waiting_for_user' && (
                    <>
                      {' · '}
                      <LinkButton disabled={vnc.busy || vnc.modalOpen} onClick={vnc.openWindow}>
                        {vnc.busy ? 'Wird gestartet…' : 'Ansehen'}
                      </LinkButton>
                    </>
                  )}
                </span>
              </>
            )}
            {isFinished && isRepeatable(job) && (
              <>
                <span className={styles.metaLabel}>Aktion</span>
                <span className={styles.metaValue}>
                  <LinkButton disabled={repeatJob.isPending} onClick={repeat}>
                    {repeatJob.isPending ? 'Wird gestartet…' : 'Wiederholen'}
                  </LinkButton>
                </span>
              </>
            )}
          </div>

          {/* MFA Banner */}
          {job.mfa_required && (
            <MfaBanner jobId={job.job_id} />
          )}

          {/* Login-required banner — shown when login failed and a human must log in via VNC.
              Hidden in strict headless mode, which offers no VNC fallback. */}
          {job.status === 'login_required' && !job.mfa_required && vnc.mode !== 'headless' && (
            <Notice
              tone="warning"
              title="Login erforderlich"
              extra={(
                <Button
                  variant="primary"
                  size="sm"
                  disabled={vnc.busy || vnc.modalOpen}
                  onClick={vnc.start}
                >
                  {vnc.busy ? 'Wird gestartet…' : 'Chrome öffnen'}
                </Button>
              )}
            >
              Bitte einmal manuell anmelden — danach kann der Bot diese Session verwenden.
            </Notice>
          )}

          {/* Waiting-for-user banner — the bot paused in the VNC browser: at a login/CAPTCHA wall (sign in / solve it) or at
              Kleinanzeigen's order form (the bot never pays: the user pays there or cancels). Confirm to let the bot continue. */}
          {job.status === 'waiting_for_user' && (
            <Notice
              tone="warning"
              title={job.pause_reason === 'payment' ? 'Bezahlung verlangt' : 'Anmeldung erforderlich'}
              extra={(
                <>
                  <Button variant="primary" size="sm" disabled={vnc.busy || vnc.modalOpen} onClick={vnc.openWindow}>
                    Chrome öffnen
                  </Button>
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={resumeJob.isPending}
                    onClick={() => resumeJob.mutate(jobId)}
                  >
                    {resumeJob.isPending ? 'Wird fortgesetzt…' : job.pause_reason === 'payment' ? 'Bezahlt – weiter' : 'Login fertig — weiter'}
                  </Button>
                </>
              )}
            >
              {job.pause_reason === 'payment'
                ? 'Kleinanzeigen verlangt für diese Anzeige eine Bezahlung, der Bot bezahlt nie. Im Chrome-Browser selbst bezahlen und dann fortsetzen – oder den Job abbrechen.'
                : 'Der Bot wartet. Bitte im Chrome-Browser anmelden bzw. die Sicherheitsabfrage lösen, dann bestätigen.'}
            </Notice>
          )}

          {/* Likely cause of a run that did not complete: run-wide hints, then the skipped ads by cause. */}
          {isFinished && (job.hints?.length || job.ad_issues?.length) ? (
            <Notice tone="warning" title="Mögliche Ursache">
              {job.hints?.map((hint) => (
                <p key={hint} className={styles.hint}>
                  {hint}
                  {hint === ORDER_FORM_HINT && stats?.quota && (
                    <> <Link href="/dashboard#quota" onClick={() => { onClose(); notifyQuotaLink(pathname); }}>Kontingent ansehen</Link></>
                  )}
                </p>
              ))}
              {job.ad_issues && job.ad_issues.length > 0 && (
                <AdIssueList issues={job.ad_issues} jobId={jobId} linkable={job.user_id === user?.id} onNavigate={onClose} />
              )}
            </Notice>
          ) : null}

          {/* A republish kept old copies online until their replacements are active; the reminder follows on dashboard and list. */}
          {isFinished && job.retained_old_ads?.length ? (
            <Notice
              tone="info"
              title="Alte Kopie bleibt online, bis die neue freigeschaltet ist"
              actions={(
                <Button variant="ghost" size="sm" href={KA_MY_ADS_URL} external>
                  Meine Anzeigen öffnen ↗
                </Button>
              )}
            >
              {job.retained_old_ads.map((ad) => (
                <p key={ad.old_id} className={styles.hint}>
                  „{ad.title}“: alte ID {ad.old_id}, neue ID {ad.new_id} (in Prüfung). Sobald die neue aktiv ist, erinnern wir dich ans Löschen.
                </p>
              ))}
            </Notice>
          ) : null}

          {/* VNC login modal — portal rendered while the window is open; shows a
              connecting state until the session token is available. */}
          {vnc.modalOpen && (
            <VncLoginModal open={vnc.modalOpen} token={vnc.token} onClose={vnc.close} scaleToFit={vnc.jobRunning} />
          )}

          {/* Output: same terminal and colours as the logs page */}
          <LogTerminal
            lines={outputLines}
            label="Job-Ausgabe — stdout/stderr"
            emptyText="(Keine Ausgabe)"
            size="compact"
            bodyRef={outputRef}
            actions={<TerminalCopyButton lines={outputLines} doneText="Job-Ausgabe kopiert" title="Ausgabe kopieren (Taste C)" shortcut />}
          />
        </div>
      )}
    </Modal>
  );
}
