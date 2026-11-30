import { useCallback, useEffect, useState } from 'react';
import type { ChangeEntry, Item, Store } from './data/types.ts';
import { Upcoming } from './components/Upcoming.tsx';
import { WeekView } from './components/WeekView.tsx';
import { Settings } from './components/Settings.tsx';
import { AddItemDialog } from './components/AddItemDialog.tsx';
import { Icon } from './components/Icon.tsx';

type Tab = 'upcoming' | 'week' | 'settings';
const DAY = 86_400_000;

function initialTab(): Tab {
  const h = location.hash.replace('#', '');
  return h === 'week' || h === 'settings' ? h : 'upcoming';
}

export interface AppActions {
  toggleDone(item: Item): void;
  snooze(item: Item, until: Date | null): void;
  remove(item: Item): void;
}

export function App({ store, vapidKey, email, onSignOut }: { store: Store; vapidKey?: string; email?: string; onSignOut?: () => void }) {
  const [tab, setTab] = useState<Tab>(initialTab);
  const [items, setItems] = useState<Item[] | null>(null);
  const [changes, setChanges] = useState<ChangeEntry[]>([]);
  const [toast, setToast] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [syncing, setSyncing] = useState(false);

  const notify = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast((t) => (t === msg ? null : t)), 3200);
  }, []);

  const reload = useCallback(async () => {
    try {
      const now = Date.now();
      const [list, ch] = await Promise.all([
        store.listItems(new Date(now - 35 * DAY).toISOString(), new Date(now + 120 * DAY).toISOString()),
        store.recentChanges(),
      ]);
      setItems(list);
      setChanges(ch);
    } catch (e) {
      setItems((cur) => cur ?? []);
      notify(`שגיאה בטעינה: ${(e as Error).message}`);
    }
  }, [store, notify]);

  useEffect(() => {
    reload();
    const onVisible = () => document.visibilityState === 'visible' && reload();
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [reload]);

  useEffect(() => {
    history.replaceState(null, '', tab === 'upcoming' ? location.pathname + location.search : `#${tab}`);
  }, [tab]);

  // Optimistic updates: change the screen first, roll back if the server refuses.
  const patch = useCallback(
    async (item: Item, change: Partial<Item>, save: () => Promise<void>, okMsg?: string) => {
      setItems((list) => list?.map((i) => (i.id === item.id ? { ...i, ...change } : i)) ?? list);
      try {
        await save();
        if (okMsg) notify(okMsg);
      } catch (e) {
        setItems((list) => list?.map((i) => (i.id === item.id ? item : i)) ?? list);
        notify(`לא נשמר: ${(e as Error).message}`);
      }
    },
    [notify],
  );

  const actions: AppActions = {
    toggleDone: (item) => patch(item, { done: !item.done }, () => store.updateItem(item.id, { done: !item.done }), item.done ? undefined : 'סומן כבוצע'),
    snooze: (item, until) => {
      const iso = until ? until.toISOString() : null;
      patch(item, { snoozedUntil: iso }, () => store.updateItem(item.id, { snoozedUntil: iso }), until ? 'התזכורת נדחתה' : 'הדחייה בוטלה');
    },
    remove: async (item) => {
      setItems((list) => list?.filter((i) => i.id !== item.id) ?? list);
      try {
        await store.deleteItem(item.id);
        notify('נמחק');
      } catch (e) {
        notify(`לא נמחק: ${(e as Error).message}`);
        reload();
      }
    },
  };

  const syncNow = async () => {
    setSyncing(true);
    try {
      notify(await store.syncNow());
      await reload();
    } catch (e) {
      notify(`הסנכרון נכשל: ${(e as Error).message}`);
    } finally {
      setSyncing(false);
    }
  };

  const nav: { id: Tab; label: string; icon: Parameters<typeof Icon>[0]['name']; className?: string }[] = [
    { id: 'upcoming', label: 'בקרוב', icon: 'list' },
    { id: 'week', label: 'שבוע', icon: 'calendar', className: 'mobile-only' },
    { id: 'settings', label: 'הגדרות', icon: 'settings' },
  ];

  return (
    <div className="app">
      <nav className="nav" aria-label="ניווט ראשי">
        <div className="brand">
          <img src="./icons/icon.svg" alt="" width="32" height="32" />
          <span>תזכורות רייכמן</span>
        </div>
        {nav.map((n) => (
          <button
            key={n.id}
            className={`nav-item ${n.className ?? ''}`}
            aria-current={tab === n.id ? 'page' : undefined}
            onClick={() => setTab(n.id)}
          >
            <Icon name={n.icon} />
            <span>{n.label}</span>
          </button>
        ))}
        {store.mode === 'demo' && <p className="demo-note">מצב הדגמה: נתונים לדוגמה</p>}
      </nav>

      <main className="main">
        {tab === 'upcoming' && (
          <div className="home">
            <Upcoming items={items} changes={changes} actions={actions} syncing={syncing} onSync={syncNow} onAdd={() => setAdding(true)} />
            <aside className="desktop-only home-week">
              <WeekView items={items} compact />
            </aside>
          </div>
        )}
        {tab === 'week' && <WeekView items={items} />}
        {tab === 'settings' && (
          <Settings store={store} vapidKey={vapidKey} email={email} onSignOut={onSignOut} notify={notify} onSync={syncNow} syncing={syncing} />
        )}
      </main>

      {adding && (
        <AddItemDialog
          onClose={() => setAdding(false)}
          onSave={async (n) => {
            await store.addItem(n);
            setAdding(false);
            notify('נוסף');
            reload();
          }}
        />
      )}
      <div className={`toast ${toast ? 'show' : ''}`} role="status" aria-live="polite">
        {toast}
      </div>
    </div>
  );
}
