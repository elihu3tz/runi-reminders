// Minimal iCalendar (RFC 5545) reader: enough for Moodle's calendar export,
// the Yedion "sync to Google" feed and Outlook/Google feeds.
// Pure TypeScript with no dependencies, so it runs in the browser, Node (tests) and Deno (Edge Functions).

export const DEFAULT_TZ = 'Asia/Jerusalem';
const DAY = 86_400_000;

export interface IcsEvent {
  uid: string;
  summary: string;
  description?: string;
  location?: string;
  url?: string;
  categories: string[];
  status?: string;
  start: Date;
  end?: Date;
  allDay: boolean;
  rrule?: string;
  exdates: number[];
  recurrenceId?: number;
}

export interface Occurrence {
  key: string;
  event: IcsEvent;
  start: Date;
  end?: Date;
}

interface Prop {
  name: string;
  params: Record<string, string>;
  value: string;
}

// ---------- time zones ----------

const dtfCache = new Map<string, Intl.DateTimeFormat>();
function formatter(tz: string): Intl.DateTimeFormat {
  let f = dtfCache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    dtfCache.set(tz, f);
  }
  return f;
}

export function normalizeTz(tz?: string): string {
  if (!tz) return DEFAULT_TZ;
  const t = tz.replace(/^\/+/, '').trim();
  if (/israel|jerusalem/i.test(t)) return 'Asia/Jerusalem';
  try {
    formatter(t);
    return t;
  } catch {
    return DEFAULT_TZ;
  }
}

export interface WallClock {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  weekday: number; // 0 = Sunday
}

export function wallClock(date: Date, tz: string): WallClock {
  const parts: Record<string, string> = {};
  for (const p of formatter(tz).formatToParts(date)) parts[p.type] = p.value;
  const year = +parts.year;
  const month = +parts.month;
  const day = +parts.day;
  return {
    year,
    month,
    day,
    hour: +parts.hour,
    minute: +parts.minute,
    second: +parts.second,
    weekday: new Date(Date.UTC(year, month - 1, day)).getUTCDay(),
  };
}

function offsetMs(date: Date, tz: string): number {
  const w = wallClock(date, tz);
  return Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute, w.second) - Math.floor(date.getTime() / 1000) * 1000;
}

/** Converts a wall-clock time in `tz` to a UTC instant. */
export function zonedToUtc(y: number, mo: number, d: number, h: number, mi: number, s: number, tz: string): Date {
  const guess = Date.UTC(y, mo - 1, d, h, mi, s);
  const off1 = offsetMs(new Date(guess), tz);
  let t = guess - off1;
  const off2 = offsetMs(new Date(t), tz);
  if (off2 !== off1) t = guess - off2;
  return new Date(t);
}

/** Start of the local calendar day containing `date`, as a UTC instant. */
export function startOfLocalDay(date: Date, tz: string): Date {
  const w = wallClock(date, tz);
  return zonedToUtc(w.year, w.month, w.day, 0, 0, 0, tz);
}

// ---------- line parsing ----------

function splitOutsideQuotes(s: string, sep: string): string[] {
  const out: string[] = [];
  let cur = '';
  let q = false;
  for (const c of s) {
    if (c === '"') q = !q;
    if (c === sep && !q) {
      out.push(cur);
      cur = '';
    } else cur += c;
  }
  out.push(cur);
  return out;
}

function parseLine(line: string): Prop | null {
  let q = false;
  let colon = -1;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === '"') q = !q;
    else if (c === ':' && !q) {
      colon = i;
      break;
    }
  }
  if (colon < 0) return null;
  const parts = splitOutsideQuotes(line.slice(0, colon), ';');
  const params: Record<string, string> = {};
  for (const p of parts.slice(1)) {
    const eq = p.indexOf('=');
    if (eq > 0) params[p.slice(0, eq).toUpperCase()] = p.slice(eq + 1).replace(/^"|"$/g, '');
  }
  return { name: parts[0].toUpperCase(), params, value: line.slice(colon + 1) };
}

export function unescapeText(v: string): string {
  return v.replace(/\\([\\;,nN])/g, (_, c: string) => (c === 'n' || c === 'N' ? '\n' : c));
}

const DATE_RE = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?$/;

export function parseDateValue(value: string, tzid: string | undefined, defaultTz: string): { date: Date; allDay: boolean } | null {
  const m = DATE_RE.exec(value.trim());
  if (!m) return null;
  const [y, mo, d] = [+m[1], +m[2], +m[3]];
  if (m[4] === undefined) return { date: zonedToUtc(y, mo, d, 0, 0, 0, defaultTz), allDay: true };
  const [h, mi, s] = [+m[4], +m[5], +(m[6] ?? 0)];
  if (m[7]) return { date: new Date(Date.UTC(y, mo - 1, d, h, mi, s)), allDay: false };
  return { date: zonedToUtc(y, mo, d, h, mi, s, tzid ? normalizeTz(tzid) : defaultTz), allDay: false };
}

function parseDuration(v: string): number | null {
  const m = /^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(v.trim());
  if (!m) return null;
  const ms = ((+(m[2] ?? 0) * 7 + +(m[3] ?? 0)) * 24 * 3600 + +(m[4] ?? 0) * 3600 + +(m[5] ?? 0) * 60 + +(m[6] ?? 0)) * 1000;
  return m[1] === '-' ? -ms : ms;
}

function fallbackUid(summary: string, start: Date): string {
  let h = 0;
  const s = `${summary}|${start.toISOString()}`;
  for (let i = 0; i < s.length; i++) h = (Math.imul(31, h) + s.charCodeAt(i)) | 0;
  return `gen-${(h >>> 0).toString(36)}`;
}

// ---------- parse ----------

export function parseIcs(text: string, defaultTz: string = DEFAULT_TZ): IcsEvent[] {
  const lines = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n').replace(/\n[ \t]/g, '').split('\n');
  const events: IcsEvent[] = [];
  const stack: string[] = [];
  let props: Prop[] = [];

  for (const raw of lines) {
    if (!raw.trim()) continue;
    const p = parseLine(raw);
    if (!p) continue;
    if (p.name === 'BEGIN') {
      const comp = p.value.trim().toUpperCase();
      stack.push(comp);
      if (comp === 'VEVENT') props = [];
      continue;
    }
    if (p.name === 'END') {
      const comp = stack.pop();
      if (comp === 'VEVENT') {
        const ev = buildEvent(props, defaultTz);
        if (ev) events.push(ev);
      }
      continue;
    }
    if (stack[stack.length - 1] === 'VEVENT') props.push(p);
  }
  return events;
}

function buildEvent(props: Prop[], defaultTz: string): IcsEvent | null {
  const get = (n: string) => props.find((p) => p.name === n);
  const dtstart = get('DTSTART');
  if (!dtstart) return null;
  const start = parseDateValue(dtstart.value, dtstart.params.TZID, defaultTz);
  if (!start) return null;

  let end: Date | undefined;
  const dtend = get('DTEND') ?? get('DUE');
  if (dtend) end = parseDateValue(dtend.value, dtend.params.TZID, defaultTz)?.date;
  else {
    const dur = get('DURATION');
    const ms = dur ? parseDuration(dur.value) : null;
    if (ms !== null) end = new Date(start.date.getTime() + ms);
  }

  const exdates: number[] = [];
  for (const p of props.filter((x) => x.name === 'EXDATE')) {
    for (const v of p.value.split(',')) {
      const d = parseDateValue(v, p.params.TZID, defaultTz);
      if (d) exdates.push(d.date.getTime());
    }
  }

  const rid = get('RECURRENCE-ID');
  const summary = unescapeText(get('SUMMARY')?.value ?? '').trim() || '(ללא כותרת)';
  const text = (n: string) => {
    const v = get(n)?.value;
    return v ? unescapeText(v).trim() || undefined : undefined;
  };
  const categories = props
    .filter((p) => p.name === 'CATEGORIES')
    .flatMap((p) => splitOutsideQuotes(p.value, ','))
    .map((c) => unescapeText(c).trim())
    .filter(Boolean);

  return {
    uid: get('UID')?.value.trim() || fallbackUid(summary, start.date),
    summary,
    description: text('DESCRIPTION'),
    location: text('LOCATION'),
    url: get('URL')?.value.trim() || undefined,
    categories,
    status: get('STATUS')?.value.trim().toUpperCase(),
    start: start.date,
    end,
    allDay: start.allDay,
    rrule: get('RRULE')?.value.trim(),
    exdates,
    recurrenceId: rid ? parseDateValue(rid.value, rid.params.TZID, defaultTz)?.date.getTime() : undefined,
  };
}

// ---------- recurrence ----------

const WEEKDAYS: Record<string, number> = { SU: 0, MO: 1, TU: 2, WE: 3, TH: 4, FR: 5, SA: 6 };

interface Rule {
  freq: string;
  interval: number;
  count?: number;
  until?: number;
  byday?: number[];
}

function parseRule(rrule: string, tz: string): Rule {
  const r: Record<string, string> = {};
  for (const part of rrule.split(';')) {
    const [k, v] = part.split('=');
    if (k && v) r[k.toUpperCase()] = v;
  }
  const byday = r.BYDAY?.split(',')
    .map((d) => WEEKDAYS[d.replace(/^[+-]?\d+/, '').toUpperCase()])
    .filter((d) => d !== undefined);
  let until: number | undefined;
  if (r.UNTIL) {
    const u = parseDateValue(r.UNTIL, undefined, tz);
    // A date-only UNTIL includes that whole day.
    if (u) until = u.allDay ? u.date.getTime() + DAY - 1 : u.date.getTime();
  }
  return {
    freq: (r.FREQ ?? '').toUpperCase(),
    interval: Math.max(1, +(r.INTERVAL ?? 1) || 1),
    count: r.COUNT ? +r.COUNT : undefined,
    until,
    byday: byday?.length ? byday : undefined,
  };
}

/** Occurrence start times of a recurring event that overlap [from, to]. */
function recurrenceStarts(ev: IcsEvent, from: number, to: number, tz: string): Date[] {
  const rule = parseRule(ev.rrule!, tz);
  const local = wallClock(ev.start, tz);
  const startCivil = Date.UTC(local.year, local.month - 1, local.day);
  const durMs = ev.end ? ev.end.getTime() - ev.start.getTime() : 0;
  const toUtc = (civil: number) => {
    const d = new Date(civil);
    return zonedToUtc(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate(), local.hour, local.minute, local.second, tz);
  };
  const out: Date[] = [];
  let n = 0;
  // Returns false when expansion should stop.
  const emit = (civil: number): boolean => {
    const t = toUtc(civil);
    if (rule.until !== undefined && t.getTime() > rule.until) return false;
    n++;
    if (rule.count !== undefined && n > rule.count) return false;
    if (t.getTime() > to) return false;
    if (t.getTime() + durMs >= from) out.push(t);
    return true;
  };

  const MAX = 3000;
  if (rule.freq === 'WEEKLY') {
    const days = rule.byday ?? [local.weekday];
    const weekStart = startCivil - ((local.weekday + 6) % 7) * DAY; // Monday (WKST=MO)
    const offsets = [...new Set(days.map((d) => (d + 6) % 7))].sort((a, b) => a - b);
    for (let w = 0; w < MAX; w++) {
      const ws = weekStart + w * rule.interval * 7 * DAY;
      for (const off of offsets) {
        const civil = ws + off * DAY;
        if (civil < startCivil) continue;
        if (!emit(civil)) return out;
      }
    }
  } else if (rule.freq === 'DAILY') {
    for (let i = 0; i < MAX; i++) if (!emit(startCivil + i * rule.interval * DAY)) return out;
  } else if (rule.freq === 'MONTHLY' || rule.freq === 'YEARLY') {
    for (let i = 0; i < MAX; i++) {
      const months = rule.freq === 'MONTHLY' ? i * rule.interval : i * rule.interval * 12;
      const civil = Date.UTC(local.year, local.month - 1 + months, local.day);
      if (new Date(civil).getUTCDate() !== local.day) continue; // e.g. the 31st in a short month
      if (!emit(civil)) return out;
    }
  } else {
    emit(startCivil);
  }
  return out;
}

/**
 * Expands recurring events and applies overrides (RECURRENCE-ID), EXDATE and
 * cancellations. Returns occurrences overlapping [from, to], sorted by start.
 */
export function expandEvents(events: IcsEvent[], from: Date, to: Date, tz: string = DEFAULT_TZ): Occurrence[] {
  const f = from.getTime();
  const t = to.getTime();
  const overlaps = (s: Date, e?: Date) => (e ?? s).getTime() >= f && s.getTime() <= t;
  const overrides = new Map<string, IcsEvent>();
  const used = new Set<string>();
  for (const ev of events) if (ev.recurrenceId !== undefined) overrides.set(`${ev.uid}|${ev.recurrenceId}`, ev);

  const out: Occurrence[] = [];
  for (const ev of events) {
    if (ev.recurrenceId !== undefined) continue;
    if (!ev.rrule) {
      if (ev.status !== 'CANCELLED' && overlaps(ev.start, ev.end)) out.push({ key: ev.uid, event: ev, start: ev.start, end: ev.end });
      continue;
    }
    const durMs = ev.end ? ev.end.getTime() - ev.start.getTime() : undefined;
    // Look back far enough that an override moved into the window is still found.
    for (const s of recurrenceStarts(ev, f - 60 * DAY, t + 60 * DAY, tz)) {
      if (ev.exdates.includes(s.getTime())) continue;
      const okey = `${ev.uid}|${s.getTime()}`;
      const key = `${ev.uid}#${s.toISOString()}`;
      const ov = overrides.get(okey);
      if (ov) {
        used.add(okey);
        if (ov.status !== 'CANCELLED' && overlaps(ov.start, ov.end)) out.push({ key, event: ov, start: ov.start, end: ov.end });
        continue;
      }
      if (ev.status === 'CANCELLED') continue;
      const end = durMs !== undefined ? new Date(s.getTime() + durMs) : undefined;
      if (overlaps(s, end)) out.push({ key, event: ev, start: s, end });
    }
  }
  // Overrides whose master is missing from the feed.
  for (const [okey, ov] of overrides) {
    if (used.has(okey) || ov.status === 'CANCELLED' || !overlaps(ov.start, ov.end)) continue;
    out.push({ key: `${ov.uid}#${new Date(ov.recurrenceId!).toISOString()}`, event: ov, start: ov.start, end: ov.end });
  }
  return out.sort((a, b) => a.start.getTime() - b.start.getTime());
}
