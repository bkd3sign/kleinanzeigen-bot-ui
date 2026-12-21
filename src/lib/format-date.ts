import { APP_TIMEZONE } from '@/lib/time-zone';

// Convert UTC ISO string to local-timezone ISO string
// e.g. "2026-04-14T16:00:00.120Z" → "2026-04-14T18:00:00+02:00" (MESZ)
export function toLocalISO(iso: string): string {
  const d = new Date(iso);
  const off = -d.getTimezoneOffset();
  const sign = off >= 0 ? '+' : '-';
  const pad = (n: number) => String(Math.abs(n)).padStart(2, '0');
  const tz = `${sign}${pad(Math.floor(Math.abs(off) / 60))}:${pad(Math.abs(off) % 60)}`;
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}${tz}`;
}

/** Local HH:MM (24 h, de-DE like the sentences it sits in) for an epoch-ms or ISO time, or null if missing/invalid. */
export function localClock(value: number | string | null | undefined): string | null {
  if (value === null || value === undefined || value === '') return null;
  const t = new Date(value);
  if (Number.isNaN(t.getTime())) return null;
  return formatTimeDe(t);
}

/** German (de-DE) date/time formats. Each name is one fixed format; output equals `toLocale*String('de-DE', opts)`. */
type DateInput = Date | string | number;

const INVALID_DATE = 'Invalid Date';

const makeDe = (opts: Intl.DateTimeFormatOptions) => {
  const fmt = new Intl.DateTimeFormat('de-DE', opts);
  // Intl throws on invalid dates where toLocale*String returns "Invalid Date".
  return (value: DateInput): string => {
    const d = value instanceof Date ? value : new Date(value);
    return Number.isNaN(d.getTime()) ? INVALID_DATE : fmt.format(d);
  };
};

/** 3.12.2026 */
export const formatDay = makeDe({});
/** 3.12.2026, 14:05:09 */
export const formatDateTime = makeDe({ year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' });
/** 03.12. */
export const formatDayMonth = makeDe({ day: '2-digit', month: '2-digit' });
/** 03.12.2026 */
export const formatDayMonthYear = makeDe({ day: '2-digit', month: '2-digit', year: 'numeric' });
/** Dez. */
export const formatMonthShort = makeDe({ month: 'short' });
/** 03.12., 14:05 */
export const formatDayMonthTime = makeDe({ day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
/** 3. Dezember um 14:05 */
export const formatDayMonthLongTime = makeDe({ day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });
/** Do., 03.12. */
export const formatWeekdayDayMonth = makeDe({ weekday: 'short', day: '2-digit', month: '2-digit' });
/** Donnerstag, 03.12. */
export const formatWeekdayLongDayMonth = makeDe({ weekday: 'long', day: '2-digit', month: '2-digit' });
/** Do., 03.12., 14:05 */
export const formatWeekdayDayMonthTime = makeDe({ weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
/** Do */
export const formatWeekdayShort = makeDe({ weekday: 'short' });
/** 14:05 */
export const formatTimeDe = makeDe({ hour: '2-digit', minute: '2-digit' });
/** 14:05 in Europe/Berlin, whatever the server's time zone is */
export const formatTimeBerlin = makeDe({ hour: '2-digit', minute: '2-digit', timeZone: APP_TIMEZONE });

const wallParts = new Intl.DateTimeFormat('en-CA', {
  timeZone: APP_TIMEZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

function partsOf(date: Date): Record<string, string> {
  return Object.fromEntries(wallParts.formatToParts(date).map(p => [p.type, p.value]));
}

/** `yyyy-mm-dd` of a moment in the app's time zone, whatever the server's or browser's own zone is. */
export function dayKey(date: Date): string {
  const p = partsOf(date);
  return `${p.year}-${p.month}-${p.day}`;
}

/** The day `n` days after (negative: before) a `yyyy-mm-dd` day; calendar arithmetic, no time zone involved. */
export function addDays(day: string, n: number): string {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

/** A `yyyy-mm-dd` day as a Date at local midnight (never parsed as UTC, which would shift the day west of Greenwich). */
export function localDate(day: string): Date {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(y, m - 1, d);
}

/** Weekday of a `yyyy-mm-dd` day, Monday = 0 … Sunday = 6; calendar arithmetic, no time zone involved. */
export function weekdayIndex(day: string): number {
  const [y, m, d] = day.split('-').map(Number);
  return (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7;
}

/** Whether `zone` is an IANA time zone name the runtime knows (`Europe/Berlin`). */
export function isValidTimeZone(zone: string): boolean {
  try {
    new Intl.DateTimeFormat('en-GB', { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

/** Minutes after local midnight (app time zone) of a moment. */
export function minutesIntoDay(date: Date): number {
  const p = partsOf(date);
  return Number(p.hour) * 60 + Number(p.minute);
}

/** The UTC moment of a wall-clock time in the app's time zone (`yyyy-mm-dd`, `hh:mm:ss`), as an ISO string. */
export function localToIso(day: string, time: string): string {
  const [y, mo, d] = day.split('-').map(Number);
  const [h, mi, s] = time.split(':').map(Number);
  const wall = Date.UTC(y, mo - 1, d, h, mi, s || 0);
  // The zone's offset at that instant: wall time read back in the zone minus the instant itself.
  const offsetAt = (ms: number) => {
    const p = partsOf(new Date(ms));
    return Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour), Number(p.minute)) - Math.floor(ms / 60000) * 60000;
  };
  return new Date(wall - offsetAt(wall - offsetAt(wall))).toISOString();
}
