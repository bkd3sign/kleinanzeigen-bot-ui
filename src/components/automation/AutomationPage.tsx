'use client';

import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { api } from '@/lib/api/client';
import { useAuth } from '@/hooks/useAuth';
import { Input, Button, Toggle, showConfirm, PageAction, PageContainer, PageHeader, PageLoader, PageSections, MetricGrid, MetricTile, IconTile, Notice, ShowMoreList, SHOW_MORE_INITIAL, UiIcon, useToast } from '@/components/ui';
import type { Schedule, JobStatus } from '@/types/bot';
import { lastRunTitle } from '@/lib/bot/job-status';
import { formatCron } from '@/lib/bot/cron-label';
import { formatDayMonth, formatTimeDe } from '@/lib/format-date';
import { queueLineOf } from '@/lib/bot/queue-label';
import { isPublishCommand, maxAdsText, maxAdsPayload, readMaxAdsText } from '@/lib/bot/schedule-max-ads';
import { usePublishQueue } from '@/hooks/usePublishQueue';
import { ScheduleFields, ALL_COMMAND_OPTIONS } from './ScheduleFields';
import { useBotSupport, DRAFTS_DOWNLOAD_FEATURE } from '@/components/bot/BotSupportWarning/BotSupportWarning';
import styles from './AutomationPage.module.scss';

// New schedules start as "Täglich 06:00".
const NEW_SCHEDULE_CRON = '0 6 * * *';

function formatDate(iso: string | undefined): string {
  if (!iso) return '–';
  const d = new Date(iso);
  const now = new Date();
  const isToday = d.toDateString() === now.toDateString();
  const time = formatTimeDe(d);
  if (isToday) return `Heute ${time}`;
  return `${formatDayMonth(d)} ${time}`;
}

/** Colour suffix of the last-run time text; mirrors the card icon tile tone. */
function statusDetailTone(status: JobStatus | undefined): '' | 'Success' | 'Danger' | 'Warning' | 'Muted' {
  if (status === 'completed') return 'Success';
  if (status === 'failed') return 'Danger';
  if (status === 'completed_with_errors') return 'Warning';
  if (status === 'skipped') return 'Muted';
  return '';
}

function commandIcon(command: string): ReactNode {
  const verb = command.split(' ')[0];
  if (verb === 'publish') return <UiIcon name="sendPlane" size="lg" strokeWidth={1.75} />;
  if (verb === 'download') return <UiIcon name="downloadTray" size="lg" strokeWidth={1.75} />;
  if (verb === 'verify') return <UiIcon name="shieldCheck" size="lg" strokeWidth={1.75} />;
  if (verb === 'update' || verb === 'extend') return <UiIcon name="refreshHero" size="lg" strokeWidth={1.75} />;
  return <UiIcon name="gearHero" size="lg" strokeWidth={1.75} />;
}

/** Detail row (rhythm / next / last run). Rendered twice per card — inside the info
 *  column for mobile, under the header for desktop; CSS picks the visible one. */
function renderScheduleDetails(schedule: Schedule, queueLine: string | null) {
  return (
    <div className={styles.scheduleDetails}>
      <div className={styles.detailItem} title="Zeitplan">
        <UiIcon name="calendarDots" size="sm" strokeWidth={1.75} />
        <span className={styles.detailValueMono}>{formatCron(schedule.cron)}</span>
      </div>
      {schedule.enabled && schedule.next_run && (
        <div className={styles.detailItem} title="Nächste Ausführung">
          <UiIcon name="clockHand" size="sm" strokeWidth={1.75} />
          <span className={styles.detailValueMono}>Plan: {formatDate(schedule.next_run)}</span>
        </div>
      )}
      {schedule.enabled && queueLine && (
        <div className={styles.detailItem} title="Warteschlange">
          <UiIcon name="clockHand" size="sm" strokeWidth={1.75} />
          <span className={styles.detailValueMono}>{queueLine}</span>
        </div>
      )}
      {schedule.last_run && (
        <div className={styles.detailItem} title={lastRunTitle(schedule.last_status)}>
          <UiIcon name="rotateCcw" size="sm" strokeWidth={1.75} />
          <span className={`${styles.detailValueMono} ${styles['detailValue' + statusDetailTone(schedule.last_status)]}`}>
            {formatDate(schedule.last_run)}
          </span>
        </div>
      )}
    </div>
  );
}

export function AutomationPage() {
  const { user } = useAuth();
  const { toast } = useToast();
  const queueLabel = queueLineOf(usePublishQueue().data);
  const [schedules, setSchedules] = useState<Schedule[]>([]);
  const [loading, setLoading] = useState(true);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editCron, setEditCron] = useState<string | null>('');
  const [editCommand, setEditCommand] = useState('');
  const [editName, setEditName] = useState('');
  const [editMaxAds, setEditMaxAds] = useState('');
  const [triggering, setTriggering] = useState<string | null>(null);
  const [duplicating, setDuplicating] = useState<string | null>(null);
  const [saving, setSaving] = useState<string | null>(null);

  // New schedule form
  const [showNew, setShowNew] = useState(false);
  const isAdmin = user?.role === 'admin';
  const commandOptions = ALL_COMMAND_OPTIONS.filter((o) => isAdmin || !o.adminOnly);
  const [newCommand, setNewCommand] = useState(commandOptions[0]?.value ?? '');
  const [newName, setNewName] = useState(commandOptions[0]?.label ?? '');
  // Prefill the name with the chosen command's label (editable; empty = the API rejects).
  // The name follows the chosen command's label until the user edits it.
  const newCommandLabel = commandOptions.find((o) => o.value === newCommand)?.label ?? newCommand;
  const [newCron, setNewCron] = useState<string | null>(NEW_SCHEDULE_CRON);
  const [newMaxAds, setNewMaxAds] = useState('');
  const [creatingNew, setCreatingNew] = useState(false);
  // The installed binary must know the chosen command — otherwise the schedule would fail on every run.
  const newCommandSupported = useBotSupport(newCommand, DRAFTS_DOWNLOAD_FEATURE);
  const editCommandSupported = useBotSupport(editCommand, DRAFTS_DOWNLOAD_FEATURE);

  const fetchSchedules = useCallback(async () => {
    try {
      const data = await api.get<{ schedules: Schedule[] }>('/api/schedules');
      setSchedules(data.schedules);
    } catch {
      toast('error', 'Zeitpläne konnten nicht geladen werden');
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    fetchSchedules();
  }, [fetchSchedules]);

  // Refresh every 30s to update next_run / last_status
  useEffect(() => {
    const interval = setInterval(fetchSchedules, 30000);
    return () => clearInterval(interval);
  }, [fetchSchedules]);

  const handleToggle = useCallback(async (id: string, enabled: boolean) => {
    setSaving(id);
    try {
      await api.put('/api/schedules', { id, enabled });
      await fetchSchedules();
      toast('success', enabled ? 'Zeitplan aktiviert' : 'Zeitplan deaktiviert');
    } catch {
      toast('error', 'Fehler beim Speichern');
    } finally {
      setSaving(null);
    }
  }, [fetchSchedules, toast]);

  const handleSaveEdit = useCallback(async (id: string) => {
    if (!editCron) return;
    setSaving(id);
    try {
      await api.put('/api/schedules', { id, name: editName, cron: editCron, command: editCommand, max_ads: maxAdsPayload(editCommand, editMaxAds) });
      setEditingId(null);
      await fetchSchedules();
      toast('success', 'Zeitplan gespeichert');
    } catch (err) {
      toast('error', (err as Error).message || 'Fehler beim Speichern');
    } finally {
      setSaving(null);
    }
  }, [editName, editCron, editCommand, editMaxAds, fetchSchedules, toast]);

  const openEdit = useCallback((schedule: Schedule) => {
    setEditingId(schedule.id);
    setEditCron(schedule.cron);
    setEditCommand(schedule.command);
    setEditName(schedule.name);
    setEditMaxAds(maxAdsText(schedule.max_ads));
  }, []);

  // The copy is always the caller's own schedule (also of a system one) and starts disabled, so it never fires before it is edited.
  const handleDuplicate = useCallback(async (schedule: Schedule) => {
    setDuplicating(schedule.id);
    try {
      const copy = await api.post<Schedule>('/api/schedules', {
        name: `${schedule.name} (Kopie)`,
        command: schedule.command,
        cron: schedule.cron,
        enabled: false,
        ...(schedule.max_ads ? { max_ads: schedule.max_ads } : {}),
      });
      await fetchSchedules();
      openEdit(copy);
      toast('success', 'Zeitplan dupliziert');
    } catch (err) {
      toast('error', (err as Error).message || 'Fehler beim Duplizieren');
    } finally {
      setDuplicating(null);
    }
  }, [fetchSchedules, openEdit, toast]);

  const handleTrigger = useCallback(async (id: string) => {
    setTriggering(id);
    try {
      await api.post('/api/schedules', { action: 'trigger', id });
      toast('success', 'Job gestartet');
      await fetchSchedules();
    } catch {
      toast('error', 'Fehler beim Starten');
    } finally {
      setTriggering(null);
    }
  }, [fetchSchedules, toast]);

  const handleCreateNew = useCallback(async () => {
    if (!newName.trim() || !newCron) {
      toast('error', 'Name ist erforderlich');
      return;
    }
    if (!readMaxAdsText(newMaxAds).valid) {
      toast('error', 'Max. Anzeigen pro Lauf: bitte eine ganze Zahl von 1 bis 500 eingeben oder leer lassen');
      return;
    }
    setCreatingNew(true);
    try {
      await api.post('/api/schedules', {
        name: newName,
        command: newCommand,
        cron: newCron,
        enabled: false,
        max_ads: maxAdsPayload(newCommand, newMaxAds),
      });
      setShowNew(false);
      setNewName('');
      setNewMaxAds('');
      setNewCron(NEW_SCHEDULE_CRON);
      await fetchSchedules();
      toast('success', 'Zeitplan erstellt');
    } catch (err) {
      toast('error', (err as Error).message || 'Fehler beim Erstellen');
    } finally {
      setCreatingNew(false);
    }
  }, [newName, newCommand, newCron, newMaxAds, fetchSchedules, toast]);

  const handleDelete = useCallback(async (schedule: Schedule) => {
    const message = `Zeitplan „${schedule.name}“ löschen?${schedule.forked_from ? ' Der Standard-Zeitplan erscheint danach wieder.' : ''}`;
    if (!(await showConfirm('Zeitplan löschen?', message, 'Löschen', 'Abbrechen', undefined, 'dangerSolid'))) return;
    try {
      await api.delete('/api/schedules', { id: schedule.id });
      await fetchSchedules();
      toast('success', 'Zeitplan gelöscht');
    } catch (err) {
      toast('error', (err as Error).message || 'Fehler beim Löschen');
    }
  }, [fetchSchedules, toast]);


  const activeCount = schedules.filter((s) => s.enabled).length;
  const failedCount = schedules.filter((s) => s.last_status === 'failed').length;
  const nextRun = schedules
    .filter((s) => s.enabled && s.next_run)
    .map((s) => s.next_run as string)
    .sort()[0];
  const lastRun = schedules
    .filter((s) => s.last_run)
    .map((s) => s.last_run as string)
    .sort()
    .reverse()[0];

  if (loading) return <PageLoader />;

  return (
    <PageContainer width="subpage">
      <PageHeader
        eyebrow="Zeitpläne"
        title="Automatisierung"
        subtitle="Zeitgesteuerte Bot-Befehle konfigurieren, automatisierte Jobs planen und Ausführungsintervalle unkompliziert steuern."
        actions={
          <PageAction onClick={() => { setShowNew(!showNew); setNewCron(NEW_SCHEDULE_CRON); }}>
            <UiIcon name={showNew ? 'closeLines' : 'calendarPlus'} />
            {showNew ? 'Abbrechen' : 'Neuer Zeitplan'}
          </PageAction>
        }
      />
      <PageSections>

      {/* Pipeline overview */}
      {schedules.length > 0 && (
        <MetricGrid label="Übersicht">
          <MetricTile label="Aktive Zeitpläne" value={activeCount} hint={`/ ${schedules.length} konfiguriert`} />
          <MetricTile label="Nächster Lauf" value={formatDate(nextRun)} small />
          <MetricTile label="Letzter Lauf" value={formatDate(lastRun)} small />
          <MetricTile label="Fehlgeschlagen" value={failedCount} tone={failedCount > 0 ? 'danger' : undefined} hint={failedCount > 0 ? 'prüfen' : 'alles ok'} />
        </MetricGrid>
      )}

      {/* New schedule form */}
      {showNew && (
        <div className={`${styles.scheduleCard} ${styles.scheduleCardActive}`}>
          <div className={styles.newScheduleForm}>
            <Input
              label="Name"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              required
            />
            <ScheduleFields
              commandOptions={commandOptions}
              command={newCommand}
              onCommandChange={(cmd) => {
                setNewCommand(cmd);
                const label = commandOptions.find((o) => o.value === cmd)?.label ?? cmd;
                setNewName((prev) => (prev === newCommandLabel || prev === '' ? label : prev));
              }}
              initialCron={NEW_SCHEDULE_CRON}
              onCronChange={setNewCron}
              maxAds={newMaxAds}
              onMaxAdsChange={setNewMaxAds}
            />
            <div className={styles.formActions}>
              <Button
                variant="primary"
                onClick={handleCreateNew}
                loading={creatingNew}
                disabled={creatingNew || !newName.trim() || !newCron || !newCommandSupported || !readMaxAdsText(newMaxAds).valid}
              >
                Zeitplan erstellen
              </Button>
            </div>
          </div>
        </div>
      )}

{/* The schedule list and its note belong together: closer than two page sections */}
      <div className={styles.listBlock}>
      {schedules.length === 0 ? (
        <div className={styles.emptyHint}>
          Keine Zeitpläne konfiguriert. Erstelle einen neuen Zeitplan.
        </div>
      ) : (
        <ShowMoreList items={schedules} initial={Math.max(SHOW_MORE_INITIAL, schedules.findIndex((s) => s.id === editingId) + 1)}>
        {(shown, listId) => (
        <div id={listId} className={styles.cardStack}>
        {shown.map((schedule) => {
            const isSystem = schedule.system === true;
            // Admins can edit everything; users can edit system schedules (saved as a personal copy) and their own
            const canEdit = isAdmin || isSystem || schedule.created_by === user?.id;
            const queueLine = isPublishCommand(schedule.command) ? queueLabel : null;
            const tone = schedule.last_status === 'failed' ? 'danger'
              : schedule.last_status === 'completed' ? 'success'
              : schedule.last_status === 'completed_with_errors' ? 'warning'
              : schedule.last_status === 'skipped' ? 'muted'
              : schedule.enabled ? 'accent' : 'muted';
            return (<div
            key={schedule.id}
            className={`${styles.scheduleCard} ${!schedule.enabled ? styles.scheduleCardDisabled : ''} ${editingId === schedule.id ? styles.scheduleCardActive : ''}`}
          >
            <div className={styles.scheduleHeader}>
              <IconTile tone={tone}>{commandIcon(schedule.command)}</IconTile>
              <div className={styles.scheduleInfo}>
                <div className={styles.titleRow}>
                  <span className={styles.scheduleName}>{schedule.name}</span>
                </div>
                <div className={styles.chipRow}>
                  <span className={styles.scheduleCommand}>{schedule.command}</span>
                  {schedule.max_ads ? <span className={styles.scheduleCommand} title={`Höchstens ${schedule.max_ads} Anzeigen je Lauf`}>max. {schedule.max_ads} je Lauf</span> : null}
                </div>
                {renderScheduleDetails(schedule, queueLine)}
              </div>

              <div className={styles.scheduleActions}>
                {canEdit && <Button
                  variant="ghost"
                  size="iconSm"
                  disabled={triggering === schedule.id}
                  onClick={() => handleTrigger(schedule.id)}
                  title="Jetzt ausführen"
                  aria-label="Jetzt ausführen"
                >
                  <UiIcon name="play" size="lg" strokeWidth={1.75} />
                </Button>}
                {canEdit && <Button
                  variant="ghost"
                  size="iconSm"
                  aria-pressed={editingId === schedule.id}
                  onClick={() => {
                    if (editingId === schedule.id) {
                      setEditingId(null);
                    } else {
                      openEdit(schedule);
                    }
                  }}
                  title="Bearbeiten"
                  aria-label="Bearbeiten"
                >
                  <UiIcon name="pencilSquare" size="lg" strokeWidth={1.75} />
                </Button>}
                <Button
                  variant="ghost"
                  size="iconSm"
                  loading={duplicating === schedule.id}
                  disabled={duplicating !== null}
                  onClick={() => handleDuplicate(schedule)}
                  title="Duplizieren"
                  aria-label="Duplizieren"
                >
                  {duplicating !== schedule.id && <UiIcon name="copy" size="lg" strokeWidth={1.75} />}
                </Button>
                {canEdit && <span className={styles.toggleWrap}>
                  <Toggle
                    checked={schedule.enabled}
                    onChange={(checked) => handleToggle(schedule.id, checked)}
                    disabled={saving === schedule.id}
                  />
                </span>}
              </div>
            </div>
            {renderScheduleDetails(schedule, queueLine)}
            {/* Edit panel */}
            {editingId === schedule.id && (
              <div className={styles.scheduleEdit}>
                <Input
                  label="Name"
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  required
                />
                <ScheduleFields
                  key={schedule.id}
                  commandOptions={commandOptions}
                  command={editCommand}
                  onCommandChange={setEditCommand}
                  initialCron={schedule.cron}
                  onCronChange={setEditCron}
                  maxAds={editMaxAds}
                  onMaxAdsChange={setEditMaxAds}
                />
                <div className={styles.formActions}>
                  <Button
                    variant="primary"
                    onClick={() => handleSaveEdit(schedule.id)}
                    loading={saving === schedule.id}
                    disabled={!editName.trim() || !editCron || !editCommandSupported || !readMaxAdsText(editMaxAds).valid}
                  >
                    Speichern
                  </Button>
                  <Button
                    variant="secondary"
                    onClick={() => setEditingId(null)}
                  >
                    Abbrechen
                  </Button>
                  {!schedule.system && (
                    <Button
                      variant="danger"
                      onClick={() => handleDelete(schedule)}
                    >
                      Löschen
                    </Button>
                  )}
                </div>
              </div>
            )}
          </div>);
        })}
        </div>
        )}
        </ShowMoreList>
      )}

      {/* Guidance callout: info tile left, main line and a smaller second line */}
      <Notice
        silent
        bordered
        tone="info"
        icon={(
          <IconTile size="sm" tone="neutral">
            <UiIcon name="info" size="md" />
          </IconTile>
        )}
        note="Zeitpläne verwenden die Zeitzone des Servers."
      >
        Bot-Befehle werden nacheinander ausgeführt (max. 1 gleichzeitig). Neue Jobs werden in die Warteschlange eingereiht.
      </Notice>
      </div>
      </PageSections>
    </PageContainer>
  );
}
