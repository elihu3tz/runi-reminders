import { DEFAULT_TZ, startOfLocalDay, wallClock, zonedToUtc } from '../supabase/functions/_shared/core/ics.ts';

export const TZ = DEFAULT_TZ;
export const DAY = 86_400_000;

/** Local (Israel) calendar day key, e.g. "2026-12-01". */
export function dayKey(d: Date | string): string {
  const w = wallClock(new Date(d), TZ);
  return `${w.year}-${String(w.month).padStart(2, '0')}-${String(w.day).padStart(2, '0')}`;
}

export const startOfDay = (d: Date) => startOfLocalDay(d, TZ);

/** Sunday 00:00 of the week containing `d` (Israeli week). */
export function startOfWeek(d: Date): Date {
  const w = wallClock(d, TZ);
  const civil = new Date(Date.UTC(w.year, w.month - 1, w.day - w.weekday));
  return zonedToUtc(civil.getUTCFullYear(), civil.getUTCMonth() + 1, civil.getUTCDate(), 0, 0, 0, TZ);
}

export function addDays(d: Date, n: number): Date {
  const w = wallClock(d, TZ);
  const civil = new Date(Date.UTC(w.year, w.month - 1, w.day + n));
  return zonedToUtc(civil.getUTCFullYear(), civil.getUTCMonth() + 1, civil.getUTCDate(), w.hour, w.minute, 0, TZ);
}

export function atLocal(d: Date, hour: number, minute = 0): Date {
  const w = wallClock(d, TZ);
  return zonedToUtc(w.year, w.month, w.day, hour, minute, 0, TZ);
}

/** Compact countdown: "עוד 40 דק׳", "עוד 5 שע׳", "עוד 3 ימים", "עבר". */
export function countdown(target: Date, now = new Date()): string {
  const ms = target.getTime() - now.getTime();
  if (ms <= 0) return 'עבר';
  const min = Math.round(ms / 60_000);
  if (min < 60) return `עוד ${min} דק׳`;
  const h = Math.round(min / 60);
  if (h < 24) return h === 1 ? 'עוד שעה' : h === 2 ? 'עוד שעתיים' : `עוד ${h} שע׳`;
  const d = Math.round(h / 24);
  return d === 1 ? 'עוד יום' : d === 2 ? 'עוד יומיים' : `עוד ${d} ימים`;
}

const dayTitleFmt = new Intl.DateTimeFormat('he-IL', { timeZone: TZ, weekday: 'long', day: 'numeric', month: 'long' });
const shortDayFmt = new Intl.DateTimeFormat('he-IL', { timeZone: TZ, weekday: 'short' });
const dayNumFmt = new Intl.DateTimeFormat('he-IL', { timeZone: TZ, day: 'numeric', month: 'numeric' });

export const dayTitle = (d: Date) => dayTitleFmt.format(d);
export const shortDay = (d: Date) => shortDayFmt.format(d);
export const dayNum = (d: Date) => dayNumFmt.format(d);
