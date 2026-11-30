// Demo mode: sample data kept in this browser, so the app can be tried before
// Supabase is connected. Nothing leaves the device.
import { DEFAULT_SETTINGS } from '../../supabase/functions/_shared/core/reminders.ts';
import { DEFAULT_TZ, wallClock, zonedToUtc } from '../../supabase/functions/_shared/core/ics.ts';
import type { ChangeEntry, Item, ItemKind, ReminderSettings, Source, Store } from './types.ts';

const KEY = 'runi-demo-v1';

interface DemoState {
  items: Item[];
  sources: Source[];
  settings: ReminderSettings;
  changes: ChangeEntry[];
}

function at(dayOffset: number, hhmm: string): string {
  const w = wallClock(new Date(), DEFAULT_TZ);
  const [h, m] = hhmm.split(':').map(Number);
  const d = new Date(Date.UTC(w.year, w.month - 1, w.day + dayOffset));
  return zonedToUtc(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate(), h, m, 0, DEFAULT_TZ).toISOString();
}

const WEEKLY: { day: number; start: string; end: string; title: string; course: string; location: string }[] = [
  { day: 0, start: '10:00', end: '12:00', title: 'למידת מכונה: הרצאה', course: 'למידת מכונה', location: 'C.110' },
  { day: 1, start: '12:00', end: '14:00', title: 'סטטיסטיקה מתקדמת: הרצאה', course: 'סטטיסטיקה מתקדמת', location: 'L.101' },
  { day: 2, start: '14:00', end: '15:00', title: 'למידת מכונה: תרגול', course: 'למידת מכונה', location: 'C.214' },
  { day: 2, start: '16:00', end: '19:00', title: 'עיבוד שפה טבעית: הרצאה', course: 'עיבוד שפה טבעית', location: 'C.214' },
  { day: 3, start: '09:00', end: '11:00', title: 'אלגוריתמים: הרצאה', course: 'אלגוריתמים', location: 'A.302' },
];

function seed(): DemoState {
  const items: Item[] = [];
  const add = (kind: ItemKind, title: string, course: string, startsAt: string, extra: Partial<Item> = {}) =>
    items.push({ id: crypto.randomUUID(), uid: `demo:${items.length}`, sourceId: 'demo', kind, title, course, startsAt, allDay: false, done: false, ...extra });

  const todayDow = wallClock(new Date(), DEFAULT_TZ).weekday;
  let cancelled: { title: string; course: string; startsAt: string } | null = null;
  for (let off = -1; off <= 21; off++) {
    const dow = (todayDow + off + 7 * 4) % 7;
    for (const c of WEEKLY.filter((x) => x.day === dow)) {
      const startsAt = at(off, c.start);
      if (!cancelled && c.day === 3 && off > 0) {
        cancelled = { title: c.title, course: c.course, startsAt };
        continue; // this one was cancelled
      }
      add('class', c.title, c.course, startsAt, { endsAt: at(off, c.end), location: c.location });
    }
  }
  add('deadline', 'תרגיל בית 3', 'למידת מכונה', at(1, '23:59'), { url: 'https://moodle.runi.ac.il/' });
  add('deadline', 'תרגיל 5', 'סטטיסטיקה מתקדמת', at(2, '12:00'));
  add('deadline', 'פרויקט אמצע: הצעת פרויקט', 'עיבוד שפה טבעית', at(6, '23:59'));
  add('deadline', 'תרגיל בית 2', 'למידת מכונה', at(0, '08:00'), { done: true });
  add('exam', 'בוחן אמצע', 'סטטיסטיקה מתקדמת', at(9, '09:00'), { location: 'אולם 1' });
  add('event', 'חנוכה: אין לימודים', '', at(16, '00:00'), { allDay: true, course: undefined });

  const now = new Date().toISOString();
  const changes: ChangeEntry[] = [
    {
      id: 'c1',
      type: 'location_changed',
      kind: 'class',
      title: 'סטטיסטיקה מתקדמת: הרצאה',
      before: { startsAt: at(1, '12:00'), location: 'C.110' },
      after: { startsAt: at(1, '12:00'), location: 'L.101' },
      createdAt: now,
    },
  ];
  if (cancelled) changes.push({ id: 'c2', type: 'removed', kind: 'class', title: cancelled.title, before: { startsAt: cancelled.startsAt }, createdAt: now });

  return {
    items: items.sort((a, b) => a.startsAt.localeCompare(b.startsAt)),
    sources: [
      { id: 'demo-y', kind: 'yedion', label: 'ידיעון: מערכת שעות', url: 'https://yedion.runi.ac.il/…', enabled: true, lastSyncedAt: now, lastError: null },
      { id: 'demo-m', kind: 'moodle', label: 'Moodle: הגשות', url: 'https://moodle.runi.ac.il/…', enabled: true, lastSyncedAt: now, lastError: null },
    ],
    settings: DEFAULT_SETTINGS,
    changes,
  };
}

function load(): DemoState {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const s = JSON.parse(raw) as DemoState & { seededOn?: string };
      // Re-seed daily so the sample dates stay around "now".
      if (s.seededOn === new Date().toDateString()) return s;
    }
  } catch {
    /* storage unavailable: fall through to fresh data */
  }
  return seed();
}

export function createDemoStore(): Store {
  const state = load();
  const save = () => {
    try {
      localStorage.setItem(KEY, JSON.stringify({ ...state, seededOn: new Date().toDateString() }));
    } catch {
      /* ignore */
    }
  };
  const pause = () => new Promise((r) => setTimeout(r, 250));

  return {
    mode: 'demo',
    async listItems(fromIso, toIso) {
      return state.items.filter((i) => i.startsAt >= fromIso && i.startsAt <= toIso).map((i) => ({ ...i }));
    },
    async updateItem(id, patch) {
      const i = state.items.find((x) => x.id === id);
      if (i) Object.assign(i, patch);
      save();
    },
    async addItem(n) {
      state.items.push({ id: crypto.randomUUID(), uid: `manual:${Date.now()}`, sourceId: null, done: false, ...n });
      state.items.sort((a, b) => a.startsAt.localeCompare(b.startsAt));
      save();
    },
    async deleteItem(id) {
      state.items = state.items.filter((i) => i.id !== id);
      save();
    },
    async listSources() {
      return state.sources.map((s) => ({ ...s }));
    },
    async addSource(s) {
      state.sources.push({ id: crypto.randomUUID(), enabled: true, lastSyncedAt: null, lastError: 'במצב הדגמה אין סנכרון אמיתי', ...s });
      save();
    },
    async deleteSource(id) {
      state.sources = state.sources.filter((s) => s.id !== id);
      save();
    },
    async syncNow() {
      await pause();
      for (const s of state.sources) if (!s.lastError) s.lastSyncedAt = new Date().toISOString();
      save();
      return 'מצב הדגמה: הנתונים לדוגמה';
    },
    async getSettings() {
      return { ...state.settings };
    },
    async saveSettings(s) {
      state.settings = s;
      save();
    },
    async recentChanges() {
      return state.changes;
    },
    async feedUrl() {
      return null;
    },
    async savePushSubscription() {},
    async removePushSubscription() {},
  };
}
