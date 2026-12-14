'use client';

import { useState, useCallback } from 'react';
import { api } from '@/lib/api/client';
import { useToast } from '@/components/ui';
import { useQueryClient } from '@tanstack/react-query';
import { invalidatePublishQueue } from '@/hooks/usePublishQueue';
import { MfaCodeInput } from './MfaCodeInput';

interface MfaBannerProps {
  jobId: string;
  /** Only the controls, for use inside a Modal. */
  inModal?: boolean;
}

export function MfaBanner({ jobId, inModal = false }: MfaBannerProps) {
  const [preparePending, setPreparePending] = useState(false);
  const [submitPending, setSubmitPending] = useState(false);
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const handlePrepare = useCallback(async () => {
    setPreparePending(true);
    try {
      await api.post('/api/bot/mfa/prepare', { job_id: jobId });
      toast('success', 'Login gestartet — neuer Code wird gesendet.');
    } catch (err) {
      toast('error', err instanceof Error ? err.message : 'Login fehlgeschlagen');
    } finally {
      setPreparePending(false);
    }
  }, [jobId, toast]);

  const handleSubmit = useCallback(async (code: string) => {
    setSubmitPending(true);
    try {
      const res = await api.post<{ message?: string; queued?: number }>('/api/bot/mfa/submit', { job_id: jobId, code });
      // `queued` is only set when the ads went back to the publish queue instead of starting
      toast(res.queued === undefined ? 'success' : 'info', res.message || 'MFA erfolgreich');
      invalidatePublishQueue(queryClient);
      queryClient.invalidateQueries({ queryKey: ['job', jobId] });
    } catch (err) {
      toast('error', err instanceof Error ? err.message : 'MFA fehlgeschlagen — versuche „Neuen Code anfordern"');
      setSubmitPending(false);
    }
  }, [jobId, toast, queryClient]);

  return (
    <MfaCodeInput
      title="Verifizierung erforderlich"
      description="Gib den Code aus der SMS/E-Mail ein."
      onSubmit={handleSubmit}
      onPrepare={handlePrepare}
      submitPending={submitPending}
      preparePending={preparePending}
      inModal={inModal}
    />
  );
}
