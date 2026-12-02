// Demo mode: the same contract-shaped sample data the tests use (core/sample.ts),
// kept in this browser. Nothing leaves the device.
import { DEFAULT_SETTINGS } from '../../core/reminders.ts';
import { sampleData, type SampleData } from '../../core/sample.ts';
import type { Course, SourceStatus } from '../../core/schema.ts';
import type { ChangeEntry, Item, ReminderSettings, Source, Store, UpdateEntry } from './types.ts';

const KEY = 'runi-demo-v2';

interface DemoState {
  data: SampleData;
  manual: Item[];
  settings: ReminderSettings;
  seededOn: string;
}

function fresh(): DemoState {
  return { data: sampleData(), manual: [], settings: DEFAULT_SETTINGS, seededOn: new Date().toDateString() };
}

function load(): DemoState {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const s = JSON.parse(raw) as DemoState;
      // Re-seed daily so the sample dates stay around "now"; keep the student's own state.
      if (s.seededOn === new Date().toDateString()) return s;
      const next = fresh();
      next.settings = s.settings;
      next.data.userState = { ...next.data.userState, courses: s.data.userState.courses };
      return next;
    }
  } catch {
    /* storage unavailable */
  }
  return fresh();
}

export function createDemoStore(): Store {
  const state = load();
  const save = () => {
    try {
      localStorage.setItem(KEY, JSON.stringify(state));
    } catch {
      /* ignore */
    }
  };
  const us = () => state.data.userState;
  const itemState = (uid: string) => (us().items[uid] ??= {});
  const toApp = (i: SampleData['items']['items'][number]): Item => {
    const st = us().items[i.uid] ?? {};
    return { ...i, id: i.uid, done: Boolean(st.done), snoozedUntil: st.snoozedUntil ?? null, leads: st.leads };
  };
  const all = () => [...state.data.items.items.map(toApp), ...state.manual].sort((a, b) => a.startsAt.localeCompare(b.startsAt));
  const sourceAsLegacy = (s: SourceStatus): Source => ({
    id: s.id,
    kind: s.kind === 'yedion' ? 'yedion' : s.kind.startsWith('moodle') ? 'moodle' : 'other',
    label: s.label,
    url: '',
    enabled: s.status !== 'skipped',
    lastSyncedAt: s.changedAt ?? null,
    lastError: s.status === 'ok' ? null : (s.message ?? null),
  });

  return {
    mode: 'demo',
    async listItems(fromIso, toIso) {
      return all().filter((i) => i.startsAt >= fromIso && i.startsAt <= toIso);
    },
    async updateItem(id, patch) {
      const manual = state.manual.find((m) => m.id === id);
      if (manual) Object.assign(manual, patch);
      else Object.assign(itemState(id), patch);
      save();
    },
    async addItem(n) {
      const uid = `manual:${Date.now()}`;
      state.manual.push({ id: uid, uid, sourceId: null, done: false, ...n });
      save();
    },
    async deleteItem(id) {
      state.manual = state.manual.filter((i) => i.id !== id);
      save();
    },
    async listSources() {
      return state.data.sources.sources.map(sourceAsLegacy);
    },
    async addSource() {
      throw new Error('במצב הדגמה אין מקורות אמיתיים. מקורות מוגדרים כ-secrets ב-GitHub.');
    },
    async deleteSource() {},
    async syncNow() {
      await new Promise((r) => setTimeout(r, 250));
      return 'מצב הדגמה: הנתונים לדוגמה';
    },
    async getSettings() {
      return { ...state.settings };
    },
    async saveSettings(s) {
      state.settings = s;
      save();
    },
    async recentChanges(): Promise<ChangeEntry[]> {
      return [...state.data.changes.changes].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    },
    async feedUrl() {
      return null;
    },
    async savePushSubscription() {},
    async removePushSubscription() {},

    async listCourses(): Promise<Course[]> {
      return state.data.courses.courses.map((c) => ({ ...c, color: us().courses[c.id]?.color ?? c.color }));
    },
    async listUpdates(): Promise<UpdateEntry[]> {
      return state.data.updates.updates.map((u) => ({ ...u, seen: Boolean(us().seen[u.id]) }));
    },
    async listSourceStatus() {
      return state.data.sources.sources;
    },
    async setItemLeads(id, leads) {
      if (leads) itemState(id).leads = leads;
      else delete itemState(id).leads;
      save();
    },
    async setCourse(id, patch) {
      us().courses[id] = { ...us().courses[id], ...patch };
      save();
    },
    async markSeen(ids) {
      const t = new Date().toISOString();
      for (const id of ids) us().seen[id] = t;
      save();
    },
  };
}
