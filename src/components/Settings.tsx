import { useEffect, useState, type FormEvent } from 'react';
import type { ReminderSettings, Source, SourceKind, Store } from '../data/types.ts';
import { leadLabel, formatWhen } from '../../supabase/functions/_shared/core/format.ts';
import { TZ } from '../time.ts';
import { deviceLabel, disablePush, enablePush, isIos, pushState, testNotification, type PushState } from '../push.ts';
import { Icon } from './Icon.tsx';

const LEAD_PRESETS = [10080, 4320, 2880, 1440, 360, 180, 60, 30, 15];

const SOURCE_KINDS: { id: SourceKind; label: string; help: string }[] = [
  {
    id: 'yedion',
    label: 'ידיעון: מערכת שעות ומבחנים',
    help: 'הקישור שהידיעון נותן לסנכרון המערכת עם יומן Google או אנדרואיד. מעתיקים אותו במלואו (מתחיל ב-https://yedion.runi.ac.il).',
  },
  {
    id: 'moodle',
    label: 'Moodle: הגשות ובחנים',
    help: 'ב-Moodle: יומן ← ייצוא יומן ← "כל האירועים" + "ימים אחרונים ובאים" ← קבלת כתובת יומן. מעתיקים את הכתובת.',
  },
  { id: 'other', label: 'יומן אחר (ICS)', help: 'כל קישור ליומן בפורמט ICS / iCal.' },
];

interface Props {
  store: Store;
  vapidKey?: string;
  email?: string;
  onSignOut?: () => void;
  notify: (m: string) => void;
  onSync: () => void;
  syncing: boolean;
}

export function Settings({ store, vapidKey, email, onSignOut, notify, onSync, syncing }: Props) {
  const [settings, setSettings] = useState<ReminderSettings | null>(null);
  const [sources, setSources] = useState<Source[] | null>(null);
  const [push, setPush] = useState<PushState | null>(null);
  const [feed, setFeed] = useState<string | null | undefined>(undefined);

  useEffect(() => {
    store.getSettings().then(setSettings).catch((e) => notify(e.message));
    store.listSources().then(setSources).catch((e) => notify(e.message));
    pushState().then(setPush);
    if (store.mode === 'live') store.feedUrl().then(setFeed).catch(() => setFeed(null));
    else setFeed(null);
  }, [store, notify]);

  const save = async (next: ReminderSettings) => {
    const prev = settings;
    setSettings(next);
    try {
      await store.saveSettings(next);
    } catch (e) {
      setSettings(prev);
      notify(`לא נשמר: ${(e as Error).message}`);
    }
  };

  const toggleLead = (field: 'deadlineLeads' | 'examLeads' | 'classLeads', lead: number) => {
    if (!settings) return;
    const cur = settings[field];
    const next = cur.includes(lead) ? cur.filter((l) => l !== lead) : [...cur, lead].sort((a, b) => b - a);
    save({ ...settings, [field]: next });
  };

  const turnOnPush = async () => {
    try {
      const sub = await enablePush(vapidKey);
      if (sub) await store.savePushSubscription(sub.toJSON(), deviceLabel());
      const st = await pushState();
      setPush(st);
      if (st === 'on' || (store.mode === 'demo' && Notification.permission === 'granted')) {
        await testNotification();
        notify('ההתראות הופעלו במכשיר הזה');
      } else if (Notification.permission === 'denied') notify('ההרשאה נחסמה. אפשר לשנות בהגדרות המכשיר.');
    } catch (e) {
      notify(`לא הצלחנו להפעיל התראות: ${(e as Error).message}`);
    }
  };

  const turnOffPush = async () => {
    const endpoint = await disablePush();
    if (endpoint) await store.removePushSubscription(endpoint).catch(() => undefined);
    setPush(await pushState());
    notify('ההתראות כובו במכשיר הזה');
  };

  return (
    <section className="settings">
      <header className="page-head">
        <h1>הגדרות</h1>
      </header>

      {store.mode === 'demo' && (
        <div className="note">
          <strong>מצב הדגמה.</strong> הנתונים כאן לדוגמה ונשמרים רק בדפדפן הזה. אחרי חיבור לשרת (Supabase), יופיעו כאן הנתונים האמיתיים מ-Moodle ומהידיעון. ההוראות נמצאות בקובץ README.
        </div>
      )}

      {/* ---------- notifications ---------- */}
      <div className="panel">
        <h2>
          <Icon name="bell" size={18} /> התראות במכשיר הזה
        </h2>
        {push === 'needs-install' && (
          <div className="install">
            <p>באייפון, התראות עובדות רק מהאפליקציה שבמסך הבית:</p>
            <ol>
              <li>
                בספארי לוחצים על <Icon name="share" size={16} /> שיתוף
              </li>
              <li>בוחרים "הוספה למסך הבית"</li>
              <li>פותחים את "תזכורות" מהאייקון וחוזרים לכאן</li>
            </ol>
          </div>
        )}
        {push === 'unsupported' && <p className="muted">הדפדפן הזה לא תומך בהתראות. נסה Safari באייפון (iOS 16.4+), או Edge/Chrome במחשב.</p>}
        {push === 'denied' && (
          <p className="muted">
            ההתראות חסומות. {isIos() ? 'הגדרות ← התראות ← תזכורות ← אפשר.' : 'לחץ על סמל המנעול ליד הכתובת ← התראות ← אפשר.'}
          </p>
        )}
        {push === 'off' && (
          <button className="btn primary" onClick={turnOnPush}>
            הפעלת התראות
          </button>
        )}
        {push === 'on' && (
          <div className="row-actions">
            <span className="ok">✓ פעיל</span>
            <button className="btn" onClick={() => testNotification()}>
              התראת בדיקה
            </button>
            <button className="btn ghost" onClick={turnOffPush}>
              כיבוי
            </button>
          </div>
        )}
        <p className="muted small">כל מכשיר שבו מפעילים התראות (אייפון, מחשב Windows) מקבל את אותן תזכורות.</p>
      </div>

      {/* ---------- reminder timing ---------- */}
      <div className="panel">
        <h2>
          <Icon name="clock" size={18} /> מתי להזכיר
        </h2>
        {!settings ? (
          <div className="skeleton" />
        ) : (
          <>
            {(
              [
                ['deadlineLeads', 'הגשות'],
                ['examLeads', 'מבחנים'],
                ['classLeads', 'שיעורים'],
              ] as const
            ).map(([field, label]) => (
              <div className="lead-row" key={field}>
                <div className="lead-label">{label}</div>
                <div className="chips">
                  {LEAD_PRESETS.map((l) => (
                    <button key={l} className="chip" aria-pressed={settings[field].includes(l)} onClick={() => toggleLead(field, l)}>
                      {leadLabel(l)} לפני
                    </button>
                  ))}
                </div>
              </div>
            ))}
            <label className="switch-row">
              <input
                type="checkbox"
                checked={settings.digestTime !== null}
                onChange={(e) => save({ ...settings, digestTime: e.target.checked ? '08:00' : null })}
              />
              <span>סיכום יומי בבוקר</span>
              {settings.digestTime !== null && (
                <input
                  type="time"
                  value={settings.digestTime}
                  onChange={(e) => e.target.value && save({ ...settings, digestTime: e.target.value })}
                  aria-label="שעת הסיכום"
                />
              )}
            </label>
            <label className="switch-row">
              <input type="checkbox" checked={settings.notifyChanges} onChange={(e) => save({ ...settings, notifyChanges: e.target.checked })} />
              <span>התראה על שינויים: ביטול שיעור, שינוי חדר או שעה, מטלה חדשה</span>
            </label>
          </>
        )}
      </div>

      {/* ---------- sources ---------- */}
      <div className="panel">
        <h2>
          <Icon name="link" size={18} /> מקורות
        </h2>
        {!sources ? (
          <div className="skeleton" />
        ) : (
          <ul className="sources">
            {sources.length === 0 && <li className="muted">עוד לא חוברו מקורות.</li>}
            {sources.map((s) => (
              <li key={s.id}>
                <div>
                  <div className="src-label">{s.label}</div>
                  <div className={`small ${s.lastError ? 'error' : 'muted'}`}>
                    {s.lastError ? s.lastError : s.lastSyncedAt ? `עודכן ${formatWhen(new Date(s.lastSyncedAt), new Date(), TZ)}` : 'ממתין לסנכרון ראשון'}
                  </div>
                </div>
                <button
                  className="icon-btn"
                  aria-label={`הסרת ${s.label}`}
                  onClick={async () => {
                    if (!confirm(`להסיר את "${s.label}"? כל הפריטים שלו יימחקו מהאפליקציה.`)) return;
                    await store.deleteSource(s.id);
                    setSources(await store.listSources());
                  }}
                >
                  <Icon name="trash" size={18} />
                </button>
              </li>
            ))}
          </ul>
        )}
        <AddSource
          onAdd={async (s) => {
            await store.addSource(s);
            setSources(await store.listSources());
            notify('המקור נוסף. מסנכרן…');
            onSync();
          }}
        />
        <button className="btn ghost" onClick={onSync} disabled={syncing}>
          <Icon name="refresh" size={16} /> {syncing ? 'מסנכרן…' : 'סנכרון עכשיו'}
        </button>
      </div>

      {/* ---------- calendar feed ---------- */}
      <div className="panel">
        <h2>
          <Icon name="calendar" size={18} /> יומן מאוחד ל-Outlook, Google או אייפון
        </h2>
        {feed === undefined && <div className="skeleton" />}
        {feed === null && <p className="muted">זמין אחרי חיבור לשרת. כאן יופיע קישור אחד שמאחד מערכת שעות, הגשות ומבחנים.</p>}
        {feed && (
          <>
            <div className="copy-row">
              <input readOnly value={feed} dir="ltr" onFocus={(e) => e.target.select()} aria-label="קישור ליומן" />
              <button
                className="btn"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(feed);
                    notify('הקישור הועתק');
                  } catch {
                    notify('לא הצלחנו להעתיק. סמן והעתק ידנית.');
                  }
                }}
              >
                העתקה
              </button>
            </div>
            <details>
              <summary>איך מוסיפים</summary>
              <ul className="small">
                <li>
                  <strong>Outlook:</strong> הוספת יומן ← "הירשם מהאינטרנט" ← מדביקים.
                </li>
                <li>
                  <strong>Google:</strong> יומנים אחרים ← + ← "מכתובת URL". Google מתעדכן לאט (עד יום).
                </li>
                <li>
                  <strong>אייפון:</strong> הגדרות ← יומן ← חשבונות ← הוספת חשבון ← אחר ← הוספת יומן מנוי.
                </li>
              </ul>
              <p className="small muted">הקישור אישי. מי שמחזיק בו רואה את המערכת שלך.</p>
            </details>
          </>
        )}
      </div>

      {email && (
        <div className="panel">
          <h2>חשבון</h2>
          <p className="muted" dir="ltr">
            {email}
          </p>
          <button className="btn ghost" onClick={onSignOut}>
            התנתקות
          </button>
        </div>
      )}
    </section>
  );
}

function AddSource({ onAdd }: { onAdd: (s: { kind: SourceKind; label: string; url: string }) => Promise<void> }) {
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<SourceKind>('yedion');
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const meta = SOURCE_KINDS.find((k) => k.id === kind)!;

  async function submit(e: FormEvent) {
    e.preventDefault();
    let clean = url.trim().replace(/^webcals?:\/\//i, 'https://');
    // A copied link sometimes carries "user@" in front of the host; it is not needed.
    clean = clean.replace(/^https:\/\/[^/@]+@/i, 'https://');
    if (!/^https:\/\//i.test(clean)) {
      setError('הקישור צריך להתחיל ב-https://');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await onAdd({ kind, label: meta.label.split(':')[0] + (kind === 'yedion' ? ': מערכת שעות' : kind === 'moodle' ? ': הגשות' : ''), url: clean });
      setUrl('');
      setOpen(false);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (!open)
    return (
      <button className="btn" onClick={() => setOpen(true)}>
        <Icon name="plus" size={16} /> הוספת מקור
      </button>
    );

  return (
    <form className="add-source" onSubmit={submit}>
      <label htmlFor="sk">סוג</label>
      <select id="sk" value={kind} onChange={(e) => setKind(e.target.value as SourceKind)}>
        {SOURCE_KINDS.map((k) => (
          <option key={k.id} value={k.id}>
            {k.label}
          </option>
        ))}
      </select>
      <p className="small muted">{meta.help}</p>
      <label htmlFor="su">קישור</label>
      <input id="su" type="url" dir="ltr" required autoComplete="off" spellCheck={false} value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://…" />
      <p className="small muted">הקישור אישי ונשמר רק בחשבון שלך בשרת.</p>
      {error && <p className="error">{error}</p>}
      <div className="row-actions">
        <button className="btn primary" disabled={busy}>
          {busy ? 'מוסיף…' : 'הוספה'}
        </button>
        <button type="button" className="btn ghost" onClick={() => setOpen(false)}>
          ביטול
        </button>
      </div>
    </form>
  );
}
