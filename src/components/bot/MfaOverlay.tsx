'use client';

import { useMemo, useState, useEffect, useCallback, useSyncExternalStore } from 'react';
import { useJobs } from '@/hooks/useJobs';
import { useAuth } from '@/hooks/useAuth';
import { useMessagingStatus, useSubmitMessagingMfa, usePrepareMessagingMfa, useResponderStatus } from '@/hooks/useMessages';
import { Modal, UiIcon } from '@/components/ui';
import { useWakeLock } from '@/hooks/useWakeLock';
import { MfaBanner } from './MfaBanner';
import { MfaCodeInput } from './MfaCodeInput';
import { jobModalState } from '@/lib/bot/job-modal-state';
import { isResponderActive } from '@/lib/messaging/responderBadge';

/**
 * Global overlay that appears when a bot job requires MFA, or when the messaging session requires MFA while a
 * responder mode is active (auto/review/out-of-office). Mounted once in AppShell.
 */
const MFA_TIMEOUT_MS = 15 * 60 * 1000;

export function MfaOverlay() {
  const { data } = useJobs();
  const { user } = useAuth();
  const [dismissedJobId, setDismissedJobId] = useState<string | null>(null);

  // --- Bot MFA ---
  const mfaJob = useMemo(() => {
    const now = Date.now();
    return data?.jobs.find((j) => {
      if (!j.mfa_required || j.user_id !== user?.id) return false;
      if (j.status === 'running') return true;
      if (j.status !== 'mfa_required') return false;
      const endTime = j.finished_at ? new Date(j.finished_at).getTime() : new Date(j.started_at).getTime();
      return now - endTime < MFA_TIMEOUT_MS;
    });
  }, [data?.jobs, user?.id]);

  useEffect(() => {
    if (!mfaJob || mfaJob.job_id !== dismissedJobId) {
      setDismissedJobId(null);
    }
  }, [mfaJob, dismissedJobId]);

  const jobModalOpen = useSyncExternalStore(jobModalState.subscribe, jobModalState.getSnapshot, () => false);
  const showBotMfa = !!mfaJob && dismissedJobId !== mfaJob.job_id && !jobModalOpen;

  // --- Messaging MFA (only when KI mode is active) ---
  const { data: msgStatus } = useMessagingStatus();
  const { data: responder } = useResponderStatus();
  const [dismissedMsgMfa, setDismissedMsgMfa] = useState(false);

  const kiActive = isResponderActive(responder?.mode);
  const showMsgMfa = !showBotMfa && kiActive && msgStatus?.status === 'awaiting_mfa' && !dismissedMsgMfa;

  useEffect(() => {
    if (msgStatus?.status !== 'awaiting_mfa') {
      setDismissedMsgMfa(false);
    }
  }, [msgStatus?.status]);

  // The phone must not lock while a code is needed: in this modal, dismissed, or in the job log (own banner).
  useWakeLock(!!mfaJob || (kiActive && msgStatus?.status === 'awaiting_mfa'));

  if (showBotMfa) {
    return (
      <Modal
        open
        onClose={() => setDismissedJobId(mfaJob.job_id)}
        title="Verifizierung erforderlich"
        description="Gib den Code aus der SMS/E-Mail ein."
        icon={<UiIcon name="lock" size={null} />}
      >
        <MfaBanner jobId={mfaJob.job_id} inModal />
      </Modal>
    );
  }

  if (showMsgMfa) {
    return (
      <Modal
        open
        onClose={() => setDismissedMsgMfa(true)}
        title="Nachrichten-Verifizierung"
        description="Kleinanzeigen verlangt einen Bestätigungscode. Automatische Antworten sind pausiert."
        icon={<UiIcon name="lock" size={null} />}
      >
        <MessagingMfaContent />
      </Modal>
    );
  }

  return null;
}

function MessagingMfaContent() {
  const mfa = useSubmitMessagingMfa();
  const prepare = usePrepareMessagingMfa();

  const handleSubmit = useCallback(async (code: string) => {
    mfa.mutate(code);
  }, [mfa]);

  const handlePrepare = useCallback(async () => {
    prepare.mutate();
  }, [prepare]);

  return (
    <MfaCodeInput
      title="Nachrichten-Verifizierung"
      description="Kleinanzeigen verlangt einen Bestätigungscode. Automatische Antworten sind pausiert."
      onSubmit={handleSubmit}
      onPrepare={handlePrepare}
      submitPending={mfa.isPending}
      preparePending={prepare.isPending}
      inModal
    />
  );
}
