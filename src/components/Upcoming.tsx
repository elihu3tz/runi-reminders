import { useEffect, useMemo, useState } from 'react';
import type { ChangeEntry, Item, ItemKind } from '../data/types.ts';
import type { AppActions } from '../App.tsx';
import { formatWhen } from '../../supabase/functions/_shared/core/format.ts';
import { DAY, TZ, dayKey, dayTitle, startOfDay } from '../time.ts';
import { ItemCard } from './ItemCard.tsx';
import { Icon } from './Icon.tsx';

type Filter = 'all' | ItemKind;
const FILTERS: { id: Filter; label: string }[] = [
  { id: 'all', label: 'הכול' },
  { id: 'deadline', label: 'הגשות' },
  { id: 'exam', label: 'מבחנים' },
  { id: 'class', label: 'שיעורים' },
];

function useNow(ms = 60_000) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = window.setInterval(() => setNow(new Date()), ms);
    return () => window.clearInterval(t);
  }, [ms]);
  return now;
}

const CHANGE_TEXT: Record<ChangeEntry['type'], string> = {
  added: 'נוסף',
  time_changed: 'הוזז',
  location_changed: 'חדר חדש',
  removed: 'בוטל',
};

interface Props {
  items: Item[] | null;
  changes: ChangeEntry[];
  actions: AppActions;
  syncing: boolean;
  onSync: () => void;
  onAdd: () => void;
}

export function Upcoming({ items, changes, actions, syncing, onSync, onAdd }: Props) {
  const now = useNow();
  const [filter, setFilter] = useState<Filter>('all');
  const [showDone, setShowDone] = useState(false);

  const groups = useMemo(() => {
    if (!items) return null;
    const today = startOfDay(now).getTime();
    const classHorizon = today + 7 * DAY;
    const visible = items.filter((i) => {
      if (filter !== 'all' && i.kind !== filter) return false;
      if (i.done && !showDone) return false;
      const t = Date.parse(i.startsAt);
      const task = i.kind === 'deadline' || i.kind === 'exam';
      if (task && !i.done && t < today && t > today - 3 * DAY) return true; // overdue, recent
      if (t < today) return false;
      if (i.kind === 'class' && filter !== 'class' && t > classHorizon) return false;
      if (i.kind === 'class' && !i.done && i.endsAt && Date.parse(i.endsAt) < now.getTime()) return false; // already over today
      return true;
    });
    const map = new Map<string, { title: string; overdue?: boolean; items: Item[] }>();
    for (const i of visible) {
      const t = Date.parse(i.startsAt);
      const overdue = t < today;
      const key = overdue ? 'overdue' : dayKey(i.startsAt);
      if (!map.has(key)) {
        const d = new Date(t);
        const rel = formatWhen(d, now, TZ, true);
        map.set(key, { title: overdue ? 'עבר המועד' : rel === 'היום' || rel === 'מחר' ? `${rel} · ${dayTitle(d)}` : dayTitle(d), overdue, items: [] });
      }
      map.get(key)!.items.push(i);
    }
    return [...map.entries()].sort(([a], [b]) => (a === 'overdue' ? -1 : b === 'overdue' ? 1 : a.localeCompare(b))).map(([k, v]) => ({ key: k, ...v }));
  }, [items, filter, showDone, now]);

  const pending = items?.filter((i) => (i.kind === 'deadline' || i.kind === 'exam') && !i.done && Date.parse(i.startsAt) > now.getTime()) ?? [];
  const thisWeek = pending.filter((i) => Date.parse(i.startsAt) < now.getTime() + 7 * DAY);

  return (
    <section className="upcoming" aria-labelledby="upcoming-title">
      <header className="page-head">
        <div>
          <h1 id="upcoming-title">בקרוב</h1>
          {items && (
            <p className="muted">
              {thisWeek.length ? `${thisWeek.length} הגשות ומבחנים בשבוע הקרוב` : 'אין הגשות בשבוע הקרוב'}
            </p>
          )}
        </div>
        <div className="head-actions">
          <button className={`icon-btn ${syncing ? 'spin' : ''}`} onClick={onSync} disabled={syncing} aria-label="סנכרון עכשיו">
            <Icon name="refresh" />
          </button>
          <button className="btn primary add-btn" onClick={onAdd} aria-label="תזכורת חדשה">
            <Icon name="plus" size={18} />
            <span>חדש</span>
          </button>
        </div>
      </header>

      {changes.length > 0 && (
        <div className="changes" role="region" aria-label="שינויים אחרונים">
          <div className="changes-title">
            <Icon name="alert" size={16} /> שינויים במערכת
          </div>
          <ul>
            {changes.slice(0, 4).map((c) => (
              <li key={c.id}>
                <span className={`change-tag t-${c.type}`}>{CHANGE_TEXT[c.type]}</span>
                <span className="change-title">{c.title}</span>
                <span className="muted">
                  {c.type === 'location_changed' && `עבר לחדר ${c.after?.location ?? '?'} (היה ${c.before?.location ?? '?'})`}
                  {c.type === 'time_changed' && c.after && formatWhen(new Date(c.after.startsAt), now, TZ)}
                  {(c.type === 'removed' || c.type === 'added') && (c.before ?? c.after) && formatWhen(new Date((c.before ?? c.after)!.startsAt), now, TZ)}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="filters" role="tablist" aria-label="סינון">
        {FILTERS.map((f) => (
          <button key={f.id} role="tab" aria-selected={filter === f.id} className="chip" onClick={() => setFilter(f.id)}>
            {f.label}
          </button>
        ))}
        <label className="toggle-done">
          <input type="checkbox" checked={showDone} onChange={(e) => setShowDone(e.target.checked)} /> הצג שבוצעו
        </label>
      </div>

      {!groups && (
        <div className="skeleton-list" aria-busy="true" aria-label="טוען">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="skeleton" />
          ))}
        </div>
      )}

      {groups && groups.length === 0 && (
        <div className="empty">
          <p>אין כאן כלום כרגע.</p>
          <p className="muted">חבר את Moodle ואת הידיעון בהגדרות, או הוסף תזכורת ידנית.</p>
          <button className="btn" onClick={onAdd}>
            <Icon name="plus" size={16} /> תזכורת חדשה
          </button>
        </div>
      )}

      {groups?.map((g) => (
        <div key={g.key} className={`day-group ${g.overdue ? 'overdue' : ''}`}>
          <h2 className="day-title">{g.title}</h2>
          {g.items.map((i) => (
            <ItemCard key={i.id} item={i} actions={actions} now={now} />
          ))}
        </div>
      ))}
    </section>
  );
}
