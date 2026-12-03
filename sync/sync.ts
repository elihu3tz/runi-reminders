// One sync run: pull every source, store items, detect changes, route events
// to channels (config/routes.yml) and send due reminders.
import { parse as parseYaml } from 'yaml';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { diffItems, type Change } from '../core/diff.ts';
import {
  changeMessages,
  dailyDigest,
  DEFAULT_SETTINGS,
  dueReminders,
  type PushMessage,
  type ReminderItem,
  type ReminderSettings,
} from '../core/reminders.ts';
import { CONNECTORS, type ConnectorContext, type SourceConfig } from '../connectors/index.ts';
import { DataStore, PATHS, type Course, type SourceStatus, type StoredChange, type StoredItem, type Update, type UserState } from './store.ts';
import type { NormalizedItem } from '../core/classify.ts';
import {
  SCHEMA_VERSION,
  courseColor,
  courseId,
  emptyUserState,
  type ChangesFile,
  type ItemsFile,
  type SourcesFile,
  type UpdatesFile,
} from '../core/schema.ts';
import { homeworkPath, sendPush, writeHomeworkFolder, type Channel } from './channels.ts';

const DAY = 86_400_000;
/** Scheduled GitHub runs can be late or skipped, so a reminder stays "due" for 90 minutes. */
const GRACE_MIN = 90;

export type RouteName =
  | 'homework_new'
  | 'exam_new'
  | 'deadline_changed'
  | 'class_changed'
  | 'reminder'
  | 'digest'
  | 'grade'
  | 'announcement'
  | 'piazza_staff'
  | 'piazza_post'
  | 'file_new';
export type Routes = Partial<Record<RouteName, Channel[]>>;

export interface SyncConfig {
  sources: SourceConfig[];
  routes: Routes;
  settings: ReminderSettings;
}

export interface SyncOptions {
  dataDir: string;
  config: SyncConfig;
  env: Record<string, string | undefined>;
  now?: Date;
  fetchText?: (url: string) => Promise<string>;
  log?: (m: string) => void;
  /** Tests can swap connectors. */
  connectors?: Partial<typeof CONNECTORS>;
}

export interface SyncReport {
  sources: SourceStatus[];
  changes: StoredChange[];
  folders: string[];
  pushed: PushMessage[];
  pending: PushMessage[]; // dry run: would have been sent
  planned: string[]; // routed to channels that are not built yet
  summary: string;
}

export async function loadConfig(dir: string): Promise<SyncConfig> {
  const y = async <T>(f: string, fallback: T): Promise<T> => {
    try {
      return (parseYaml(await readFile(join(dir, f), 'utf8')) as T) ?? fallback;
    } catch {
      return fallback;
    }
  };
  return {
    sources: await y<SourceConfig[]>('sources.yml', []),
    routes: await y<Routes>('routes.yml', {}),
    settings: { ...DEFAULT_SETTINGS, ...(await y<Partial<ReminderSettings>>('settings.yml', {})) },
  };
}

async function defaultFetch(url: string): Promise<string> {
  let res: Response;
  try {
    res = await fetch(url, {
      headers: { 'user-agent': 'runi-reminders/0.2 (calendar sync)', accept: 'text/calendar, */*' },
      signal: AbortSignal.timeout(20_000),
    });
  } catch (e) {
    // Never echo the URL: it is a secret.
    throw new Error(`החיבור נכשל (${(e as Error).name === 'TimeoutError' ? 'פג הזמן' : 'שגיאת רשת'})`);
  }
  if (!res.ok) throw new Error(`השרת החזיר ${res.status}`);
  return res.text();
}

export function routeFor(c: Change): RouteName | null {
  if (c.type === 'added') return c.kind === 'deadline' ? 'homework_new' : c.kind === 'exam' ? 'exam_new' : null;
  if (c.kind === 'deadline' || c.kind === 'exam') return 'deadline_changed';
  return 'class_changed';
}

export function routeForUpdate(u: Update): RouteName {
  if (u.type === 'grade') return 'grade';
  if (u.type === 'post') return u.fromStaff ? 'piazza_staff' : 'piazza_post';
  if (u.type === 'file') return 'file_new';
  return 'announcement';
}

function updateMessage(u: Update, courses: Map<string, Course>): PushMessage {
  const course = u.courseId ? courses.get(u.courseId)?.name : undefined;
  const title =
    u.type === 'grade'
      ? `ציון חדש${course ? ` · ${course}` : ''}`
      : u.type === 'post'
        ? `Piazza${course ? ` · ${course}` : ''}`
        : `הודעה${course ? ` · ${course}` : ''}`;
  const grade = u.grade ? `: ${u.grade.value}${u.grade.max !== undefined ? `/${u.grade.max}` : ''}` : '';
  return { keys: [`u:${u.id}`], title, body: `${u.title}${grade}`, tag: `update:${u.id}`, url: u.url };
}

function dedupeById<T extends { id: string }>(xs: T[]): T[] {
  const seen = new Set<string>();
  return xs.filter((x) => (seen.has(x.id) ? false : (seen.add(x.id), true)));
}

export async function runSync(opts: SyncOptions): Promise<SyncReport> {
  const now = opts.now ?? new Date();
  const log = opts.log ?? (() => {});
  const { config, env } = opts;
  const store = new DataStore(opts.dataDir);
  const tz = config.settings.timezone;
  const ctx: ConnectorContext = { now, env, fetchText: opts.fetchText ?? defaultFetch, log };

  const prevItems = (await store.read<ItemsFile>(PATHS.items, { schemaVersion: SCHEMA_VERSION, items: [] })).items;
  const prevUpdates = (await store.read<UpdatesFile>(PATHS.updates, { schemaVersion: SCHEMA_VERSION, updates: [] })).updates;
  const sourceFile = await store.read<SourcesFile | SourceStatus[]>(PATHS.sources, { schemaVersion: SCHEMA_VERSION, sources: [] });
  const prevStatus = new Map(
    (Array.isArray(sourceFile) ? sourceFile : sourceFile.sources ?? []).map((s) => [s.id, s]),
  );
  const changesFile = await store.read<ChangesFile | StoredChange[]>(PATHS.changes, { schemaVersion: SCHEMA_VERSION, changes: [] });
  const allChanges = Array.isArray(changesFile) ? changesFile : changesFile.changes ?? [];
  const project = (i: NormalizedItem): NormalizedItem => ({
    uid: i.uid, kind: i.kind, title: i.title, course: i.course, location: i.location,
    description: i.description, url: i.url, startsAt: i.startsAt, endsAt: i.endsAt, allDay: i.allDay,
  });

  // ---- 1. pull ----
  const statuses: SourceStatus[] = [];
  const nextItems: StoredItem[] = [];
  const nextUpdates: Update[] = [];
  const newChanges: StoredChange[] = [];
  /** Sources pulled successfully for the first time: their updates are recorded, not announced. */
  const firstPull = new Set<string>();
  for (const cfg of config.sources) {
    const conn = opts.connectors?.[cfg.kind] ?? CONNECTORS[cfg.kind];
    const prev = prevItems.filter((i) => i.sourceId === cfg.id);
    const keepPrev = () => {
      nextItems.push(...prev);
      nextUpdates.push(...prevUpdates.filter((u) => u.sourceId === cfg.id));
    };
    const base = { id: cfg.id, label: cfg.label, kind: cfg.kind, items: prev.length, changedAt: prevStatus.get(cfg.id)?.changedAt };
    if (!conn) {
      statuses.push({ ...base, status: 'error', message: `סוג מקור לא מוכר: ${cfg.kind}` });
      keepPrev();
      continue;
    }
    const missing = cfg.enabled === false ? 'כבוי בהגדרות' : conn.missing(cfg, ctx);
    if (missing) {
      statuses.push({ ...base, status: 'skipped', message: missing });
      keepPrev();
      continue;
    }
    try {
      const { items, updates } = await conn.pull(cfg, ctx);
      if (!items.length && !updates.length && prev.length) throw new Error('המקור החזיר יומן ריק; הנתונים הקודמים נשמרו.');
      const prevNorm = prev.map(project);
      const nextNorm = items.map(project);
      const seenBefore = prevStatus.get(cfg.id)?.status === 'ok' || prev.length > 0 || prevUpdates.some((u) => u.sourceId === cfg.id);
      if (!seenBefore) firstPull.add(cfg.id);
      const changes = seenBefore ? diffItems(prevNorm, nextNorm, now) : [];
      changes.forEach((c, i) =>
        newChanges.push({ ...c, id: `${now.getTime().toString(36)}-${cfg.id}-${i}`, sourceId: cfg.id, createdAt: now.toISOString() }),
      );
      const same = JSON.stringify(prevNorm) === JSON.stringify(nextNorm);
      nextItems.push(...nextNorm.map((i) => ({ ...i, sourceId: cfg.id })));
      nextUpdates.push(...updates.map((u) => ({ ...u, id: `${cfg.id}:${u.uid}`, sourceId: cfg.id, courseId: u.course ? courseId(u.course) : undefined })));
      statuses.push({ ...base, status: 'ok', items: items.length, changedAt: same ? base.changedAt : now.toISOString() });
    } catch (e) {
      statuses.push({ ...base, status: 'error', message: (e as Error).message });
      keepPrev();
    }
  }

  // ---- 2. courses and homework folders ----
  const sourceKind = new Map(config.sources.map((c) => [c.id, c.kind]));
  const channelsFor = (r: RouteName) => config.routes[r] ?? [];
  const foldersOn = channelsFor('homework_new').includes('folder');
  const folders: string[] = [];
  const courses = new Map<string, Course>();
  const items: StoredItem[] = [];
  nextItems.sort((a, b) => a.startsAt.localeCompare(b.startsAt) || a.uid.localeCompare(b.uid));
  for (const raw of nextItems) {
    if (Date.parse(raw.endsAt ?? raw.startsAt) <= now.getTime() - 30 * DAY) continue; // ended over 30 days ago
    const it: StoredItem = { ...project(raw), sourceId: raw.sourceId };
    if (it.course) {
      it.courseId = courseId(it.course);
      if (!courses.has(it.courseId)) courses.set(it.courseId, { id: it.courseId, name: it.course, color: courseColor(it.course) });
    }
    const fromMoodle = String(sourceKind.get(it.sourceId) ?? '').startsWith('moodle');
    if (foldersOn && fromMoodle && it.kind === 'deadline') {
      it.folder = homeworkPath(it);
      if (Date.parse(it.startsAt) > now.getTime()) {
        const created = await writeHomeworkFolder(store, it, tz, now);
        if (created) folders.push(created);
      }
    }
    items.push(it);
  }
  const updates = dedupeById(nextUpdates)
    .filter((u) => Date.parse(u.at) > now.getTime() - 60 * DAY)
    .sort((a, b) => b.at.localeCompare(a.at));

  await store.write(PATHS.items, { schemaVersion: SCHEMA_VERSION, items });
  await store.write(PATHS.courses, {
    schemaVersion: SCHEMA_VERSION,
    courses: [...courses.values()].sort((a, b) => a.name.localeCompare(b.name, 'he')),
  });
  await store.write(PATHS.updates, { schemaVersion: SCHEMA_VERSION, updates });
  await store.write(PATHS.sources, { schemaVersion: SCHEMA_VERSION, sources: statuses });
  await store.write(PATHS.changes, {
    schemaVersion: SCHEMA_VERSION,
    changes: [...allChanges, ...newChanges].filter((c) => Date.parse(c.createdAt) > now.getTime() - 30 * DAY),
  });

  // ---- 3. route changes and new updates ----
  const savedUserState = await store.read<UserState | UserState['items']>(PATHS.userState, emptyUserState());
  const userState: UserState = typeof savedUserState.schemaVersion === 'number'
    ? savedUserState as UserState
    : { ...emptyUserState(), items: savedUserState as UserState['items'] };
  if (typeof savedUserState.schemaVersion !== 'number') await store.write(PATHS.userState, userState);
  const mutedCourse = (cid?: string) => Boolean(cid && userState.courses?.[cid]?.muted);
  const byUid = new Map(items.map((i) => [i.uid, i]));
  const pushQueue: PushMessage[] = [];
  const planned: string[] = [];

  const pushChanges: StoredChange[] = [];
  for (const c of newChanges) {
    const route = routeFor(c);
    if (!route || mutedCourse(byUid.get(c.uid)?.courseId)) continue;
    for (const ch of channelsFor(route)) {
      if (ch === 'push' && config.settings.notifyChanges) pushChanges.push(c);
      else if (ch === 'calendar' || ch === 'issue') planned.push(`${ch}: ${route} · ${c.title}`);
    }
  }
  pushQueue.push(...changeMessages(pushChanges, now, tz));

  const known = new Set(prevUpdates.map((u) => u.id));
  for (const u of updates.filter((x) => !known.has(x.id) && !firstPull.has(x.sourceId) && !mutedCourse(x.courseId))) {
    const route = routeForUpdate(u);
    for (const ch of channelsFor(route)) {
      if (ch === 'push') pushQueue.push(updateMessage(u, courses));
      else if (ch === 'calendar' || ch === 'issue') planned.push(`${ch}: ${route} · ${u.title}`);
    }
  }

  // ---- 4. reminders and digest ----
  const sent = await store.read<Record<string, string>>(PATHS.sent, {});
  const reminderItems: ReminderItem[] = items
    .filter((i) => Date.parse(i.startsAt) > now.getTime() - DAY && Date.parse(i.startsAt) < now.getTime() + 15 * DAY)
    .filter((i) => !mutedCourse(i.courseId))
    .map((i) => {
      const st = userState.items?.[i.uid] ?? {};
      return { ...i, id: i.uid, done: Boolean(st.done), snoozedUntil: st.snoozedUntil ?? null, leads: st.leads };
    });
  const sentKeys = new Set(Object.keys(sent));
  if (channelsFor('reminder').includes('push')) pushQueue.push(...dueReminders(reminderItems, config.settings, now, sentKeys, GRACE_MIN));
  const digest = dailyDigest(reminderItems, config.settings, now, sentKeys, GRACE_MIN);
  if (digest && channelsFor('digest').includes('push')) pushQueue.push(digest);

  // ---- 5. deliver ----
  const outcome = await sendPush(store, pushQueue, env, env.APP_URL);
  if (outcome.delivered.length) {
    for (const m of outcome.delivered) for (const k of m.keys) sent[k] = now.toISOString();
    const fresh = Object.fromEntries(Object.entries(sent).filter(([, at]) => Date.parse(at) > now.getTime() - 30 * DAY));
    await store.write(PATHS.sent, fresh);
  }

  const report: SyncReport = {
    sources: statuses,
    changes: newChanges,
    folders,
    pushed: outcome.delivered,
    pending: outcome.dryRun ? pushQueue : [],
    planned,
    summary: '',
  };
  report.summary = summarize(report, now);
  return report;
}

function summarize(r: SyncReport, now: Date): string {
  const icon = { ok: '✅', skipped: '⏸️', error: '❌' } as const;
  const lines = [`## סנכרון · ${now.toISOString()}`, '', '| מקור | מצב | פריטים | הערה |', '|---|---|---|---|'];
  for (const s of r.sources) lines.push(`| ${s.label} | ${icon[s.status]} | ${s.items} | ${s.message ?? ''} |`);
  lines.push('', `**שינויים חדשים:** ${r.changes.length}`);
  for (const c of r.changes.slice(0, 20)) lines.push(`- ${c.type} · ${c.kind} · ${c.title}`);
  if (r.folders.length) lines.push('', `**תיקיות ש.ב. חדשות:** ${r.folders.map((f) => `\`${f}\``).join(', ')}`);
  if (r.pushed.length) lines.push('', `**נשלחו התראות:** ${r.pushed.length}`);
  if (r.pending.length) {
    lines.push('', `**התראות במצב יבש** (אין מפתחות VAPID או מכשירים רשומים): ${r.pending.length}`);
    for (const m of r.pending.slice(0, 10)) lines.push(`- ${m.title}: ${m.body.replace(/\n/g, ' · ')}`);
  }
  if (r.planned.length) lines.push('', `**ערוצים שעוד לא נבנו:** ${r.planned.length}`);
  return lines.join('\n') + '\n';
}

export { homeworkPath };
