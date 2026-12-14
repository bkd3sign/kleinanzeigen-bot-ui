'use client';

import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Badge, Button, FieldHint, Table, TableCard, TableEmpty, Td, Th, Tr, showConfirm, useToast } from '@/components/ui';
import type { PublishQueueAccount, PublishQueuesOverviewData } from '@/types/publish-queue';
import { invalidatePublishQueue, useAdminPublishQueues } from '@/hooks/usePublishQueue';
import { api } from '@/lib/api/client';
import { formatDayMonthTime, localClock } from '@/lib/format-date';
import { stopLabel } from '@/lib/publish-queue-text';
import styles from './PublishQueuesOverview.module.scss';
import formStyles from '@/styles/settingsForm.module.scss';

/** Status of an account: the admin pause and a stop first, then a running batch, then waiting ads. */
function statusBadge(account: PublishQueueAccount) {
  if (account.admin_paused) return <Badge variant="warning">Vom Admin angehalten</Badge>;
  if (account.stop) {
    const label = stopLabel(account.stop, account.stop_detail);
    const auto = account.stop === 'captcha' ? localClock(account.captcha_resume_at) : null;
    return <Badge variant="warning">{auto ? `${label} · auto ${auto}` : label}</Badge>;
  }
  const count = account.running_count ?? 0;
  if (account.run_state === 'mfa') return <Badge variant="warning">Wartet auf MFA-Code</Badge>;
  if (account.run_state === 'running') return <Badge variant="info">{`Läuft (${count})`}</Badge>;
  if (account.run_state === 'queued') return <Badge variant="muted">{`In Reihe (${count})`}</Badge>;
  if (account.waiting > 0) return <Badge variant="muted">Wartet</Badge>;
  return '–';
}

/** Slots the account holds in the window (published plus running): „12 / 20“ per account, the plain count in the shared scope; a dash without a limit. */
function windowCell(account: PublishQueueAccount, data: PublishQueuesOverviewData | undefined): string {
  if (!data || data.per_window === null) return '–';
  const used = account.window_used ?? 0;
  return data.scope === 'account' ? `${used} / ${data.per_window}` : String(used);
}

/** The line above the table: the shared budget with its free time, or the per-account rule; null without a limit. */
function windowSummary(data: PublishQueuesOverviewData): string | null {
  if (data.per_window === null) return null;
  if (data.scope === 'account') return `Jedes Konto: bis zu ${data.per_window} Anzeigen alle ${data.window_hours} h`;
  if (!data.window) return null;
  const freeAt = data.window.used >= data.window.limit ? localClock(data.window.free_at) : null;
  return `Zeitfenster: ${data.window.used} von ${data.window.limit} genutzt${freeAt ? ` · frei ab ${freeAt}` : ''}`;
}

/**
 * Admin overview under the publish limit: every account with waiting ads, a stop, a running batch or quota numbers, with resume per account
 * and pause-all. Counts and times only, never ad titles.
 */
export function PublishQueuesOverview({ enabled = true }: { enabled?: boolean }) {
  const { data, isLoading } = useAdminPublishQueues(enabled);
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [busy, setBusy] = useState<string | null>(null);

  const accounts = data?.accounts ?? [];
  const summary = data ? windowSummary(data) : null;

  const act = async (key: string, work: () => Promise<void>) => {
    setBusy(key);
    try {
      await work();
    } catch (err) {
      toast('error', err instanceof Error ? err.message : 'Aktion fehlgeschlagen');
    } finally {
      setBusy(null);
      invalidatePublishQueue(queryClient);
    }
  };

  const resume = (userId: string, name: string) => act(userId, async () => {
    await api.post('/api/admin/publish-queues', { action: 'resume', workspace: userId });
    toast('success', `Warteschlange von ${name} fortgesetzt`);
  });

  const pauseAll = async () => {
    const confirmed = await showConfirm(
      'Alle Warteschlangen anhalten?',
      'Wartende Anzeigen aller Konten starten erst wieder, wenn du die Konten fortsetzt.',
      'Alle anhalten',
      'Abbrechen',
      undefined,
      'dangerSolid',
    );
    if (!confirmed) return;
    await act('pause-all', async () => {
      const res = await api.post<{ paused: number }>('/api/admin/publish-queues', { action: 'pause-all' });
      toast('success', res.paused === 1 ? '1 Warteschlange angehalten' : `${res.paused} Warteschlangen angehalten`);
    });
  };

  const resumeAll = () => act('resume-all', async () => {
    await api.post('/api/admin/publish-queues', { action: 'resume-all' });
    toast('success', 'Alle Warteschlangen fortgesetzt');
  });

  return (
    <>
      <FieldHint>Wartende Anzeigen aller Konten. Angehaltene Konten starten erst nach „Fortsetzen“ – ein vom Admin angehaltenes Konto kann nur hier fortgesetzt werden.</FieldHint>
      {summary && <FieldHint>{summary}</FieldHint>}
      {!isLoading && accounts.length === 0 ? (
        <TableEmpty>Keine wartenden Anzeigen</TableEmpty>
      ) : (
        <TableCard bare>
          <Table compact aria-label="Warteschlangen der Konten">
            <thead>
              <tr>
                <Th>Konto</Th>
                <Th>Status</Th>
                <Th align="end">Wartend</Th>
                <Th align="end" hideNarrow>Zeitfenster</Th>
                <Th align="end" hideNarrow>Kontingent</Th>
                <Th hideNarrow hideMedium>Nächster Start</Th>
                <Th align="end" sticky="end" className={styles.actions}>Aktion</Th>
              </tr>
            </thead>
            <tbody>
              {accounts.map((account, i) => (
                <Tr key={account.user_id ?? account.user} animateDelay={i * 30}>
                  <Td strong truncate nowrap className={styles.name}>{account.user}</Td>
                  <Td nowrap>{statusBadge(account)}</Td>
                  <Td align="end" nowrap>{account.waiting}</Td>
                  <Td align="end" nowrap hideNarrow>{windowCell(account, data)}</Td>
                  <Td align="end" nowrap hideNarrow>{account.quota ? `${account.quota.used} / ${account.quota.limit}` : '–'}</Td>
                  <Td nowrap hideNarrow hideMedium>{account.next_start_at ? formatDayMonthTime(account.next_start_at) : '–'}</Td>
                  <Td align="end" nowrap sticky="end" className={styles.actions}>
                    {account.user_id && (account.admin_paused || (account.stop && account.stop !== 'quota')) && (
                      <Button variant="secondary" size="sm" loading={busy === account.user_id} onClick={() => resume(account.user_id!, account.user)}>Fortsetzen</Button>
                    )}
                  </Td>
                </Tr>
              ))}
            </tbody>
          </Table>
        </TableCard>
      )}
      <div className={formStyles.buttonRow}>
        <Button variant="danger" size="sm" loading={busy === 'pause-all'} onClick={pauseAll}>Alle anhalten</Button>
        {accounts.some((a) => a.admin_paused) && (
          <Button variant="secondary" size="sm" loading={busy === 'resume-all'} onClick={resumeAll}>Alle fortsetzen</Button>
        )}
      </div>
    </>
  );
}
