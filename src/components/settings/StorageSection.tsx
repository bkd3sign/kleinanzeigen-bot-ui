'use client';

import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  Button, FieldHint, Notice, RowMenu, Section, Select, Table, TableCard, TableEmpty, Td, Th, Tr, UiIcon, showConfirm, showTypedConfirm, useToast,
} from '@/components/ui';
import { InfoTip } from '@/components/ads/AdForm/InfoTip';
import { invalidateStorage, useAdminStorage, useOwnStorage } from '@/hooks/useStorage';
import { api } from '@/lib/api/client';
import { formatDay } from '@/lib/format-date';
import { formatInt } from '@/lib/format-number';
import { formatBytes } from '@/lib/pwa/storage';
import {
  ACCOUNT_RETENTION_OPTIONS, ADS_RETENTION_OPTIONS, isShorter, periodLabel,
} from '@/lib/store/retention-periods';
import { CLEAR_HISTORY_PHRASE } from '@/validation/schemas';
import { CLEAR_HISTORY_BULLETS, DELETE_USER_NOTE } from '@/lib/store/storage-labels';
import type { RetentionTotals } from '@/types/storage';
import formStyles from '@/styles/settingsForm.module.scss';
import { StorageOverviewModal } from './StorageOverviewModal';
import styles from './StorageSection.module.scss';

type RetentionKey = 'ads' | 'account';

const KEY_LABEL: Record<RetentionKey, string> = { ads: 'Anzeigen', account: 'Konto und System' };

const entries = (n: number) => `${formatInt(n)} ${n === 1 ? 'Eintrag' : 'Einträge'}`;
const files = (n: number) => `${formatInt(n)} ${n === 1 ? 'Datei' : 'Dateien'}`;

/** What a retention pass removes, in one sentence for a confirmation. */
function removalText(totals: RetentionTotals): string {
  return totals.entriesRemoved === 0
    ? 'Dabei wird nichts entfernt.'
    : `Dabei werden ${entries(totals.entriesRemoved)} aus ${files(totals.filesRemoved)} endgültig entfernt.`;
}

/** Message of the typed „Verlauf löschen“ confirmation; the lists of what goes and stays come as bullets. */
const historyMessage = (subject: string) =>
  `${subject} wird gelöscht. Tippe „${CLEAR_HISTORY_PHRASE}“ zur Bestätigung.`;

interface Props {
  /** Admin view: retention periods and every user's size. Otherwise the caller's own workspace only. */
  admin?: boolean;
  open: boolean;
  onToggle: () => void;
}

/** Storage settings: how long history is kept, what each workspace occupies, and deleting history. */
export function StorageSection({ admin = false, open, onToggle }: Props) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const own = useOwnStorage(!admin && open);
  const all = useAdminStorage(admin && open);
  const [busy, setBusy] = useState<string | null>(null);
  const [overview, setOverview] = useState<string | null>(null);

  const adminData = all.data;
  const ownData = own.data;

  const act = async (key: string, work: () => Promise<void>) => {
    setBusy(key);
    try {
      await work();
    } catch (err) {
      toast('error', (err as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const refreshed = () => {
    invalidateStorage(queryClient);
    // Dashboards and lists read the same history.
    queryClient.invalidateQueries({ queryKey: ['data'] });
  };

  const refresh = () => act('refresh', async () => {
    await api.post(admin ? '/api/admin/storage' : '/api/data/history', { action: 'refresh' });
    invalidateStorage(queryClient);
  });

  const changePeriod = (key: RetentionKey, value: string) => act(`period-${key}`, async () => {
    if (!adminData || value === adminData.retention[key]) return;
    if (isShorter(adminData.retention[key], value)) {
      const { preview } = await api.post<{ preview: RetentionTotals }>('/api/admin/storage', { action: 'preview', [key]: value });
      const ok = await showConfirm(
        'Kürzere Aufbewahrung speichern?',
        `${KEY_LABEL[key]}: Der Verlauf bleibt künftig nur noch ${periodLabel(value)}. ${removalText(preview)} Das passiert beim täglichen Aufräumen um 03:30 oder bei „Jetzt aufräumen“.`,
        'Speichern',
        'Abbrechen',
        undefined,
        'dangerSolid',
      );
      if (!ok) return;
      await api.post('/api/admin/storage', { action: 'retention', [key]: value, confirmed: true });
    } else {
      await api.post('/api/admin/storage', { action: 'retention', [key]: value });
    }
    toast('success', `Aufbewahrung „${KEY_LABEL[key]}“: ${periodLabel(value)}`);
    refreshed();
  });

  const cleanNow = () => act('cleanup', async () => {
    const { preview } = await api.post<{ preview: RetentionTotals }>('/api/admin/storage', { action: 'preview' });
    if (preview.entriesRemoved === 0) {
      toast('success', 'Nichts aufzuräumen – alles liegt innerhalb der Aufbewahrung.');
      return;
    }
    const ok = await showConfirm('Jetzt aufräumen?', removalText(preview), 'Aufräumen', 'Abbrechen', undefined, 'dangerSolid');
    if (!ok) return;
    const { removed } = await api.post<{ removed: RetentionTotals }>('/api/admin/storage', { action: 'cleanup' });
    toast('success', `Aufgeräumt: ${entries(removed.entriesRemoved)} entfernt`);
    refreshed();
  });

  const clearHistory = (target: { id: string; name: string } | 'all' | 'own') => act(`clear-${target === 'all' || target === 'own' ? target : target.id}`, async () => {
    const subject = target === 'all' ? 'Der Verlauf aller Nutzer' : target === 'own' ? 'Dein Verlauf' : `Der Verlauf von ${target.name}`;
    const confirmed = await showTypedConfirm({
      title: target === 'own' ? 'Deinen Verlauf löschen?' : target === 'all' ? 'Den Verlauf aller Nutzer löschen?' : `Den Verlauf von ${target.name} löschen?`,
      message: historyMessage(subject),
      bullets: [...CLEAR_HISTORY_BULLETS],
      phrase: CLEAR_HISTORY_PHRASE,
      confirmText: 'Verlauf löschen',
    });
    if (!confirmed) return;
    if (target === 'own') await api.delete('/api/data/history', { confirm: CLEAR_HISTORY_PHRASE });
    else await api.post('/api/admin/storage', { action: 'clear-history', confirm: CLEAR_HISTORY_PHRASE, ...(target === 'all' ? { all: true } : { userId: target.id }) });
    toast('success', 'Verlauf gelöscht');
    refreshed();
  });

  const selected = admin
    ? adminData?.users.find((u) => u.id === overview)
    : overview === 'own' ? { id: 'own', name: 'Dein Speicher', size: ownData?.size ?? null, measuring: ownData?.measuring ?? false } : undefined;

  const total = admin
    ? (adminData && adminData.users.every((u) => u.size) ? adminData.users.reduce((sum, u) => sum + (u.size?.bytes ?? 0), 0) : null)
    : (ownData?.size?.bytes ?? null);

  const periodOptions = (key: RetentionKey) => (key === 'ads' ? ADS_RETENTION_OPTIONS : ACCOUNT_RETENTION_OPTIONS).map((value) => {
    const estimate = (key === 'ads' ? adminData?.estimates : adminData?.accountEstimates)?.[value];
    return { value, label: estimate != null ? `${periodLabel(value)} (ca. ${formatBytes(estimate)})` : periodLabel(value) };
  });

  return (
    <Section
      icon="database"
      title="Datenspeicher"
      desc={admin
        ? 'Wie lange der Verlauf bleibt und was die Arbeitsbereiche auf dem Server belegen.'
        : 'Was dein Konto auf dem Server belegt und wie du deinen Verlauf löschst.'}
      meta={total !== null ? formatBytes(total) : 'Wird gemessen …'}
      open={open}
      onToggle={onToggle}
    >
      {admin && adminData && (
        <>
          {adminData.lowDisk && (
            <Notice tone="warning" title="Wenig freier Speicherplatz">
              {adminData.shorter
                ? `Weniger als 500 MB frei. „Anzeigen“ auf ${periodLabel(adminData.shorter.option)} würde ${entries(adminData.shorter.entriesRemoved)} aus ${files(adminData.shorter.filesRemoved)} freigeben. Wenig Platz löst kein automatisches Löschen aus.`
                : 'Weniger als 500 MB frei. Wenig Platz löst kein automatisches Löschen aus.'}
            </Notice>
          )}
          <div className={formStyles.row}>
            {(['ads', 'account'] as const).map((key) => (
              <Select
                key={key}
                label={<>{KEY_LABEL[key]} {key === 'ads'
                  ? <InfoTip text={'Wie lange Tageswerte der Anzeigen und Preisvorschläge bleiben. Gilt für alle Nutzer; die Größe ist für deine eigene Anzeigenzahl geschätzt.\n\nGelöschte Anzeigen haben keine eigene Frist.'} />
                  : <InfoTip text={'Wie lange Bewertungsverlauf, Kontingent, Nachrichtenzähler und Job-Läufe bleiben. Gilt für alle Nutzer; die Größe ist aus deinem bisherigen Verlauf hochgerechnet.'} />}</>}
                options={periodOptions(key)}
                value={adminData.retention[key]}
                disabled={busy === `period-${key}`}
                onChange={(e) => { void changePeriod(key, e.target.value); }}
              />
            ))}
          </div>
          <FieldHint>Kürzere Zeiträume zeigen vorher, was entfernt wird, und brauchen eine Bestätigung. Aufgeräumt wird täglich um 03:30 oder per „Jetzt aufräumen“.</FieldHint>
          <div className={formStyles.buttonRow}>
            <Button variant="secondary" size="sm" loading={busy === 'cleanup'} onClick={() => { void cleanNow(); }}>Jetzt aufräumen</Button>
            <Button variant="danger" size="sm" loading={busy === 'clear-all'} onClick={() => { void clearHistory('all'); }}>Verlauf aller Nutzer löschen …</Button>
          </div>
          {adminData.users.length === 0 ? (
            <TableEmpty>Keine Nutzer</TableEmpty>
          ) : (
            <TableCard bare>
              <Table compact className={styles.table} aria-label="Speicher der Nutzer">
                <colgroup>
                  <col className={styles.colName} />
                  <col className={styles.colSize} />
                  <col className={styles.colSize} />
                  <col className={styles.colActions} />
                </colgroup>
                <thead>
                  <tr>
                    <Th>Nutzer</Th>
                    <Th className={styles.colSize}>Größe</Th>
                    <Th className={styles.colSize}>Ältester Eintrag</Th>
                    <Th actions>Aktion</Th>
                  </tr>
                </thead>
                <tbody>
                  {adminData.users.map((u, i) => (
                    <Tr key={u.id} animateDelay={i * 30}>
                      <Td strong truncate nowrap className={styles.name}>{u.name}</Td>
                      <Td nowrap>{u.size ? formatBytes(u.size.bytes) : 'Wird gemessen …'}</Td>
                      <Td nowrap>{u.size?.oldest ? formatDay(u.size.oldest) : '–'}</Td>
                      <Td actions>
                        <RowMenu
                          loading={busy === `clear-${u.id}`}
                          items={[
                            { label: 'Übersicht', icon: <UiIcon name="outlineDatabase" size="xs" />, onClick: () => setOverview(u.id) },
                            { label: 'Verlauf löschen', icon: <UiIcon name="trash" size="xs" />, danger: true, separator: true, onClick: () => { void clearHistory(u); } },
                          ]}
                        />
                      </Td>
                    </Tr>
                  ))}
                </tbody>
              </Table>
            </TableCard>
          )}
          {adminData.users.length > 0 && <FieldHint>{DELETE_USER_NOTE}</FieldHint>}
          {adminData.shared?.freeBytes != null && (
            <FieldHint>Freier Speicherplatz auf dem Server: {formatBytes(adminData.shared.freeBytes)}</FieldHint>
          )}
        </>
      )}

      {!admin && (
        <>
          <FieldHint>
            {ownData?.size
              ? `Dein Arbeitsbereich belegt ${formatBytes(ownData.size.bytes)}${ownData.size.oldest ? ` · ältester Verlaufseintrag ${formatDay(ownData.size.oldest)}` : ''}.`
              : 'Dein Arbeitsbereich wird gemessen …'}
            {ownData && ` Verlauf bleibt: Anzeigen ${periodLabel(ownData.retention.ads)}, Konto und System ${periodLabel(ownData.retention.account)} (stellt der Administrator ein).`}
          </FieldHint>
          <div className={formStyles.buttonRow}>
            <Button variant="secondary" size="sm" onClick={() => setOverview('own')}>Übersicht</Button>
            <Button variant="danger" size="sm" loading={busy === 'clear-own'} onClick={() => { void clearHistory('own'); }}>Verlauf löschen …</Button>
          </div>
        </>
      )}

      {selected && (
        <StorageOverviewModal
          open
          onClose={() => setOverview(null)}
          title={selected.id === 'own' ? 'Dein Speicher' : `Speicher von ${selected.name}`}
          size={selected.size}
          shared={admin ? adminData?.shared : null}
          measuring={selected.measuring || busy === 'refresh'}
          onRefresh={() => { void refresh(); }}
          lowDisk={admin ? adminData?.lowDisk : false}
          shorter={admin ? adminData?.shorter : null}
        />
      )}
    </Section>
  );
}
