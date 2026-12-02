import type { ItemKind, SourceKind } from '../../core/classify.ts';
import type { ReminderItem, ReminderSettings } from '../../core/reminders.ts';
import type { ChangeType } from '../../core/diff.ts';
import type { Course, SourceStatus, Update } from '../../core/schema.ts';

export type { ItemKind, SourceKind, ReminderSettings, ChangeType, Course, SourceStatus, Update };

/** An item as the app shows it: contract item + the student's own state. */
export interface Item extends ReminderItem {
  sourceId: string | null;
  courseId?: string;
  /** Homework folder in the data branch. */
  folder?: string;
}

export interface UpdateEntry extends Update {
  seen: boolean;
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

  // ---- contract v1 (core/schema.ts) ----
  listCourses(): Promise<Course[]>;
  listUpdates(): Promise<UpdateEntry[]>;
  listSourceStatus(): Promise<SourceStatus[]>;
  /** Custom reminder lead times for one item; null restores the defaults. */
  setItemLeads(id: string, leads: number[] | null): Promise<void>;
  setCourse(id: string, patch: { color?: number; muted?: boolean }): Promise<void>;
  markSeen(updateIds: string[]): Promise<void>;
}
