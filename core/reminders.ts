import type { ItemKind, NormalizedItem } from './classify.ts';
import type { Change } from './diff.ts';
import { DEFAULT_TZ, startOfLocalDay, wallClock, zonedToUtc } from './ics.ts';
import { KIND_LABEL, formatLead, formatTime, formatWhen } from './format.ts';

export interface ReminderSettings {
  deadlineLeads: number[]; // minutes before
  examLeads: number[];
  classLeads: number[];
  digestTime: string | null; // "HH:MM" local, null = off
  timezone: string;
  notifyChanges: boolean;
}

export const DEFAULT_SETTINGS: ReminderSettings = {
  deadlineLeads: [4320, 1440, 180],
  examLeads: [10080, 1440],
  classLeads: [],
  digestTime: '08:00',
  timezone: DEFAULT_TZ,
  notifyChanges: true,
};

export interface ReminderItem extends NormalizedItem {
  id: string;
  done: boolean;
  snoozedUntil?: string | null;
  /** Custom lead times (minutes) for this item; replaces the defaults for its kind. */
  leads?: number[];
}

export interface PushMessage {
  /** Dedupe keys to record as sent once this message is delivered. */
  keys: string[];
  title: string;
  body: string;
  tag: string;
  url?: string;
}

const MIN = 60_000;

function leadsFor(kind: ItemKind, s: ReminderSettings): number[] {
  if (kind === 'deadline') return s.deadlineLeads;
  if (kind === 'exam') return s.examLeads;
  if (kind === 'class') return s.classLeads;
  return [];
}

function subject(i: { title: string; course?: string }): string {
  return i.course && !i.title.includes(i.course) ? `${i.title} · ${i.course}` : i.title;
}

/**
 * Reminders whose time has come. Runs every few minutes; a reminder fires if its
 * moment passed within the last `graceMin` minutes and it was not sent before.
 * If several lead times are due at once, only the closest one is sent.
 */
export function dueReminders(
  items: ReminderItem[],
  s: ReminderSettings,
  now: Date,
  sent: Set<string>,
  graceMin = 30,
): PushMessage[] {
  const out: PushMessage[] = [];
  const t = now.getTime();
  const tz = s.timezone || DEFAULT_TZ;

  for (const i of items) {
    if (i.done) continue;
    const start = Date.parse(i.startsAt);
    if (start <= t) continue;
    const when = formatWhen(new Date(start), now, tz, i.allDay);

    const snooze = i.snoozedUntil ? Date.parse(i.snoozedUntil) : NaN;
    if (!Number.isNaN(snooze)) {
      if (t < snooze) continue; // snoozed: stay quiet until then
      const key = `s:${i.uid}:${i.snoozedUntil}`;
      if (t - snooze <= graceMin * MIN && !sent.has(key)) {
        out.push({
          keys: [key],
          title: `תזכורת: ${KIND_LABEL[i.kind]}`,
          body: `${subject(i)}\n${when}`,
          tag: `item:${i.uid}`,
        });
        continue;
      }
    }

    const due = (i.leads ?? leadsFor(i.kind, s))
      .filter((lead) => {
        const fireAt = start - lead * MIN;
        return t >= fireAt && t - fireAt <= graceMin * MIN;
      })
      .map((lead) => ({ lead, key: `r:${i.uid}:${lead}` }))
      .filter((d) => !sent.has(d.key))
      .sort((a, b) => a.lead - b.lead);
    if (!due.length) continue;

    const lead = due[0].lead;
    const label = KIND_LABEL[i.kind];
    out.push({
      keys: due.map((d) => d.key),
      title: i.kind === 'class' ? `${i.title} ${formatLead(lead)}` : `${label} ${formatLead(lead)}`,
      body: [subject(i), when, i.location].filter(Boolean).join('\n'),
      tag: `item:${i.uid}`,
      url: i.url,
    });
  }
  return out;
}

/** Morning summary of today and the coming week. Null when it is not time yet or there is nothing to say. */
export function dailyDigest(
  items: ReminderItem[],
  s: ReminderSettings,
  now: Date,
  sent: Set<string>,
  graceMin = 30,
): PushMessage | null {
  if (!s.digestTime) return null;
  const m = /^(\d{1,2}):(\d{2})$/.exec(s.digestTime);
  if (!m) return null;
  const tz = s.timezone || DEFAULT_TZ;
  const w = wallClock(now, tz);
  const at = zonedToUtc(w.year, w.month, w.day, +m[1], +m[2], 0, tz).getTime();
  const t = now.getTime();
  const key = `d:${w.year}-${w.month}-${w.day}`;
  if (t < at || t - at > graceMin * MIN || sent.has(key)) return null;

  const dayStart = startOfLocalDay(now, tz).getTime();
  const dayEnd = dayStart + 86_400_000;
  const weekEnd = dayStart + 7 * 86_400_000;
  const open = items.filter((i) => !i.done).sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt));
  const today = open.filter((i) => {
    const st = Date.parse(i.startsAt);
    return st >= dayStart && st < dayEnd && st > t - 3600_000;
  });
  const week = open.filter((i) => {
    const st = Date.parse(i.startsAt);
    return st >= dayEnd && st < weekEnd && (i.kind === 'deadline' || i.kind === 'exam');
  });
  if (!today.length && !week.length) return null;

  const lines: string[] = [];
  const classes = today.filter((i) => i.kind === 'class');
  if (classes.length) lines.push(`${classes.length} שיעורים, הראשון ב-${formatTime(new Date(classes[0].startsAt), tz)}`);
  for (const i of today.filter((x) => x.kind === 'deadline' || x.kind === 'exam')) {
    lines.push(`${KIND_LABEL[i.kind]} היום${i.allDay ? '' : ` ${formatTime(new Date(i.startsAt), tz)}`}: ${i.title}`);
  }
  if (week.length) {
    const d = week.filter((i) => i.kind === 'deadline').length;
    const e = week.filter((i) => i.kind === 'exam').length;
    const parts = [d && `${d} הגשות`, e && `${e} מבחנים`].filter(Boolean);
    lines.push(`השבוע: ${parts.join(', ')}. הקרוב: ${week[0].title} (${formatWhen(new Date(week[0].startsAt), now, tz, week[0].allDay)})`);
  }
  return { keys: [key], title: 'בוקר טוב! מה יש היום', body: lines.join('\n'), tag: 'digest' };
}

export interface StoredChange extends Change {
  id: number | string;
}

const CHANGE_TITLE: Record<Change['type'], string> = {
  added: 'נוסף',
  time_changed: 'שינוי מועד',
  location_changed: 'שינוי חדר',
  removed: 'בוטל',
};

/** Turns detected changes into messages. Many changes at once (for example a new semester) become one summary. */
export function changeMessages(changes: StoredChange[], now: Date, tz: string = DEFAULT_TZ, maxSingle = 4): PushMessage[] {
  if (!changes.length) return [];
  const keys = changes.map((c) => `c:${c.id}`);
  if (changes.length > maxSingle) {
    return [{ keys, title: 'עדכונים במערכת', body: `${changes.length} שינויים במערכת ובמטלות. פתח את האפליקציה לפרטים.`, tag: 'changes' }];
  }
  return changes.map((c) => {
    const label = KIND_LABEL[c.kind];
    const when = (x?: { startsAt: string }) => (x ? formatWhen(new Date(x.startsAt), now, tz) : '');
    let body = subject(c);
    if (c.type === 'added') body += `\n${when(c.after)}`;
    if (c.type === 'time_changed') body += `\nהיה: ${when(c.before)}\nעכשיו: ${when(c.after)}`;
    if (c.type === 'location_changed') body += `\nחדר: ${c.after?.location ?? '?'} (היה ${c.before?.location ?? '?'})`;
    if (c.type === 'removed') body += `\n${when(c.before)}`;
    return { keys: [`c:${c.id}`], title: `${label}: ${CHANGE_TITLE[c.type]}`, body, tag: `change:${c.uid}` };
  });
}
