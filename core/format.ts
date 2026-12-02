import type { ItemKind } from './classify.ts';
import { DEFAULT_TZ, startOfLocalDay } from './ics.ts';

export const KIND_LABEL: Record<ItemKind, string> = {
  deadline: 'הגשה',
  exam: 'מבחן',
  class: 'שיעור',
  event: 'אירוע',
};

/** "בעוד 3 ימים", "בעוד שעתיים", "בעוד 20 דקות" */
export function formatLead(minutes: number): string {
  if (minutes >= 1440 && minutes % 1440 === 0) {
    const d = minutes / 1440;
    if (d === 7) return 'בעוד שבוע';
    if (d === 14) return 'בעוד שבועיים';
    if (d === 1) return 'בעוד יום';
    if (d === 2) return 'בעוד יומיים';
    return `בעוד ${d} ימים`;
  }
  if (minutes >= 60 && minutes % 60 === 0) {
    const h = minutes / 60;
    if (h === 1) return 'בעוד שעה';
    if (h === 2) return 'בעוד שעתיים';
    return `בעוד ${h} שעות`;
  }
  return `בעוד ${minutes} דקות`;
}

/** Short label for a lead time, used in settings: "3 ימים", "שעתיים". */
export function leadLabel(minutes: number): string {
  return formatLead(minutes).replace(/^בעוד /, '');
}

const timeFmt = new Map<string, Intl.DateTimeFormat>();
const dateFmt = new Map<string, Intl.DateTimeFormat>();
function fmt(cache: Map<string, Intl.DateTimeFormat>, tz: string, opts: Intl.DateTimeFormatOptions) {
  let f = cache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('he-IL', { timeZone: tz, ...opts });
    cache.set(tz, f);
  }
  return f;
}

export function formatTime(date: Date, tz: string = DEFAULT_TZ): string {
  return fmt(timeFmt, tz, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(date);
}

/** Day name relative to `now`: "היום", "מחר", or "יום ג׳, 2.12". */
export function formatDay(date: Date, now: Date, tz: string = DEFAULT_TZ): string {
  const diff = Math.round((startOfLocalDay(date, tz).getTime() - startOfLocalDay(now, tz).getTime()) / 86_400_000);
  if (diff === 0) return 'היום';
  if (diff === 1) return 'מחר';
  if (diff === -1) return 'אתמול';
  return fmt(dateFmt, tz, { weekday: 'long', day: 'numeric', month: 'numeric' }).format(date);
}

/** "היום 14:00", "מחר 23:59", "יום שלישי, 2.12 · 10:00". All-day events omit the time. */
export function formatWhen(date: Date, now: Date, tz: string = DEFAULT_TZ, allDay = false): string {
  const day = formatDay(date, now, tz);
  if (allDay) return day;
  return `${day}${/^(היום|מחר|אתמול)$/.test(day) ? ' ' : ' · '}${formatTime(date, tz)}`;
}
