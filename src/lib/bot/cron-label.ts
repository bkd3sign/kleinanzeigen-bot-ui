/**
 * Schedule rhythms the automation form offers as fields. Each maps 1:1 to a cron shape, so an
 * existing expression can be read back into its fields; anything else stays a custom expression.
 */
export type ScheduleSpec =
  | { kind: 'hours'; hours: number }
  | { kind: 'daily'; time: string }
  | { kind: 'weekly'; weekday: number; time: string }
  | { kind: 'days'; days: number; time: string }
  | { kind: 'monthly'; monthDays: number[]; time: string }
  | { kind: 'custom'; cron: string };

export type ScheduleKind = ScheduleSpec['kind'];

export const SCHEDULE_KINDS: { kind: ScheduleKind; label: string }[] = [
  { kind: 'hours', label: 'Alle X Stunden' },
  { kind: 'daily', label: 'Täglich' },
  { kind: 'weekly', label: 'Wöchentlich' },
  { kind: 'days', label: 'Alle X Tage' },
  { kind: 'monthly', label: 'Monatlich' },
  { kind: 'custom', label: 'Benutzerdefiniert' },
];

export const WEEKDAY_NAMES = ['Sonntag', 'Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag'];

/** Minute options for the time picker: 5-minute steps plus an existing off-step minute. */
export function minuteChoices(current: number): number[] {
  const steps = Array.from({ length: 12 }, (_, i) => i * 5);
  return steps.includes(current) ? steps : [...steps, current].sort((a, b) => a - b);
}

const NUMBER = /^\d+$/;
const NUMBER_LIST = /^\d+(,\d+)+$/;
const STEP = /^\*\/(\d+)$/;
const TIME = /^([01]\d|2[0-3]):([0-5]\d)$/;

const inRange = (n: number, min: number, max: number): boolean => Number.isInteger(n) && n >= min && n <= max;

/** "HH:MM" → "M H" cron fields, or null when malformed. */
function timeFields(time: string): string | null {
  const match = TIME.exec(time);
  return match ? `${Number(match[2])} ${Number(match[1])}` : null;
}

/** Cron expression for a form spec; null when a field is out of range (the form keeps Save disabled). */
export function buildCron(spec: ScheduleSpec): string | null {
  if (spec.kind === 'custom') return spec.cron.trim() || null;
  if (spec.kind === 'hours') return inRange(spec.hours, 1, 23) ? `0 */${spec.hours} * * *` : null;
  const at = timeFields(spec.time);
  if (!at) return null;
  switch (spec.kind) {
    case 'daily':
      return `${at} * * *`;
    case 'weekly':
      return inRange(spec.weekday, 0, 6) ? `${at} * * ${spec.weekday}` : null;
    case 'days':
      return inRange(spec.days, 2, 31) ? `${at} */${spec.days} * *` : null;
    case 'monthly': {
      const days = [...new Set(spec.monthDays)].sort((a, b) => a - b);
      return days.length > 0 && days.every((d) => inRange(d, 1, 31)) ? `${at} ${days.join(',')} * *` : null;
    }
  }
}

/** Read an expression back into form fields; shapes the form cannot express stay custom. */
export function parseCron(cron: string): ScheduleSpec {
  const custom: ScheduleSpec = { kind: 'custom', cron };
  const fields = cron.trim().split(/\s+/);
  if (fields.length !== 5) return custom;
  const [minute, hour, dayOfMonth, month, dayOfWeek] = fields;
  if (month !== '*' || !NUMBER.test(minute)) return custom;

  const hourStep = STEP.exec(hour);
  const candidate: ScheduleSpec | null = (() => {
    if (hourStep) return minute === '0' && dayOfMonth === '*' && dayOfWeek === '*' ? { kind: 'hours', hours: Number(hourStep[1]) } : null;
    if (!NUMBER.test(hour)) return null;
    const time = `${hour.padStart(2, '0')}:${minute.padStart(2, '0')}`;
    if (dayOfMonth === '*' && dayOfWeek === '*') return { kind: 'daily', time };
    if (dayOfMonth === '*' && NUMBER.test(dayOfWeek)) return { kind: 'weekly', weekday: Number(dayOfWeek) % 7, time };
    if (dayOfWeek !== '*') return null;
    const dayStep = STEP.exec(dayOfMonth);
    if (dayStep) return { kind: 'days', days: Number(dayStep[1]), time };
    if (NUMBER.test(dayOfMonth) || NUMBER_LIST.test(dayOfMonth)) return { kind: 'monthly', monthDays: dayOfMonth.split(',').map(Number), time };
    return null;
  })();
  // Only accept a spec that rebuilds to the same expression (rejects e.g. "*/0" or hour 25).
  return candidate && buildCron(candidate) === cron.trim() ? candidate : custom;
}

const clock = (hour: string, minute: string): string => `${Number(hour)}:${minute.padStart(2, '0')}`;

/** "1. und 4." / "1., 10. und 20." */
function joinDays(days: string[]): string {
  const labels = days.map((d) => `${Number(d)}.`);
  return labels.length === 1 ? labels[0] : `${labels.slice(0, -1).join(', ')} und ${labels[labels.length - 1]}`;
}

/** Human-readable German label for a 5-field cron expression; the raw expression when no rule fits. */
export function formatCron(expr: string): string {
  const fields = expr.trim().split(/\s+/);
  if (fields.length !== 5) return expr;
  const [minute, hour, dayOfMonth, month, dayOfWeek] = fields;
  if (month !== '*' || !NUMBER.test(minute)) return expr;

  const hourStep = STEP.exec(hour);
  if (hourStep && dayOfMonth === '*' && dayOfWeek === '*') {
    return minute === '0' ? `Alle ${hourStep[1]} Stunden` : `Alle ${hourStep[1]} Stunden (Minute ${minute})`;
  }
  if (!NUMBER.test(hour)) {
    if (NUMBER_LIST.test(hour) && dayOfMonth === '*' && dayOfWeek === '*') {
      return `Täglich ${hour.split(',').map((h) => clock(h, minute)).join(', ')}`;
    }
    return expr;
  }

  const time = clock(hour, minute);
  if (dayOfMonth === '*' && NUMBER.test(dayOfWeek) && Number(dayOfWeek) <= 7) {
    return `${WEEKDAY_NAMES[Number(dayOfWeek) % 7]}s ${time}`;
  }
  if (dayOfWeek !== '*') return expr;

  const dayStep = STEP.exec(dayOfMonth);
  if (dayStep) return `Alle ${dayStep[1]} Tage ${time}`;
  if (NUMBER.test(dayOfMonth) || NUMBER_LIST.test(dayOfMonth)) return `Am ${joinDays(dayOfMonth.split(','))} ${time}`;
  if (dayOfMonth === '*') return `Täglich ${time}`;
  return expr;
}
