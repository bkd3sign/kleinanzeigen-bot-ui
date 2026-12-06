'use client';

import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { api } from '@/lib/api/client';
import { useAuth } from '@/hooks/useAuth';
import { Input, Button, Toggle, Badge, PageAction, PageContainer, PageHeader, PageLoader, PageSections, MetricGrid, MetricTile, IconTile, ShowMoreList, UiIcon, useToast } from '@/components/ui';
import type { Schedule, JobStatus } from '@/types/bot';
import { jobStatusShortLabel } from '@/lib/bot/job-status';
import { formatCron } from '@/lib/bot/cron-label';
import { formatDayMonth, formatTimeDe } from '@/lib/format-date';
import { ScheduleFields, ALL_COMMAND_OPTIONS } from './ScheduleFields';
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

function statusBadgeVariant(status: JobStatus | undefined): 'success' | 'danger' | 'warning' | 'muted' {
  if (status === 'completed') return 'success';
  if (status === 'completed_with_errors') return 'warning';
  if (status === 'failed') return 'danger';
  if (status === 'mfa_required') return 'warning';
  if (status === 'login_required') return 'warning';
  if (status === 'waiting_for_user') return 'warning';
  return 'muted';
}

// Heroicons outline per command family.
function commandIcon(command: string): ReactNode {
  const verb = command.split(' ')[0];
  if (verb === 'publish') return <UiIcon name="sendPlane" size={20} strokeWidth={1.75} />;
  if (verb === 'download') return <UiIcon name="downloadTray" size={20} strokeWidth={1.75} />;
  if (verb === 'verify') return <UiIcon name="shieldCheck" size={20} strokeWidth={1.75} />;
  if (verb === 'update' || verb === 'extend') return <UiIcon name="refreshHero" size={20} strokeWidth={1.75} />;
  return <UiIcon name="gearHero" size={20} strokeWidth={1.75} />;
}

export function AutomationPage() {
  const { user } = useAuth();
  const { toast } = useToast();
  const [schedules, setSchedules] = useState<Schedule[]>([]);
  const [loading, setLoading] = useState(true);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editCron, setEditCron] = useState<string | null>('');
  const [editCommand, setEditCommand] = useState('');
  const [triggering, setTriggering] = useState<string | null>(null);
  const [saving, setSaving] = useState<string | null>(null);

  // New schedule form
  const [showNew, setShowNew] = useState(false);
  const [newName, setNewName] = useState('');
  const isAdmin = user?.role === 'admin';
  const commandOptions = ALL_COMMAND_OPTIONS.filter((o) => isAdmin || !o.adminOnly);
  const [newCommand, setNewCommand] = useState(commandOptions[0]?.value ?? '');
  const [newCron, setNewCron] = useState<string | null>(NEW_SCHEDULE_CRON);
  const [creatingNew, setCreatingNew] = useState(false);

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
      await api.put('/api/schedules', { id, cron: editCron, command: editCommand });
      setEditingId(null);
      await fetchSchedules();
      toast('success', 'Zeitplan gespeichert');
    } catch (err) {
      toast('error', (err as Error).message || 'Fehler beim Speichern');
    } finally {
      setSaving(null);
    }
  }, [editCron, editCommand, fetchSchedules, toast]);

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
    setCreatingNew(true);
    try {
      await api.post('/api/schedules', {
        name: newName,
        command: newCommand,
        cron: newCron,
        enabled: false,
      });
      setShowNew(false);
      setNewName('');
      setNewCron(NEW_SCHEDULE_CRON);
      await fetchSchedules();
      toast('success', 'Zeitplan erstellt');
    } catch (err) {
      toast('error', (err as Error).message || 'Fehler beim Erstellen');
    } finally {
      setCreatingNew(false);
    }
  }, [newName, newCommand, newCron, fetchSchedules, toast]);

  const handleDelete = useCallback(async (id: string) => {
    try {
      await api.delete('/api/schedules', { id });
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
              onCommandChange={setNewCommand}
              initialCron={NEW_SCHEDULE_CRON}
              onCronChange={setNewCron}
            />
            <div className={styles.formActions}>
              <Button
                variant="primary"
                onClick={handleCreateNew}
                loading={creatingNew}
                disabled={creatingNew || !newName.trim() || !newCron}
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
        <ShowMoreList items={schedules}>
        {(shown, listId) => (
        <div id={listId} className={styles.cardStack}>
        {shown.map((schedule) => {
            const isSystem = !schedule.id.startsWith('custom-');
            // Admins can edit everything; users can edit system schedules (saved as a personal copy) and their own
            const canEdit = isAdmin || isSystem || schedule.created_by === user?.id;
            const tone = schedule.last_status === 'failed' ? 'danger' : schedule.enabled ? 'accent' : 'muted';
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
                <span className={styles.scheduleCommand}>{schedule.command}</span>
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
                  <UiIcon name="play" size={20} strokeWidth={1.75} />
                </Button>}
                {canEdit && <Button
                  variant="ghost"
                  size="iconSm"
                  aria-pressed={editingId === schedule.id}
                  onClick={() => {
                    if (editingId === schedule.id) {
                      setEditingId(null);
                    } else {
                      setEditingId(schedule.id);
                      setEditCron(schedule.cron);
                      setEditCommand(schedule.command);
                    }
                  }}
                  title="Bearbeiten"
                  aria-label="Bearbeiten"
                >
                  <UiIcon name="pencilSquare" size={20} strokeWidth={1.75} />
                </Button>}
                {canEdit && <span className={styles.toggleWrap}>
                  <Toggle
                    checked={schedule.enabled}
                    onChange={(checked) => handleToggle(schedule.id, checked)}
                    disabled={saving === schedule.id}
                  />
                </span>}
              </div>
            </div>

            {/* Status details */}
            <div className={styles.scheduleDetails}>
              <div className={styles.detailItem}>
                <span className={styles.detailLabel}>Zeitplan:</span>
                <span className={styles.detailValue}>{formatCron(schedule.cron)}</span>
              </div>
              {schedule.enabled && schedule.next_run && (
                <div className={styles.detailItem}>
                  <span className={styles.detailLabel}>Nächste Ausführung:</span>
                  <span className={styles.detailValueMono}>{formatDate(schedule.next_run)}</span>
                </div>
              )}
              {schedule.last_run && (
                <div className={styles.detailItem}>
                  <span className={styles.detailLabel}>Letzte Ausführung:</span>
                  <span className={styles.detailValueMono}>{formatDate(schedule.last_run)}</span>
                  {schedule.last_status && (
                    <Badge variant={statusBadgeVariant(schedule.last_status)}>
                      {jobStatusShortLabel(schedule.last_status)}
                    </Badge>
                  )}
                </div>
              )}
            </div>

            {/* Edit panel */}
            {editingId === schedule.id && (
              <div className={styles.scheduleEdit}>
                <ScheduleFields
                  key={schedule.id}
                  commandOptions={commandOptions}
                  command={editCommand}
                  onCommandChange={setEditCommand}
                  initialCron={schedule.cron}
                  onCronChange={setEditCron}
                />
                <div className={styles.formActions}>
                  <Button
                    variant="primary"
                    onClick={() => handleSaveEdit(schedule.id)}
                    loading={saving === schedule.id}
                    disabled={!editCron}
                  >
                    Speichern
                  </Button>
                  <Button
                    variant="secondary"
                    onClick={() => setEditingId(null)}
                  >
                    Abbrechen
                  </Button>
                  {schedule.id.startsWith('custom-') && (
                    <Button
                      variant="danger"
                      onClick={() => handleDelete(schedule.id)}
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
      <section className={styles.infoBox} aria-label="Hinweis">
        <IconTile size="sm" tone="neutral">
          <UiIcon name="info" size={18} />
        </IconTile>
        <div className={styles.infoText}>
          <p className={styles.infoMain}>Bot-Befehle werden nacheinander ausgeführt (max. 1 gleichzeitig). Neue Jobs werden in die Warteschlange eingereiht.</p>
          <p className={styles.infoSub}>Zeitpläne verwenden die Zeitzone des Servers.</p>
        </div>
      </section>
      </div>
      </PageSections>
    </PageContainer>
  );
}
