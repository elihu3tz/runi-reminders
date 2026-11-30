// Row <-> core-type mapping shared by the Edge Functions.
import type { ItemKind, NormalizedItem } from './core/classify.ts';
import { DEFAULT_SETTINGS, type ReminderItem, type ReminderSettings } from './core/reminders.ts';

export interface ItemRow {
  id: string;
  uid: string;
  kind: ItemKind;
  title: string;
  course: string | null;
  location: string | null;
  description: string | null;
  url: string | null;
  starts_at: string;
  ends_at: string | null;
  all_day: boolean;
  done: boolean;
  snoozed_until: string | null;
}

export const ITEM_COLUMNS = 'id,uid,kind,title,course,location,description,url,starts_at,ends_at,all_day,done,snoozed_until';

export function rowToItem(r: ItemRow): ReminderItem {
  return {
    id: r.id,
    uid: r.uid,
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
    snoozedUntil: r.snoozed_until ? new Date(r.snoozed_until).toISOString() : null,
  };
}

export function itemToRow(i: NormalizedItem, userId: string, sourceId: string | null) {
  return {
    user_id: userId,
    source_id: sourceId,
    uid: i.uid,
    kind: i.kind,
    title: i.title,
    course: i.course ?? null,
    location: i.location ?? null,
    description: i.description ?? null,
    url: i.url ?? null,
    starts_at: i.startsAt,
    ends_at: i.endsAt ?? null,
    all_day: i.allDay,
    deleted_at: null,
    updated_at: new Date().toISOString(),
  };
}

export interface SettingsRow {
  deadline_leads: number[];
  exam_leads: number[];
  class_leads: number[];
  digest_time: string | null;
  timezone: string;
  notify_changes: boolean;
}

export function rowToSettings(r: SettingsRow | null): ReminderSettings {
  if (!r) return DEFAULT_SETTINGS;
  return {
    deadlineLeads: r.deadline_leads,
    examLeads: r.exam_leads,
    classLeads: r.class_leads,
    digestTime: r.digest_time,
    timezone: r.timezone,
    notifyChanges: r.notify_changes,
  };
}

export const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'authorization, x-client-info, apikey, content-type',
  'access-control-allow-methods': 'GET, POST, OPTIONS',
};

export function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...CORS, 'content-type': 'application/json' } });
}
