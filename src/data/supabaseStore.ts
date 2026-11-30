import type { SupabaseClient } from '@supabase/supabase-js';
import { DEFAULT_SETTINGS } from '../../supabase/functions/_shared/core/reminders.ts';
import type { ChangeEntry, Item, NewItem, ReminderSettings, Source, Store } from './types.ts';

const ITEM_COLUMNS = 'id,uid,source_id,kind,title,course,location,description,url,starts_at,ends_at,all_day,done,snoozed_until';

// Rows come back untyped from PostgREST.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any>;

function toItem(r: Row): Item {
  return {
    id: r.id,
    uid: r.uid,
    sourceId: r.source_id,
    kind: r.kind,
    title: r.title,
    course: r.course ?? undefined,
    location: r.location ?? undefined,
    description: r.description ?? undefined,
    url: r.url ?? undefined,
    startsAt: new Date(r.starts_at).toISOString(),
    endsAt: r.ends_at ? new Date(r.ends_at).toISOString() : undefined,
    allDay: r.all_day,
    done: r.done,
    snoozedUntil: r.snoozed_until,
  };
}

function check<T>(res: { data: T; error: { message: string } | null }): T {
  if (res.error) throw new Error(res.error.message);
  return res.data;
}

export function createSupabaseStore(sb: SupabaseClient, supabaseUrl: string): Store {
  return {
    mode: 'live',

    async listItems(fromIso, toIso) {
      const rows = check(
        await sb.from('items').select(ITEM_COLUMNS).is('deleted_at', null).gte('starts_at', fromIso).lte('starts_at', toIso).order('starts_at'),
      );
      return (rows ?? []).map(toItem);
    },

    async updateItem(id, patch) {
      const row: Row = {};
      if (patch.done !== undefined) row.done = patch.done;
      if (patch.snoozedUntil !== undefined) row.snoozed_until = patch.snoozedUntil;
      check(await sb.from('items').update(row).eq('id', id));
    },

    async addItem(i: NewItem) {
      check(
        await sb.from('items').insert({
          uid: `manual:${crypto.randomUUID()}`,
          kind: i.kind,
          title: i.title,
          course: i.course || null,
          location: i.location || null,
          starts_at: i.startsAt,
          all_day: i.allDay,
        }),
      );
    },

    async deleteItem(id) {
      check(await sb.from('items').delete().eq('id', id));
    },

    async listSources() {
      const rows = check(await sb.from('sources').select('*').order('created_at'));
      return (rows ?? []).map(
        (r: Row): Source => ({
          id: r.id,
          kind: r.kind,
          label: r.label,
          url: r.url,
          enabled: r.enabled,
          lastSyncedAt: r.last_synced_at,
          lastError: r.last_error,
        }),
      );
    },

    async addSource(s) {
      check(await sb.from('sources').insert(s));
    },

    async deleteSource(id) {
      check(await sb.from('sources').delete().eq('id', id));
    },

    async syncNow() {
      const { data, error } = await sb.functions.invoke('tick', { method: 'POST' });
      if (error) throw new Error(error.message);
      const r = data as { synced: number; syncErrors: number; changes: number };
      return r.syncErrors ? `סונכרנו ${r.synced} מקורות, ${r.syncErrors} נכשלו` : `סונכרנו ${r.synced} מקורות`;
    },

    async getSettings() {
      const r = check(await sb.from('settings').select('*').maybeSingle()) as Row | null;
      if (!r) return DEFAULT_SETTINGS;
      return {
        deadlineLeads: r.deadline_leads,
        examLeads: r.exam_leads,
        classLeads: r.class_leads,
        digestTime: r.digest_time,
        timezone: r.timezone,
        notifyChanges: r.notify_changes,
      };
    },

    async saveSettings(s: ReminderSettings) {
      const { data } = await sb.auth.getUser();
      check(
        await sb.from('settings').upsert({
          user_id: data.user?.id,
          deadline_leads: s.deadlineLeads,
          exam_leads: s.examLeads,
          class_leads: s.classLeads,
          digest_time: s.digestTime,
          timezone: s.timezone,
          notify_changes: s.notifyChanges,
          updated_at: new Date().toISOString(),
        }),
      );
    },

    async recentChanges() {
      const since = new Date(Date.now() - 7 * 86_400_000).toISOString();
      const rows = check(await sb.from('changes').select('*').gte('created_at', since).order('created_at', { ascending: false }).limit(20));
      return (rows ?? []).map(
        (r: Row): ChangeEntry => ({
          id: String(r.id),
          type: r.type,
          kind: r.kind,
          title: r.title,
          course: r.course ?? undefined,
          before: r.before ?? undefined,
          after: r.after ?? undefined,
          createdAt: r.created_at,
        }),
      );
    },

    async feedUrl() {
      let row = check(await sb.from('calendar_feeds').select('token').maybeSingle()) as Row | null;
      if (!row) row = check(await sb.from('calendar_feeds').insert({}).select('token').single()) as Row;
      return `${supabaseUrl}/functions/v1/feed?token=${row.token}`;
    },

    async savePushSubscription(sub, label) {
      check(
        await sb.from('push_subscriptions').upsert(
          { endpoint: sub.endpoint, p256dh: sub.keys?.p256dh, auth: sub.keys?.auth, device_label: label },
          { onConflict: 'endpoint' },
        ),
      );
    },

    async removePushSubscription(endpoint) {
      check(await sb.from('push_subscriptions').delete().eq('endpoint', endpoint));
    },
  };
}
