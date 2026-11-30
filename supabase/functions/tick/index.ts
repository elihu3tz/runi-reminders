// The heartbeat. Called every 5 minutes by pg_cron (header x-tick-secret), or by a
// signed-in user from the app ("sync now", which only touches that user's data).
//  1. Fetches each calendar source (Moodle, Yedion, ...) at most every 15 minutes,
//     stores the items and records changes (moved / re-roomed / cancelled / new).
//  2. Sends due reminders, change alerts and the morning digest by Web Push.
import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2';
import webpush from 'npm:web-push@3.6.7';
import { expandEvents, parseIcs } from '../_shared/core/ics.ts';
import { toItems, type NormalizedItem, type SourceKind } from '../_shared/core/classify.ts';
import { diffItems } from '../_shared/core/diff.ts';
import { changeMessages, dailyDigest, dueReminders, type PushMessage, type StoredChange } from '../_shared/core/reminders.ts';
import { CORS, ITEM_COLUMNS, itemToRow, json, rowToItem, rowToSettings, type ItemRow } from '../_shared/db.ts';

const SYNC_EVERY_MIN = 15;
const DAY = 86_400_000;
const env = (k: string) => Deno.env.get(k) ?? '';

interface SourceRow {
  id: string;
  user_id: string;
  kind: SourceKind;
  url: string;
  last_synced_at: string | null;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  const admin = createClient(env('SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY'), { auth: { persistSession: false } });

  let onlyUser: string | null = null;
  const secret = env('TICK_SECRET');
  if (!(secret && req.headers.get('x-tick-secret') === secret)) {
    const jwt = req.headers.get('authorization')?.replace(/^Bearer\s+/i, '');
    const { data, error } = jwt ? await admin.auth.getUser(jwt) : { data: { user: null }, error: null };
    if (error || !data.user) return json({ error: 'unauthorized' }, 401);
    onlyUser = data.user.id;
  }

  const now = new Date();
  const report = { synced: 0, syncErrors: 0, changes: 0, sent: 0 };

  // ---- 1. sync sources ----
  let q = admin.from('sources').select('id,user_id,kind,url,last_synced_at').eq('enabled', true);
  if (onlyUser) q = q.eq('user_id', onlyUser);
  const { data: sources, error: srcErr } = await q;
  if (srcErr) return json({ error: srcErr.message }, 500);

  for (const src of (sources ?? []) as SourceRow[]) {
    const fresh = src.last_synced_at && now.getTime() - Date.parse(src.last_synced_at) < SYNC_EVERY_MIN * 60_000;
    if (fresh && !onlyUser) continue;
    try {
      report.changes += await syncSource(admin, src, now);
      report.synced++;
      await admin.from('sources').update({ last_synced_at: now.toISOString(), last_error: null }).eq('id', src.id);
    } catch (e) {
      report.syncErrors++;
      await admin.from('sources').update({ last_error: String((e as Error).message ?? e).slice(0, 500) }).eq('id', src.id);
    }
  }

  // ---- 2. notify ----
  const vapidPublic = env('VAPID_PUBLIC_KEY');
  const vapidPrivate = env('VAPID_PRIVATE_KEY');
  if (vapidPublic && vapidPrivate) {
    webpush.setVapidDetails(env('VAPID_SUBJECT') || 'mailto:admin@example.com', vapidPublic, vapidPrivate);
    let uq = admin.from('push_subscriptions').select('user_id');
    if (onlyUser) uq = uq.eq('user_id', onlyUser);
    const { data: subUsers } = await uq;
    for (const userId of new Set((subUsers ?? []).map((r) => r.user_id as string))) {
      report.sent += await notifyUser(admin, userId, now);
    }
  }
  // Changes for users without a phone registered are still visible in the app.
  await admin.from('changes').update({ notified_at: now.toISOString() }).is('notified_at', null).lt('created_at', new Date(now.getTime() - DAY).toISOString());

  if (!onlyUser) await admin.rpc('prune_history');
  return json(report);
});

async function syncSource(admin: SupabaseClient, src: SourceRow, now: Date): Promise<number> {
  const res = await fetch(src.url, {
    headers: { 'user-agent': 'runi-reminders/0.1 (calendar sync)', accept: 'text/calendar, */*' },
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) throw new Error(`השרת החזיר שגיאה ${res.status}`);
  const text = await res.text();
  if (!/BEGIN:VCALENDAR/i.test(text)) throw new Error('התשובה אינה קובץ יומן. ייתכן שהקישור פג תוקף או דורש התחברות.');

  const from = new Date(now.getTime() - 7 * DAY);
  const to = new Date(now.getTime() + 180 * DAY);
  const seen = new Set<string>();
  const next: NormalizedItem[] = [];
  for (const i of toItems(expandEvents(parseIcs(text), from, to), src.kind)) {
    const uid = `${src.id}:${i.uid}`;
    if (seen.has(uid)) continue;
    seen.add(uid);
    next.push({ ...i, uid });
  }

  const { data: prevRows, error } = await admin
    .from('items')
    .select(ITEM_COLUMNS)
    .eq('source_id', src.id)
    .is('deleted_at', null)
    .gte('starts_at', from.toISOString());
  if (error) throw new Error(error.message);
  const prev = ((prevRows ?? []) as ItemRow[]).map(rowToItem);
  if (next.length === 0 && prev.length > 0) throw new Error('הקישור החזיר יומן ריק; הנתונים הקודמים נשמרו.');

  const changes = src.last_synced_at ? diffItems(prev, next, now) : [];

  const rows = next.map((i) => itemToRow(i, src.user_id, src.id));
  for (let k = 0; k < rows.length; k += 500) {
    const { error: upErr } = await admin.from('items').upsert(rows.slice(k, k + 500), { onConflict: 'user_id,uid' });
    if (upErr) throw new Error(upErr.message);
  }
  const gone = prev.filter((p) => !seen.has(p.uid)).map((p) => p.uid);
  for (let k = 0; k < gone.length; k += 200) {
    await admin.from('items').update({ deleted_at: now.toISOString() }).eq('user_id', src.user_id).in('uid', gone.slice(k, k + 200));
  }
  if (changes.length) {
    await admin.from('changes').insert(
      changes.map((c) => ({
        user_id: src.user_id,
        item_uid: c.uid,
        type: c.type,
        kind: c.kind,
        title: c.title,
        course: c.course ?? null,
        before: c.before ?? null,
        after: c.after ?? null,
      })),
    );
  }
  return changes.length;
}

async function notifyUser(admin: SupabaseClient, userId: string, now: Date): Promise<number> {
  const [{ data: subs }, { data: settingsRow }, { data: itemRows }, { data: sentRows }, { data: changeRows }] = await Promise.all([
    admin.from('push_subscriptions').select('id,endpoint,p256dh,auth').eq('user_id', userId),
    admin.from('settings').select('*').eq('user_id', userId).maybeSingle(),
    admin
      .from('items')
      .select(ITEM_COLUMNS)
      .eq('user_id', userId)
      .is('deleted_at', null)
      .gte('starts_at', new Date(now.getTime() - DAY).toISOString())
      .lte('starts_at', new Date(now.getTime() + 15 * DAY).toISOString()),
    admin.from('sent_notifications').select('key').eq('user_id', userId).gte('sent_at', new Date(now.getTime() - 30 * DAY).toISOString()),
    admin.from('changes').select('*').eq('user_id', userId).is('notified_at', null).order('created_at'),
  ]);
  if (!subs?.length) return 0;

  const settings = rowToSettings(settingsRow);
  const items = ((itemRows ?? []) as ItemRow[]).map(rowToItem);
  const sent = new Set((sentRows ?? []).map((r) => r.key as string));
  const changes: StoredChange[] = (changeRows ?? []).map((c) => ({
    id: c.id,
    uid: c.item_uid,
    type: c.type,
    kind: c.kind,
    title: c.title,
    course: c.course ?? undefined,
    before: c.before ?? undefined,
    after: c.after ?? undefined,
  }));

  const messages: PushMessage[] = [
    ...(settings.notifyChanges ? changeMessages(changes, now, settings.timezone) : []),
    ...dueReminders(items, settings, now, sent),
  ];
  const digest = dailyDigest(items, settings, now, sent);
  if (digest) messages.push(digest);

  let delivered = 0;
  for (const m of messages) {
    const payload = JSON.stringify({ title: m.title, body: m.body, tag: m.tag, url: m.url ?? env('APP_URL') ?? '/' });
    let ok = false;
    for (const s of subs) {
      try {
        await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload, { TTL: 6 * 3600, urgency: 'high' });
        ok = true;
      } catch (e) {
        const code = (e as { statusCode?: number }).statusCode;
        if (code === 404 || code === 410) await admin.from('push_subscriptions').delete().eq('id', s.id);
        else console.error('push failed', code, (e as Error).message);
      }
    }
    if (ok) {
      delivered++;
      await admin.from('sent_notifications').upsert(m.keys.map((key) => ({ user_id: userId, key })), { onConflict: 'user_id,key' });
    }
  }
  if (changes.length) {
    await admin.from('changes').update({ notified_at: now.toISOString() }).in('id', changes.map((c) => c.id));
  }
  return delivered;
}
