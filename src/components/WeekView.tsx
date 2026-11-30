import { useMemo, useState } from 'react';
import type { Item } from '../data/types.ts';
import { KIND_LABEL, formatTime } from '../../supabase/functions/_shared/core/format.ts';
import { TZ, addDays, dayKey, dayNum, shortDay, startOfWeek } from '../time.ts';
import { Icon } from './Icon.tsx';

export function WeekView({ items, compact = false }: { items: Item[] | null; compact?: boolean }) {
  const [offset, setOffset] = useState(0);
  const now = new Date();
  const weekStart = addDays(startOfWeek(now), offset * 7);

  const days = useMemo(() => {
    const list = Array.from({ length: 7 }, (_, i) => {
      const d = addDays(weekStart, i);
      return { date: d, key: dayKey(d), items: [] as Item[] };
    });
    const byKey = new Map(list.map((d) => [d.key, d]));
    for (const i of items ?? []) byKey.get(dayKey(i.startsAt))?.items.push(i);
    // Saturday only when something is on it.
    return list.filter((d, idx) => idx < 6 || d.items.length > 0);
  }, [items, weekStart.getTime()]); // eslint-disable-line react-hooks/exhaustive-deps

  const todayKey = dayKey(now);
  const end = addDays(weekStart, 5);
  const label = offset === 0 ? 'השבוע' : offset === 1 ? 'שבוע הבא' : offset === -1 ? 'שבוע שעבר' : `${dayNum(weekStart)}–${dayNum(end)}`;

  return (
    <section className={`week ${compact ? 'compact' : ''}`} aria-label="תצוגה שבועית">
      <header className="page-head">
        <div>
          {compact ? <h2 className="side-title">{label}</h2> : <h1>{label}</h1>}
          <p className="muted" dir="rtl">
            {dayNum(weekStart)}–{dayNum(end)}
          </p>
        </div>
        <div className="week-nav">
          <button className="icon-btn" onClick={() => setOffset((o) => o - 1)} aria-label="שבוע קודם">
            <Icon name="chevronRight" />
          </button>
          {offset !== 0 && (
            <button className="chip" onClick={() => setOffset(0)}>
              היום
            </button>
          )}
          <button className="icon-btn" onClick={() => setOffset((o) => o + 1)} aria-label="שבוע הבא">
            <Icon name="chevronLeft" />
          </button>
        </div>
      </header>

      <div className="week-grid" style={{ ['--cols' as string]: days.length }}>
        {days.map((d) => (
          <div key={d.key} className={`week-day ${d.key === todayKey ? 'today' : ''}`}>
            <div className="week-day-head">
              <span>{shortDay(d.date)}</span>
              <span className="num">{dayNum(d.date)}</span>
            </div>
            <div className="week-items">
            {d.items.length === 0 && <div className="week-empty">—</div>}
            {d.items.map((i) => (
              <div key={i.id} className={`week-item kind-${i.kind} ${i.done ? 'is-done' : ''}`} title={`${KIND_LABEL[i.kind]}: ${i.title}`}>
                <span className="wi-time" dir="ltr">
                  {i.allDay ? 'כל היום' : formatTime(new Date(i.startsAt), TZ)}
                </span>
                <span className="wi-title">{i.title}</span>
                {i.location && <span className="wi-loc">{i.location}</span>}
              </div>
            ))}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}
