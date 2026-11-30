import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { ItemKind, NewItem } from '../data/types.ts';
import { zonedToUtc } from '../../supabase/functions/_shared/core/ics.ts';
import { TZ, addDays, dayKey } from '../time.ts';

export function AddItemDialog({ onClose, onSave }: { onClose: () => void; onSave: (n: NewItem) => Promise<void> }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [kind, setKind] = useState<ItemKind>('deadline');
  const [title, setTitle] = useState('');
  const [course, setCourse] = useState('');
  const [date, setDate] = useState(dayKey(addDays(new Date(), 1)));
  const [time, setTime] = useState('23:59');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    ref.current?.showModal();
  }, []);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const [y, m, d] = date.split('-').map(Number);
    const [h, mi] = (time || '00:00').split(':').map(Number);
    setBusy(true);
    setError(null);
    try {
      await onSave({
        kind,
        title: title.trim(),
        course: course.trim() || undefined,
        startsAt: zonedToUtc(y, m, d, h, mi, 0, TZ).toISOString(),
        allDay: false,
      });
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <dialog ref={ref} className="dialog" onClose={onClose} onClick={(e) => e.target === ref.current && ref.current?.close()}>
      <form onSubmit={submit}>
        <h2>תזכורת חדשה</h2>
        <div className="seg" role="radiogroup" aria-label="סוג">
          {(['deadline', 'exam', 'event'] as ItemKind[]).map((k) => (
            <label key={k} className={kind === k ? 'on' : ''}>
              <input type="radio" name="kind" value={k} checked={kind === k} onChange={() => setKind(k)} />
              {k === 'deadline' ? 'הגשה' : k === 'exam' ? 'מבחן' : 'אחר'}
            </label>
          ))}
        </div>
        <label htmlFor="t">מה</label>
        <input id="t" required value={title} onChange={(e) => setTitle(e.target.value)} placeholder="למשל: תרגיל בית 4" autoFocus />
        <label htmlFor="c">קורס (לא חובה)</label>
        <input id="c" value={course} onChange={(e) => setCourse(e.target.value)} />
        <div className="row">
          <div>
            <label htmlFor="d">תאריך</label>
            <input id="d" type="date" required value={date} onChange={(e) => setDate(e.target.value)} />
          </div>
          <div>
            <label htmlFor="h">שעה</label>
            <input id="h" type="time" required value={time} onChange={(e) => setTime(e.target.value)} />
          </div>
        </div>
        {error && <p className="error">{error}</p>}
        <div className="dialog-actions">
          <button type="button" className="btn ghost" onClick={() => ref.current?.close()}>
            ביטול
          </button>
          <button className="btn primary" disabled={busy}>
            {busy ? 'שומר…' : 'שמירה'}
          </button>
        </div>
      </form>
    </dialog>
  );
}
