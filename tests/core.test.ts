import { describe, expect, it } from 'vitest';
import { expandEvents, parseIcs, zonedToUtc } from '../core/ics.ts';
import { classify, toItems, type NormalizedItem } from '../core/classify.ts';
import { diffItems } from '../core/diff.ts';
import { changeMessages, dailyDigest, DEFAULT_SETTINGS, dueReminders, type ReminderItem } from '../core/reminders.ts';
import { buildIcs, foldLine } from '../core/feed.ts';
import { formatLead } from '../core/format.ts';

const TZ = 'Asia/Jerusalem';

// Shaped like Moodle's calendar export (calendar/export_execute.php).
const MOODLE = `BEGIN:VCALENDAR\r
METHOD:PUBLISH\r
PRODID:-//Moodle Pty Ltd//NONSGML Moodle Version 2024100700//EN\r
VERSION:2.0\r
BEGIN:VEVENT\r
UID:1234@moodle.runi.ac.il\r
SUMMARY:תרגיל בית 3 is due\r
DESCRIPTION:יש להגיש קובץ PDF\\, עד חצות.\\nבהצלחה\r
CLASS:PUBLIC\r
LAST-MODIFIED:20261120T101010Z\r
DTSTAMP:20261130T080000Z\r
DTSTART:20261203T215900Z\r
DTEND:20261203T215900Z\r
CATEGORIES:מבני נתונים\r
END:VEVENT\r
BEGIN:VEVENT\r
UID:1235@moodle.runi.ac.il\r
SUMMARY:Quiz 2 opens\r
DTSTART:20261201T060000Z\r
DTEND:20261201T060000Z\r
CATEGORIES:Machine Learning\r
END:VEVENT\r
BEGIN:VEVENT\r
UID:1236@moodle.runi.ac.il\r
SUMMARY:Midterm exam closes\r
DTSTART:20261210T080000Z\r
DTEND:20261210T080000Z\r
CATEGORIES:Machine Learning\r
END:VEVENT\r
END:VCALENDAR\r
`;

// Shaped like a Google-style feed: weekly class with TZID, an exception date,
// a moved occurrence (RECURRENCE-ID), a folded line and an all-day exam.
const YEDION = `BEGIN:VCALENDAR
VERSION:2.0
BEGIN:VTIMEZONE
TZID:Asia/Jerusalem
BEGIN:STANDARD
DTSTART:19700101T000000
TZOFFSETFROM:+0300
TZOFFSETTO:+0200
END:STANDARD
END:VTIMEZONE
BEGIN:VEVENT
UID:class-ml
SUMMARY:למידת מכונה - הרצאה
LOCATION:C.110
DTSTART;TZID=Asia/Jerusalem:20261102T100000
DTEND;TZID=Asia/Jerusalem:20261102T120000
RRULE:FREQ=WEEKLY;BYDAY=MO;UNTIL=20270125T235959Z
EXDATE;TZID=Asia/Jerusalem:20261207T100000
BEGIN:VALARM
ACTION:DISPLAY
TRIGGER:-PT15M
DESCRIPTION:should be ignored
END:VALARM
END:VEVENT
BEGIN:VEVENT
UID:class-ml
RECURRENCE-ID;TZID=Asia/Jerusalem:20261214T100000
SUMMARY:למידת מכונה - הרצאה
LOCATION:L.101
DTSTART;TZID=Asia/Jerusalem:20261215T140000
DTEND;TZID=Asia/Jerusalem:20261215T160000
END:VEVENT
BEGIN:VEVENT
UID:exam-stats
SUMMARY:סטטיסטיקה - מבחן מועד א' עם כותרת ארוכה מאוד שמתקפלת על פני יותר משורה
  אחת בקובץ
DTSTART;VALUE=DATE:20270201
DTEND;VALUE=DATE:20270202
END:VEVENT
END:VCALENDAR
`;

const D = (s: string) => new Date(s);

describe('ics parsing', () => {
  it('reads Moodle events, unescapes text and keeps categories', () => {
    const evs = parseIcs(MOODLE);
    expect(evs).toHaveLength(3);
    expect(evs[0].summary).toBe('תרגיל בית 3 is due');
    expect(evs[0].description).toBe('יש להגיש קובץ PDF, עד חצות.\nבהצלחה');
    expect(evs[0].categories).toEqual(['מבני נתונים']);
    expect(evs[0].start.toISOString()).toBe('2026-12-03T21:59:00.000Z');
  });

  it('converts TZID times, ignores VALARM and unfolds lines', () => {
    const evs = parseIcs(YEDION);
    expect(evs).toHaveLength(3);
    // 10:00 Israel winter time (UTC+2)
    expect(evs[0].start.toISOString()).toBe('2026-11-02T08:00:00.000Z');
    expect(evs[0].description).toBeUndefined();
    expect(evs[2].summary).toContain('שורה אחת בקובץ');
    expect(evs[2].allDay).toBe(true);
  });

  it('handles daylight saving in Israel', () => {
    expect(zonedToUtc(2026, 7, 1, 10, 0, 0, TZ).toISOString()).toBe('2026-07-01T07:00:00.000Z');
    expect(zonedToUtc(2026, 12, 1, 10, 0, 0, TZ).toISOString()).toBe('2026-12-01T08:00:00.000Z');
  });

  it('expands weekly classes with EXDATE and moved occurrences', () => {
    const occ = expandEvents(parseIcs(YEDION), D('2026-11-30T00:00:00Z'), D('2026-12-31T00:00:00Z'));
    const classes = occ.filter((o) => o.event.uid === 'class-ml');
    expect(classes.map((o) => o.start.toISOString())).toEqual([
      '2026-11-30T08:00:00.000Z',
      // 7.12 is cancelled by EXDATE
      '2026-12-15T12:00:00.000Z', // 14.12 moved to Tuesday 15.12 14:00
      '2026-12-21T08:00:00.000Z',
      '2026-12-28T08:00:00.000Z',
    ]);
    const moved = classes[1];
    expect(moved.event.location).toBe('L.101');
    expect(moved.key).toBe('class-ml#2026-12-14T08:00:00.000Z');
  });

  it('respects COUNT and keeps the wall-clock time across DST', () => {
    const ics = `BEGIN:VCALENDAR
BEGIN:VEVENT
UID:x
SUMMARY:x
DTSTART;TZID=Asia/Jerusalem:20261019T090000
RRULE:FREQ=WEEKLY;COUNT=3
END:VEVENT
END:VCALENDAR`;
    const occ = expandEvents(parseIcs(ics), D('2026-10-01T00:00:00Z'), D('2027-01-01T00:00:00Z'));
    // Israel leaves summer time on 25.10.2026
    expect(occ.map((o) => o.start.toISOString())).toEqual([
      '2026-10-19T06:00:00.000Z',
      '2026-10-26T07:00:00.000Z',
      '2026-11-02T07:00:00.000Z',
    ]);
  });

  it('drops cancelled events', () => {
    const ics = `BEGIN:VCALENDAR
BEGIN:VEVENT
UID:c
SUMMARY:c
STATUS:CANCELLED
DTSTART:20261205T080000Z
END:VEVENT
END:VCALENDAR`;
    expect(expandEvents(parseIcs(ics), D('2026-12-01T00:00:00Z'), D('2026-12-31T00:00:00Z'))).toHaveLength(0);
  });
});

describe('classification', () => {
  it('classifies Moodle entries', () => {
    expect(classify('תרגיל בית 3 is due', 'moodle', false)).toEqual({ kind: 'deadline', title: 'תרגיל בית 3' });
    expect(classify('Quiz 2 opens', 'moodle', false).kind).toBe('event');
    expect(classify('Midterm exam closes', 'moodle', false)).toEqual({ kind: 'exam', title: 'Midterm exam' });
  });

  it('classifies Yedion entries', () => {
    expect(classify('למידת מכונה - הרצאה', 'yedion', false).kind).toBe('class');
    expect(classify("סטטיסטיקה - מבחן מועד א'", 'yedion', true).kind).toBe('exam');
    expect(classify('בוחן אמצע', 'yedion', false).kind).toBe('exam');
    expect(classify('חנוכה', 'yedion', true).kind).toBe('event');
  });

  it('builds items with stable keys', () => {
    const items = toItems(expandEvents(parseIcs(MOODLE), D('2026-11-30T00:00:00Z'), D('2027-01-01T00:00:00Z')), 'moodle');
    expect(items.map((i) => [i.uid, i.kind, i.course])).toEqual([
      ['1235@moodle.runi.ac.il', 'event', 'Machine Learning'],
      ['1234@moodle.runi.ac.il', 'deadline', 'מבני נתונים'],
      ['1236@moodle.runi.ac.il', 'exam', 'Machine Learning'],
    ]);
    expect(items[1].endsAt).toBeUndefined();
  });
});

const item = (over: Partial<NormalizedItem>): NormalizedItem => ({
  uid: 'u1',
  kind: 'class',
  title: 'הרצאה',
  startsAt: '2026-12-02T08:00:00.000Z',
  allDay: false,
  ...over,
});

describe('change detection', () => {
  const now = D('2026-11-30T10:00:00Z');

  it('finds moved, re-roomed, cancelled and new items', () => {
    const prev = [
      item({ uid: 'a', location: 'C.110' }),
      item({ uid: 'b', location: 'C.110' }),
      item({ uid: 'c' }),
      item({ uid: 'past', startsAt: '2026-11-01T08:00:00.000Z' }),
    ];
    const next = [
      item({ uid: 'a', location: 'C.110', startsAt: '2026-12-02T10:00:00.000Z' }),
      item({ uid: 'b', location: 'L.101' }),
      item({ uid: 'd', kind: 'exam', title: 'מבחן' }),
      item({ uid: 'e', kind: 'class' }),
    ];
    expect(diffItems(prev, next, now).map((c) => [c.uid, c.type])).toEqual([
      ['a', 'time_changed'],
      ['b', 'location_changed'],
      ['d', 'added'],
      ['c', 'removed'],
    ]);
  });

  it('ignores an empty feed (probably a fetch problem)', () => {
    expect(diffItems([item({})], [], now)).toEqual([]);
  });
});

describe('reminders', () => {
  const s = DEFAULT_SETTINGS; // deadlines: 3 days, 24h, 3h
  const deadline: ReminderItem = {
    ...item({ uid: 'hw3', kind: 'deadline', title: 'תרגיל בית 3', course: 'מבני נתונים', startsAt: '2026-12-03T21:59:00.000Z' }),
    id: '1',
    done: false,
  };

  it('fires each lead time once, inside the grace window', () => {
    const at24h = D('2026-12-02T22:05:00Z');
    const msgs = dueReminders([deadline], s, at24h, new Set());
    expect(msgs).toHaveLength(1);
    expect(msgs[0].title).toBe('הגשה בעוד יום');
    expect(msgs[0].body).toContain('תרגיל בית 3 · מבני נתונים');
    expect(msgs[0].body).toContain('היום 23:59'); // 00:05 Israel time on the due date
    expect(dueReminders([deadline], s, at24h, new Set(msgs[0].keys))).toHaveLength(0);
    // Too late for the 24h reminder, too early for the 3h one.
    expect(dueReminders([deadline], s, D('2026-12-03T06:00:00Z'), new Set())).toHaveLength(0);
  });

  it('sends only the closest lead when several are due', () => {
    const close: ReminderItem = { ...deadline, startsAt: '2026-12-01T12:00:00.000Z' };
    // Two lead times ten minutes apart, both inside the grace window
    const msgs = dueReminders([close], { ...s, deadlineLeads: [1440, 1430] }, D('2026-11-30T12:25:00Z'), new Set());
    expect(msgs).toHaveLength(1);
    expect(msgs[0].keys).toEqual(['r:hw3:1430', 'r:hw3:1440']);
  });

  it('skips done items and respects snooze', () => {
    const at24h = D('2026-12-02T22:05:00Z');
    expect(dueReminders([{ ...deadline, done: true }], s, at24h, new Set())).toHaveLength(0);
    const snoozed = { ...deadline, snoozedUntil: '2026-12-03T08:00:00.000Z' };
    expect(dueReminders([snoozed], s, at24h, new Set())).toHaveLength(0);
    const msgs = dueReminders([snoozed], s, D('2026-12-03T08:10:00Z'), new Set());
    expect(msgs[0].keys).toEqual(['s:hw3:2026-12-03T08:00:00.000Z']);
  });

  it('uses per-item lead times when set', () => {
    const custom: ReminderItem = { ...deadline, leads: [60] };
    expect(dueReminders([custom], s, D('2026-12-02T22:05:00Z'), new Set())).toHaveLength(0); // default 24h is replaced
    const m = dueReminders([custom], s, D('2026-12-03T20:59:30Z'), new Set());
    expect(m[0].title).toBe('הגשה בעוד שעה');
  });

  it('builds the morning digest once a day', () => {
    const items: ReminderItem[] = [
      { ...item({ uid: 'c1', startsAt: '2026-12-01T08:00:00.000Z' }), id: 'c1', done: false },
      { ...item({ uid: 'c2', startsAt: '2026-12-01T12:00:00.000Z' }), id: 'c2', done: false },
      { ...deadline },
    ];
    const at = D('2026-12-01T06:05:00Z'); // 08:05 in Israel
    const d = dailyDigest(items, s, at, new Set());
    expect(d?.body).toContain('2 שיעורים, הראשון ב-10:00');
    expect(d?.body).toContain('השבוע: 1 הגשות');
    expect(dailyDigest(items, s, at, new Set(d!.keys))).toBeNull();
    expect(dailyDigest(items, s, D('2026-12-01T05:00:00Z'), new Set())).toBeNull();
  });

  it('summarises many changes into one message', () => {
    const now = D('2026-11-30T10:00:00Z');
    const one = changeMessages([{ id: 7, uid: 'a', type: 'location_changed', kind: 'class', title: 'הרצאה', before: { startsAt: '2026-12-02T08:00:00Z', location: 'C.110' }, after: { startsAt: '2026-12-02T08:00:00Z', location: 'L.101' } }], now);
    expect(one[0].title).toBe('שיעור: שינוי חדר');
    expect(one[0].body).toContain('L.101');
    const many = changeMessages(Array.from({ length: 6 }, (_, i) => ({ id: i, uid: `${i}`, type: 'added' as const, kind: 'deadline' as const, title: 'x', after: { startsAt: '2026-12-02T08:00:00Z' } })), now);
    expect(many).toHaveLength(1);
    expect(many[0].keys).toHaveLength(6);
  });

  it('formats lead times in Hebrew', () => {
    expect([10080, 4320, 1440, 2880, 180, 120, 60, 30].map(formatLead)).toEqual([
      'בעוד שבוע', 'בעוד 3 ימים', 'בעוד יום', 'בעוד יומיים', 'בעוד 3 שעות', 'בעוד שעתיים', 'בעוד שעה', 'בעוד 30 דקות',
    ]);
  });
});

describe('ics feed output', () => {
  it('round-trips through the parser', () => {
    const items = [
      item({ uid: 'x', title: 'הרצאה, עם פסיק; ונקודה-פסיק', location: 'C.110', course: 'קורס' }),
      item({ uid: 'y', kind: 'exam', title: 'מבחן', startsAt: '2027-01-31T22:00:00.000Z', allDay: true }),
    ];
    const ics = buildIcs(items, { name: 'רייכמן', tz: TZ, now: D('2026-11-30T00:00:00Z') });
    const back = parseIcs(ics);
    expect(back[0].summary).toBe('הרצאה, עם פסיק; ונקודה-פסיק');
    expect(back[0].location).toBe('C.110');
    expect(back[1].summary).toBe('[מבחן] מבחן');
    expect(back[1].allDay).toBe(true);
    expect(back[1].start.toISOString()).toBe('2027-01-31T22:00:00.000Z');
  });

  it('folds long lines at 75 octets', () => {
    const folded = foldLine('SUMMARY:' + 'א'.repeat(100));
    for (const l of folded.split('\r\n')) expect(new TextEncoder().encode(l).length).toBeLessThanOrEqual(75);
  });
});
