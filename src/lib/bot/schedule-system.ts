import type { Schedule } from '@/types/bot';

/**
 * Default schedules, created on first load if the file doesn't exist.
 * New entries here are backfilled into existing installations by the scheduler.
 */
export const DEFAULT_SCHEDULES: Schedule[] = [
  {
    id: 'publish-new',
    name: 'Neue Anzeigen veröffentlichen',
    command: 'publish --ads=new',
    cron: '0 6 * * *',
    enabled: false,
    created_by: 'system',
  },
  {
    id: 'publish-due',
    name: 'Fällige Anzeigen veröffentlichen',
    command: 'publish --ads=due',
    cron: '0 6 * * *',
    enabled: false,
    created_by: 'system',
  },
  {
    id: 'update-all',
    name: 'Alle Anzeigen aktualisieren',
    command: 'update --ads=all',
    cron: '0 8 * * 1',
    enabled: false,
    created_by: 'system',
  },
  {
    id: 'download-new',
    name: 'Neue Anzeigen herunterladen',
    command: 'download --ads=new',
    cron: '0 6 * * *',
    enabled: false,
    created_by: 'system',
  },
  {
    id: 'verify',
    name: 'Anzeigen prüfen',
    command: 'verify --verbose',
    cron: '0 8 * * 6',
    enabled: false,
    created_by: 'system',
  },
];

/** Ids of the schedules every installation starts with. */
export const DEFAULT_SCHEDULE_IDS: readonly string[] = DEFAULT_SCHEDULES.map((d) => d.id);

/** True when a schedule has no user owner (no creator, or the `system` sentinel); it runs in the server workspace unless a user starts it. */
export const hasNoOwner = (schedule: Pick<Schedule, 'created_by'>): boolean => !schedule.created_by || schedule.created_by === 'system';

/**
 * A system (standard) schedule belongs to nobody: one of the defaults, or an entry the app itself owns (`created_by: 'system'`).
 * Editing one forks it into the editing user's own schedule, and it can never be deleted. Every other schedule belongs to
 * its creator, whatever its id looks like: it is edited in place and can be deleted by its owner or an admin.
 */
export const isSystemSchedule = (schedule: Pick<Schedule, 'id' | 'created_by'>): boolean =>
  DEFAULT_SCHEDULE_IDS.includes(schedule.id) || schedule.created_by === 'system';
