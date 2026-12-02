// Delivery channels named in config/routes.yml.
import * as webpush from 'web-push';
import type { PushMessage } from '../core/reminders.ts';
import { formatWhen } from '../core/format.ts';
import type { DataStore, PushSubscriptionRecord, StoredItem } from './store.ts';
import { PATHS } from './store.ts';

export type Channel = 'push' | 'calendar' | 'folder' | 'issue' | 'log';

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

export function homeworkPath(item: Pick<StoredItem, 'course' | 'title'>): string {
  return `courses/${slug(item.course || 'כללי')}/${slug(item.title)}`;
}

/** Creates courses/<course>/<assignment>/README.md once. Never overwrites: the student's work lives there. */
export async function writeHomeworkFolder(store: DataStore, item: StoredItem, tz: string, now: Date): Promise<string | null> {
  const dir = homeworkPath(item);
  const due = formatWhen(new Date(item.startsAt), now, tz, item.allDay);
  const lines = [
    `# ${item.title}`,
    '',
    `- **קורס:** ${item.course ?? '—'}`,
    `- **הגשה:** ${due} (${item.startsAt})`,
    item.url ? `- **ב-Moodle:** ${item.url}` : null,
    '',
    item.description ? `## מהמטלה\n\n${item.description}\n` : null,
    '## הפתרון שלי',
    '',
    'שמור כאן את קבצי הפתרון. מחברת `.ipynb` בתיקייה הזו נפתחת ב-Colab מ-GitHub.',
    '',
    `<!-- runi:uid=${item.uid} -->`,
    '',
  ].filter((l): l is string => l !== null);
  const created = await store.writeText(`${dir}/README.md`, lines.join('\n'), { overwrite: false });
  return created ? dir : null;
}

export interface PushOutcome {
  delivered: PushMessage[];
  dryRun: boolean;
  removedSubscriptions: number;
}

/**
 * Sends Web Push to every registered device. Without VAPID keys or devices it is a
 * dry run: the messages go to the run summary, and nothing is marked as sent.
 */
export async function sendPush(
  store: DataStore,
  messages: PushMessage[],
  env: Record<string, string | undefined>,
  appUrl: string | undefined,
): Promise<PushOutcome> {
  const subs = await store.read<PushSubscriptionRecord[]>(PATHS.subscriptions, []);
  const pub = env.VAPID_PUBLIC_KEY;
  const priv = env.VAPID_PRIVATE_KEY;
  if (!messages.length) return { delivered: [], dryRun: false, removedSubscriptions: 0 };
  if (!pub || !priv || !subs.length) return { delivered: [], dryRun: true, removedSubscriptions: 0 };

  webpush.setVapidDetails(env.VAPID_SUBJECT || 'mailto:noreply@example.com', pub, priv);
  const dead = new Set<string>();
  const delivered: PushMessage[] = [];
  for (const m of messages) {
    const payload = JSON.stringify({ title: m.title, body: m.body, tag: m.tag, url: m.url ?? appUrl ?? './' });
    let ok = false;
    for (const s of subs) {
      if (dead.has(s.endpoint)) continue;
      try {
        await webpush.sendNotification(s, payload, { TTL: 6 * 3600, urgency: 'high' });
        ok = true;
      } catch (e) {
        const code = (e as { statusCode?: number }).statusCode;
        if (code === 404 || code === 410) dead.add(s.endpoint);
      }
    }
    if (ok) delivered.push(m);
  }
  if (dead.size) await store.write(PATHS.subscriptions, subs.filter((s) => !dead.has(s.endpoint)));
  return { delivered, dryRun: false, removedSubscriptions: dead.size };
}
