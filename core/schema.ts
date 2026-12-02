// The data contract between the sync (writer) and every client: the app, the
// Scriptable widget and the Colab library (readers). Files live in the `data` branch.
// Bump SCHEMA_VERSION on any breaking change; clients refuse data newer than they know.
import type { ItemKind, NormalizedItem } from './classify.ts';
import type { Change } from './diff.ts';

export const SCHEMA_VERSION = 1;

/** Number of course colours in the palette; the UI defines --course-1 … --course-8 for both themes. */
export const COURSE_COLORS = 8;

export const DATA_FILES = {
  items: 'data/items.json',
  courses: 'data/courses.json',
  updates: 'data/updates.json',
  sources: 'data/sources.json',
  changes: 'data/changes.json',
  userState: 'data/user-state.json',
  /** Internal to the sync: which notifications were sent. */
  sent: 'data/sent.json',
  subscriptions: 'data/push-subscriptions.json',
} as const;

// ---------- written by the sync ----------

/** Something with a time: a deadline, an exam, a class, an event. */
export interface Item extends NormalizedItem {
  sourceId: string;
  courseId?: string;
  /** Homework folder in the data branch, e.g. "courses/למידת-מכונה/תרגיל-בית-4". */
  folder?: string;
}

/** A course, derived from the items (and later from Moodle). */
export interface Course {
  id: string;
  name: string;
  /** 1…COURSE_COLORS, stable for a given name; the student can override it in user-state. */
  color: number;
  moodleUrl?: string;
}

/** News without a due time. */
export interface Update {
  id: string;
  type: 'grade' | 'announcement' | 'post' | 'file';
  title: string;
  courseId?: string;
  body?: string;
  url?: string;
  at: string; // ISO
  sourceId: string;
  /** Piazza: written by course staff. */
  fromStaff?: boolean;
  grade?: { value: number | string; max?: number };
}

export interface SourceStatus {
  id: string;
  label: string;
  kind: string;
  status: 'ok' | 'skipped' | 'error';
  message?: string;
  items: number;
  /** Last time this source's content changed. */
  changedAt?: string;
}

export interface StoredChange extends Change {
  id: string;
  sourceId: string;
  createdAt: string;
}

export interface Envelope {
  schemaVersion: number;
}
export type ItemsFile = Envelope & { items: Item[] };
export type CoursesFile = Envelope & { courses: Course[] };
export type UpdatesFile = Envelope & { updates: Update[] };
export type SourcesFile = Envelope & { sources: SourceStatus[] };
export type ChangesFile = Envelope & { changes: StoredChange[] };

// ---------- written by the app ----------

export interface ItemState {
  done?: boolean;
  snoozedUntil?: string | null;
  /** Custom reminder lead times in minutes, replacing the defaults for this item's kind. */
  leads?: number[];
  note?: string;
}

export interface UserState {
  schemaVersion: number;
  items: Record<string, ItemState>; // by item uid
  courses: Record<string, { color?: number; muted?: boolean }>; // by course id
  /** Updates the student has seen, by update id → ISO time. */
  seen: Record<string, string>;
}

export const emptyUserState = (): UserState => ({ schemaVersion: SCHEMA_VERSION, items: {}, courses: {}, seen: {} });

export interface PushSubscriptionRecord {
  endpoint: string;
  keys: { p256dh: string; auth: string };
  device?: string;
}

// ---------- helpers ----------

/** Stable id for a course name: same name → same id on every device and run. */
export function courseId(name: string): string {
  return name.trim().replace(/\s+/g, '-').replace(/[\\/:*?"<>|#%{}^~[\]`]/g, '').slice(0, 60) || 'general';
}

/** Stable colour 1…COURSE_COLORS for a course name. */
export function courseColor(name: string): number {
  let h = 0;
  for (const ch of name.trim()) h = (Math.imul(h, 31) + ch.codePointAt(0)!) | 0;
  return (Math.abs(h) % COURSE_COLORS) + 1;
}

/** Safe for folder names on Windows, macOS and Linux; keeps Hebrew. */
export function slug(s: string): string {
  return (
    s
      .replace(/[\\/:*?"<>|#%{}^~[\]`]/g, ' ')
      .replace(/\s+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 80) || 'ללא-שם'
  );
}

/** Homework folder for an assignment: courses/<course>/<assignment>. */
export function homeworkPath(item: { course?: string; title: string }): string {
  return `courses/${slug(item.course || 'כללי')}/${slug(item.title)}`;
}

export const ITEM_KINDS: ItemKind[] = ['deadline', 'exam', 'class', 'event'];

/**
 * Light runtime check for files read from the data branch. Returns problems as
 * readable strings (empty = fine). Clients show these instead of crashing on bad data.
 */
export function validate(file: keyof typeof DATA_FILES, data: unknown): string[] {
  const errs: string[] = [];
  const obj = data as Record<string, unknown> | null;
  if (!obj || typeof obj !== 'object') return [`${file}: not an object`];
  if (file === 'sent' || file === 'subscriptions') return [];
  const v = obj.schemaVersion;
  if (typeof v !== 'number') errs.push(`${file}: missing schemaVersion`);
  else if (v > SCHEMA_VERSION) errs.push(`${file}: schemaVersion ${v} is newer than this app (${SCHEMA_VERSION}); update the app`);
  const list = (key: string) => {
    const a = obj[key];
    if (!Array.isArray(a)) errs.push(`${file}: "${key}" should be a list`);
    return Array.isArray(a) ? (a as Record<string, unknown>[]) : [];
  };
  const isIso = (s: unknown) => typeof s === 'string' && !Number.isNaN(Date.parse(s));
  if (file === 'items') {
    for (const [i, it] of list('items').entries()) {
      if (typeof it.uid !== 'string') errs.push(`items[${i}]: uid`);
      if (!ITEM_KINDS.includes(it.kind as ItemKind)) errs.push(`items[${i}]: kind "${String(it.kind)}"`);
      if (typeof it.title !== 'string') errs.push(`items[${i}]: title`);
      if (!isIso(it.startsAt)) errs.push(`items[${i}]: startsAt`);
      if (errs.length > 20) break;
    }
  } else if (file === 'courses') {
    for (const [i, c] of list('courses').entries()) {
      if (typeof c.id !== 'string' || typeof c.name !== 'string') errs.push(`courses[${i}]: id/name`);
      if (typeof c.color !== 'number' || c.color < 1 || c.color > COURSE_COLORS) errs.push(`courses[${i}]: color`);
    }
  } else if (file === 'updates') {
    for (const [i, u] of list('updates').entries()) {
      if (typeof u.id !== 'string' || typeof u.title !== 'string') errs.push(`updates[${i}]: id/title`);
      if (!['grade', 'announcement', 'post', 'file'].includes(u.type as string)) errs.push(`updates[${i}]: type`);
      if (!isIso(u.at)) errs.push(`updates[${i}]: at`);
    }
  } else if (file === 'sources') {
    for (const [i, s] of list('sources').entries()) {
      if (!['ok', 'skipped', 'error'].includes(s.status as string)) errs.push(`sources[${i}]: status`);
    }
  } else if (file === 'changes') {
    list('changes');
  } else if (file === 'userState') {
    for (const k of ['items', 'courses', 'seen']) {
      if (!obj[k] || typeof obj[k] !== 'object' || Array.isArray(obj[k])) errs.push(`userState: "${k}" should be an object`);
    }
  }
  return errs;
}
