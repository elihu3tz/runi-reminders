// Personal calendar feed: GET /functions/v1/feed?token=<secret>
// Merges everything (Yedion timetable, Moodle deadlines, manual items) into one
// ICS that Outlook, Google Calendar or the iPhone calendar can subscribe to.
import { createClient } from 'npm:@supabase/supabase-js@2';
import { buildIcs } from '../_shared/core/feed.ts';
import { CORS, ITEM_COLUMNS, rowToItem, rowToSettings, type ItemRow } from '../_shared/db.ts';

const DAY = 86_400_000;

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  const token = new URL(req.url).searchParams.get('token') ?? '';
  if (!/^[a-f0-9]{48}$/.test(token)) return new Response('not found', { status: 404 });

  const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
  const { data: feed } = await admin.from('calendar_feeds').select('user_id').eq('token', token).maybeSingle();
  if (!feed) return new Response('not found', { status: 404 });

  const now = Date.now();
  const [{ data: rows }, { data: settingsRow }] = await Promise.all([
    admin
      .from('items')
      .select(ITEM_COLUMNS)
      .eq('user_id', feed.user_id)
      .is('deleted_at', null)
      .neq('kind', 'event')
      .gte('starts_at', new Date(now - 30 * DAY).toISOString())
      .lte('starts_at', new Date(now + 180 * DAY).toISOString())
      .order('starts_at'),
    admin.from('settings').select('*').eq('user_id', feed.user_id).maybeSingle(),
  ]);
  const tz = rowToSettings(settingsRow).timezone;
  const items = ((rows ?? []) as ItemRow[]).map(rowToItem);
  const ics = buildIcs(items, { name: 'רייכמן: לימודים', tz });
  return new Response(ics, {
    headers: { ...CORS, 'content-type': 'text/calendar; charset=utf-8', 'cache-control': 'public, max-age=900' },
  });
});
