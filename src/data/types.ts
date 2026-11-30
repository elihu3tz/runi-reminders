import type { ItemKind, SourceKind } from '../../supabase/functions/_shared/core/classify.ts';
import type { ReminderItem, ReminderSettings } from '../../supabase/functions/_shared/core/reminders.ts';
import type { ChangeType } from '../../supabase/functions/_shared/core/diff.ts';

export type { ItemKind, SourceKind, ReminderSettings, ChangeType };

export interface Item extends ReminderItem {
  sourceId: string | null;
}

export interface Source {
  id: string;
  kind: SourceKind;
  label: string;
  url: string;
  enabled: boolean;
  lastSyncedAt: string | null;
  lastError: string | null;
}

export interface ChangeEntry {
  id: string;
  type: ChangeType;
  kind: ItemKind;
  title: string;
  course?: string;
  before?: { startsAt: string; location?: string };
  after?: { startsAt: string; location?: string };
  createdAt: string;
}

export interface NewItem {
  kind: ItemKind;
  title: string;
  course?: string;
  location?: string;
  startsAt: string;
  allDay: boolean;
}

export interface Store {
  mode: 'demo' | 'live';
  listItems(fromIso: string, toIso: string): Promise<Item[]>;
  updateItem(id: string, patch: { done?: boolean; snoozedUntil?: string | null }): Promise<void>;
  addItem(input: NewItem): Promise<void>;
  deleteItem(id: string): Promise<void>;
  listSources(): Promise<Source[]>;
  addSource(input: { kind: SourceKind; label: string; url: string }): Promise<void>;
  deleteSource(id: string): Promise<void>;
  syncNow(): Promise<string>;
  getSettings(): Promise<ReminderSettings>;
  saveSettings(s: ReminderSettings): Promise<void>;
  recentChanges(): Promise<ChangeEntry[]>;
  feedUrl(): Promise<string | null>;
  savePushSubscription(sub: PushSubscriptionJSON, label: string): Promise<void>;
  removePushSubscription(endpoint: string): Promise<void>;
}
