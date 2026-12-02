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
import { DataStore, PATHS, type SourceStatus, type StoredChange, type StoredItem, type UserState } from './store.ts';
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
  | 'piazza_post';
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

export async function runSync(opts: SyncOptions): Promise<SyncReport> {
  const now = opts.now ?? new Date();
  const log = opts.log ?? (() => {});
  const { config, env } = opts;
  const store = new DataStore(opts.dataDir);
  const tz = config.settings.timezone;
  const ctx: ConnectorContext = { now, env, fetchText: opts.fetchText ?? defaultFetch, log };

  const prevItems = (await store.read<{ items: StoredItem[] }>(PATHS.items, { items: [] })).items;
  const prevStatus = new Map((await store.read<SourceStatus[]>(PATHS.sources, [])).map((s) => [s.id, s]));
  const allChanges = await store.read<StoredChange[]>(PATHS.changes, []);

  // ---- 1. pull ----
  const statuses: SourceStatus[] = [];
  const nextItems: StoredItem[] = [];
  const newChanges: StoredChange[] = [];
  for (const cfg of config.sources) {
    const conn = CONNECTORS[cfg.kind];
    const prev = prevItems.filter((i) => i.sourceId === cfg.id);
    const keepPrev = () => nextItems.push(...prev);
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
      const { items } = await conn.pull(cfg, ctx);
      if (!items.length && prev.length) throw new Error('המקור החזיר יומן ריק; הנתונים הקודמים נשמרו.');
      const changes = prevStatus.get(cfg.id)?.status === 'ok' || prev.length ? diffItems(prev, items, now) : [];
      changes.forEach((c, i) =>
        newChanges.push({ ...c, id: `${now.getTime().toString(36)}-${cfg.id}-${i}`, sourceId: cfg.id, createdAt: now.toISOString() }),
      );
      const same = JSON.stringify(prev) === JSON.stringify(items.map((i) => ({ ...i, sourceId: cfg.id })));
      nextItems.push(...items.map((i) => ({ ...i, sourceId: cfg.id })));
      statuses.push({ ...base, status: 'ok', items: items.length, changedAt: same ? base.changedAt : now.toISOString() });
    } catch (e) {
      statuses.push({ ...base, status: 'error', message: (e as Error).message });
      keepPrev();
    }
  }
  nextItems.sort((a, b) => a.startsAt.localeCompare(b.startsAt) || a.uid.localeCompare(b.uid));
  // Drop anything that ended more than 30 days ago.
  const items = nextItems.filter((i) => Date.parse(i.endsAt ?? i.startsAt) > now.getTime() - 30 * DAY);
  await store.write(PATHS.items, { items });
  await store.write(PATHS.sources, statuses);
  await store.write(
    PATHS.changes,
    [...allChanges, ...newChanges].filter((c) => Date.parse(c.createdAt) > now.getTime() - 30 * DAY),
  );

  // ---- 2. route changes ----
  const byUid = new Map(items.map((i) => [i.uid, i]));
  const pushQueue: PushMessage[] = [];
  const folders: string[] = [];
  const planned: string[] = [];
  const channelsFor = (r: RouteName) => config.routes[r] ?? [];

  const pushChanges: StoredChange[] = [];
  for (const c of newChanges) {
    const route = routeFor(c);
    if (!route) continue;
    for (const ch of channelsFor(route)) {
      if (ch === 'push' && config.settings.notifyChanges) pushChanges.push(c);
      else if (ch === 'folder') {
        const item = byUid.get(c.uid);
        if (item) {
          const dir = await writeHomeworkFolder(store, item, tz, now);
          if (dir) folders.push(dir);
        }
      } else if (ch === 'calendar' || ch === 'issue') planned.push(`${ch}: ${route} · ${c.title}`);
    }
  }
  pushQueue.push(...changeMessages(pushChanges, now, tz));

  // ---- 3. reminders and digest ----
  const userState = await store.read<UserState>(PATHS.userState, {});
  const sent = await store.read<Record<string, string>>(PATHS.sent, {});
  const reminderItems: ReminderItem[] = items
    .filter((i) => Date.parse(i.startsAt) > now.getTime() - DAY && Date.parse(i.startsAt) < now.getTime() + 15 * DAY)
    .map((i) => ({ ...i, id: i.uid, done: Boolean(userState[i.uid]?.done), snoozedUntil: userState[i.uid]?.snoozedUntil ?? null }));
  const sentKeys = new Set(Object.keys(sent));
  if (channelsFor('reminder').includes('push')) pushQueue.push(...dueReminders(reminderItems, config.settings, now, sentKeys, GRACE_MIN));
  const digest = dailyDigest(reminderItems, config.settings, now, sentKeys, GRACE_MIN);
  if (digest && channelsFor('digest').includes('push')) pushQueue.push(digest);

  // ---- 4. deliver ----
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
