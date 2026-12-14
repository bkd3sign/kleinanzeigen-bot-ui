'use client';

import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { showConfirm, useToast } from '@/components/ui';
import { AD_STATS_QUERY_KEY } from '@/hooks/useAdStats';
import { useAuth } from '@/hooks/useAuth';
import { invalidatePublishQueue } from '@/hooks/usePublishQueue';
import { api } from '@/lib/api/client';
import { adsCount, nextStartText, waitingAds } from '@/lib/publish-queue-text';
import type { PublishQueueState } from '@/types/publish-queue';

export type QueueAction = 'resume' | 'admin-resume' | 'check' | 'clear' | 'ignore';

interface ResumeAnswer { started: number; next_start_at?: string }
interface CheckAnswer { used: number | null; limit: number | null; quota_stop: boolean }
interface IgnoreAnswer { started: number; waiting: number }

/**
 * The buttons of the publish queue (resume, re-read the quota, clear, start past the limit): each spins while it runs,
 * a toast says the result or the error, and the queue, the lists and the quota reload afterwards.
 */
export function usePublishQueueActions(queue: PublishQueueState) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const { user } = useAuth();
  const [busy, setBusy] = useState<QueueAction | null>(null);

  const run = async (action: QueueAction, work: () => Promise<void>) => {
    setBusy(action);
    try {
      await work();
    } catch (err) {
      toast('error', err instanceof Error ? err.message : 'Aktion fehlgeschlagen');
    } finally {
      setBusy(null);
      invalidatePublishQueue(queryClient);
      if (action === 'check') queryClient.invalidateQueries({ queryKey: AD_STATS_QUERY_KEY });
    }
  };

  const resume = () => run('resume', async () => {
    const res = await api.post<ResumeAnswer>('/api/publish-queue/resume');
    const next = nextStartText(res.next_start_at);
    if (res.started > 0) toast('success', `Fortgesetzt – ${adsCount(res.started)} gestartet`);
    else toast('info', next ? `Fortgesetzt – ${next}` : 'Fortgesetzt');
  });

  // The admin lifts their own pause-all: with several accounts for every account (the overview's „Alle fortsetzen“), else for their own.
  const adminResume = () => run('admin-resume', async () => {
    const all = (queue.accounts ?? 1) > 1;
    await api.post('/api/admin/publish-queues', all ? { action: 'resume-all' } : { action: 'resume', workspace: user?.id });
    toast('success', all ? 'Alle Warteschlangen fortgesetzt' : 'Warteschlange fortgesetzt');
  });

  const check = () => run('check', async () => {
    const res = await api.post<CheckAnswer>('/api/publish-queue/check');
    if (!res.quota_stop) toast('success', 'Kontingent geprüft – es geht weiter');
    else toast('info', res.used !== null && res.limit !== null ? `Kontingent geprüft – ${res.used} von ${res.limit} belegt` : 'Kontingent geprüft – noch keine Zahlen');
  });

  const clear = async () => {
    const confirmed = await showConfirm(
      'Warteschlange leeren?',
      `${adsCount(queue.waiting)} ${queue.waiting === 1 ? 'wird' : 'werden'} aus der Warteschlange genommen. ${queue.waiting === 1 ? 'Die Anzeige selbst bleibt' : 'Die Anzeigen selbst bleiben'} erhalten.`,
      'Leeren',
      'Abbrechen',
      undefined,
      'dangerSolid',
    );
    if (!confirmed) return;
    await run('clear', async () => {
      const res = await api.delete<{ removed: number }>('/api/publish-queue');
      toast('success', `Warteschlange geleert – ${adsCount(res.removed)} entfernt`);
    });
  };

  const ignoreLimit = async () => {
    const n = queue.waiting;
    const free = queue.quota?.free == null ? n : Math.min(n, queue.quota.free);
    const rest = n - free;
    const confirmed = await showConfirm(
      n === 1 ? 'Die Anzeige jetzt veröffentlichen?' : `Alle ${n} Anzeigen jetzt veröffentlichen?`,
      `${adsCount(n)} auf einmal – Captcha möglich. ${free} ${free === 1 ? 'ist' : 'sind'} im Kontingent frei, ${rest} ${rest === 1 ? 'wartet' : 'warten'} weiter.`,
      'Jetzt veröffentlichen',
      'Abbrechen',
    );
    if (!confirmed) return;
    await run('ignore', async () => {
      const res = await api.post<IgnoreAnswer>('/api/publish-queue/ignore-limit');
      if (res.started > 0) toast('success', `${adsCount(res.started)} gestartet${res.waiting > 0 ? `, ${waitingAds(res.waiting)} weiter` : ''}`);
      else toast('info', `Nichts gestartet – ${waitingAds(res.waiting)} weiter`);
    });
  };

  return { busy, resume, adminResume, check, clear, ignoreLimit };
}
