import { useState } from 'react';
import type { Item } from '../data/types.ts';
import type { AppActions } from '../App.tsx';
import { KIND_LABEL, formatTime, formatWhen } from '../../supabase/functions/_shared/core/format.ts';
import { TZ, addDays, atLocal, countdown } from '../time.ts';
import { Icon } from './Icon.tsx';

export function ItemCard({ item, actions, now }: { item: Item; actions: AppActions; now: Date }) {
  const [menu, setMenu] = useState(false);
  const start = new Date(item.startsAt);
  const task = item.kind === 'deadline' || item.kind === 'exam';
  const soon = task && !item.done && start.getTime() - now.getTime() < 86_400_000 && start > now;
  const snoozed = item.snoozedUntil && new Date(item.snoozedUntil) > now;

  const time = item.allDay ? 'כל היום' : formatTime(start, TZ);
  const until = !item.allDay && item.endsAt && item.kind === 'class' ? formatTime(new Date(item.endsAt), TZ) : null;

  const snoozeTo = (d: Date | null) => {
    setMenu(false);
    actions.snooze(item, d);
  };

  return (
    <article className={`card kind-${item.kind} ${item.done ? 'is-done' : ''} ${soon ? 'is-soon' : ''}`}>
      <div className="card-time">
        <span>{time}</span>
        {until && <span className="until">עד {until}</span>}
      </div>
      <div className="card-body">
        <div className="card-title">
          <span className={`badge kind-${item.kind}`}>{KIND_LABEL[item.kind]}</span>
          {item.url ? (
            <a href={item.url} target="_blank" rel="noreferrer">
              {item.title}
            </a>
          ) : (
            <span>{item.title}</span>
          )}
        </div>
        <div className="card-meta">
          {item.course && !item.title.includes(item.course) && <span>{item.course}</span>}
          {item.location && (
            <span className="loc">
              <Icon name="pin" size={14} />
              {item.location}
            </span>
          )}
          {task && !item.done && <span className={soon ? 'countdown hot' : 'countdown'}>{countdown(start, now)}</span>}
          {snoozed && (
            <span className="snoozed">
              <Icon name="clock" size={14} /> נדחה ל{formatWhen(new Date(item.snoozedUntil!), now, TZ)}
            </span>
          )}
        </div>
        {menu && (
          <div className="snooze-menu" role="group" aria-label="דחיית תזכורת">
            <button className="chip" onClick={() => snoozeTo(new Date(now.getTime() + 3600_000))}>בעוד שעה</button>
            <button className="chip" onClick={() => snoozeTo(new Date(now.getTime() + 3 * 3600_000))}>בעוד 3 שעות</button>
            <button className="chip" onClick={() => snoozeTo(atLocal(addDays(now, 1), 9))}>מחר ב-9:00</button>
            {snoozed && <button className="chip" onClick={() => snoozeTo(null)}>ביטול דחייה</button>}
            {item.sourceId === null && (
              <button className="chip danger" onClick={() => actions.remove(item)}>
                <Icon name="trash" size={14} /> מחיקה
              </button>
            )}
          </div>
        )}
      </div>
      <div className="card-actions">
        {start > now && !item.done && (
          <button className={`icon-btn ${menu ? 'active' : ''}`} onClick={() => setMenu((m) => !m)} aria-label="דחייה" aria-expanded={menu}>
            <Icon name="clock" />
          </button>
        )}
        {task && (
          <button
            className={`check ${item.done ? 'on' : ''}`}
            onClick={() => actions.toggleDone(item)}
            aria-pressed={item.done}
            aria-label={item.done ? 'סמן כלא בוצע' : 'סמן כבוצע'}
          >
            <Icon name="check" size={16} />
          </button>
        )}
      </div>
    </article>
  );
}
