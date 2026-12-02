// Realistic sample data in the exact contract shape (core/schema.ts), dated
// around `now`. Used by the app's demo mode, by tests, and by
// `node scripts/write-sample.ts <dir>` to fill a data branch by hand.
import { DEFAULT_TZ, wallClock, zonedToUtc } from './ics.ts';
import type { ItemKind } from './classify.ts';
import {
  SCHEMA_VERSION,
  courseColor,
  courseId,
  homeworkPath,
  type ChangesFile,
  type Course,
  type CoursesFile,
  type Item,
  type ItemsFile,
  type SourcesFile,
  type Update,
  type UpdatesFile,
  type UserState,
} from './schema.ts';

export interface SampleData {
  items: ItemsFile;
  courses: CoursesFile;
  updates: UpdatesFile;
  sources: SourcesFile;
  changes: ChangesFile;
  userState: UserState;
}

const COURSES = ['למידת מכונה', 'סטטיסטיקה מתקדמת', 'עיבוד שפה טבעית', 'אלגוריתמים'];

const WEEKLY: { day: number; start: string; end: string; title: string; course: string; location: string }[] = [
  { day: 0, start: '10:00', end: '12:00', title: 'למידת מכונה: הרצאה', course: COURSES[0], location: 'C.110' },
  { day: 1, start: '12:00', end: '14:00', title: 'סטטיסטיקה מתקדמת: הרצאה', course: COURSES[1], location: 'L.101' },
  { day: 2, start: '14:00', end: '15:00', title: 'למידת מכונה: תרגול', course: COURSES[0], location: 'C.214' },
  { day: 2, start: '16:00', end: '19:00', title: 'עיבוד שפה טבעית: הרצאה', course: COURSES[2], location: 'C.214' },
  { day: 3, start: '09:00', end: '11:00', title: 'אלגוריתמים: הרצאה', course: COURSES[3], location: 'A.302' },
];

export function sampleData(now: Date = new Date(), tz: string = DEFAULT_TZ): SampleData {
  const w = wallClock(now, tz);
  const at = (dayOffset: number, hhmm: string) => {
    const [h, m] = hhmm.split(':').map(Number);
    const d = new Date(Date.UTC(w.year, w.month - 1, w.day + dayOffset));
    return zonedToUtc(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate(), h, m, 0, tz).toISOString();
  };
  const ago = (hours: number) => new Date(now.getTime() - hours * 3600_000).toISOString();

  const items: Item[] = [];
  const add = (sourceId: string, kind: ItemKind, uid: string, title: string, course: string | undefined, startsAt: string, extra: Partial<Item> = {}) =>
    items.push({
      uid: `${sourceId}:${uid}`,
      sourceId,
      kind,
      title,
      course,
      courseId: course ? courseId(course) : undefined,
      startsAt,
      allDay: false,
      ...extra,
    });

  let cancelledUid: string | null = null;
  let cancelledAt = '';
  for (let off = -1; off <= 21; off++) {
    const dow = (w.weekday + off + 28) % 7;
    for (const c of WEEKLY.filter((x) => x.day === dow)) {
      const startsAt = at(off, c.start);
      const uid = `${c.title}#${startsAt}`;
      if (!cancelledUid && c.day === 3 && off > 0) {
        cancelledUid = `yedion:${uid}`;
        cancelledAt = startsAt;
        continue; // this class was cancelled
      }
      add('yedion', 'class', uid, c.title, c.course, startsAt, { endsAt: at(off, c.end), location: c.location });
    }
  }
  const hw = (uid: string, title: string, course: string, startsAt: string, extra: Partial<Item> = {}) =>
    add('moodle', 'deadline', uid, title, course, startsAt, {
      url: `https://moodle.runi.ac.il/mod/assign/view.php?id=${uid}`,
      folder: homeworkPath({ course, title }),
      ...extra,
    });
  hw('1203', 'תרגיל בית 3', COURSES[0], at(1, '23:59'), { description: 'רגרסיה לוגיסטית מאפס. להגיש מחברת אחת.' });
  hw('1207', 'תרגיל 5', COURSES[1], at(2, '12:00'));
  hw('1311', 'פרויקט אמצע: הצעת פרויקט', COURSES[2], at(6, '23:59'));
  hw('1199', 'תרגיל בית 2', COURSES[0], at(0, '08:00'));
  add('moodle', 'exam', '1400', 'בוחן אמצע', COURSES[1], at(9, '09:00'), { location: 'אולם 1' });
  add('yedion', 'event', 'hanukkah', 'חנוכה: אין לימודים', undefined, at(16, '00:00'), { allDay: true });
  items.sort((a, b) => a.startsAt.localeCompare(b.startsAt) || a.uid.localeCompare(b.uid));

  const courses: Course[] = COURSES.map((name) => ({
    id: courseId(name),
    name,
    color: courseColor(name),
    moodleUrl: 'https://moodle.runi.ac.il/course/view.php',
  }));

  const updates: Update[] = [
    { id: 'moodle-api:g1', sourceId: 'moodle-api', type: 'grade', title: 'תרגיל בית 1', courseId: courseId(COURSES[0]), at: ago(5), grade: { value: 92, max: 100 } },
    { id: 'moodle-api:a1', sourceId: 'moodle-api', type: 'announcement', title: 'השיעור ביום רביעי מבוטל', courseId: courseId(COURSES[3]), body: 'השלמה תפורסם בהמשך.', at: ago(20) },
    { id: 'piazza:p1', sourceId: 'piazza', type: 'post', title: 'הבהרה לשאלה 2 בתרגיל 3', courseId: courseId(COURSES[0]), fromStaff: true, at: ago(2), url: 'https://piazza.com/' },
    { id: 'piazza:p2', sourceId: 'piazza', type: 'post', title: 'מישהו הצליח להריץ את המחברת ב-Colab?', courseId: courseId(COURSES[0]), at: ago(8) },
    { id: 'moodle-api:f1', sourceId: 'moodle-api', type: 'file', title: 'מצגת שיעור 6.pdf', courseId: courseId(COURSES[2]), at: ago(30) },
  ];

  const createdAt = ago(1);
  const changes: ChangesFile = {
    schemaVersion: SCHEMA_VERSION,
    changes: [
      {
        id: 'c1', sourceId: 'yedion', createdAt, uid: 'yedion:room', type: 'location_changed', kind: 'class',
        title: 'סטטיסטיקה מתקדמת: הרצאה', course: COURSES[1],
        before: { startsAt: at(1, '12:00'), location: 'C.110' }, after: { startsAt: at(1, '12:00'), location: 'L.101' },
      },
      ...(cancelledUid
        ? [{ id: 'c2', sourceId: 'yedion', createdAt, uid: cancelledUid, type: 'removed' as const, kind: 'class' as const, title: 'אלגוריתמים: הרצאה', course: COURSES[3], before: { startsAt: cancelledAt } }]
        : []),
      {
        id: 'c3', sourceId: 'moodle', createdAt: ago(3), uid: 'moodle:1311', type: 'added', kind: 'deadline',
        title: 'פרויקט אמצע: הצעת פרויקט', course: COURSES[2], after: { startsAt: at(6, '23:59') },
      },
    ],
  };

  return {
    items: { schemaVersion: SCHEMA_VERSION, items },
    courses: { schemaVersion: SCHEMA_VERSION, courses },
    updates: { schemaVersion: SCHEMA_VERSION, updates },
    sources: {
      schemaVersion: SCHEMA_VERSION,
      sources: [
        { id: 'yedion', label: 'ידיעון · מערכת שעות', kind: 'yedion', status: 'ok', items: items.filter((i) => i.sourceId === 'yedion').length, changedAt: createdAt },
        { id: 'moodle', label: 'Moodle · הגשות', kind: 'moodle-ics', status: 'ok', items: items.filter((i) => i.sourceId === 'moodle').length, changedAt: ago(3) },
        { id: 'moodle-api', label: 'Moodle · API', kind: 'moodle-api', status: 'skipped', message: 'עוד לא מומש (שלב 1)', items: 0 },
        { id: 'piazza', label: 'Piazza', kind: 'piazza', status: 'skipped', message: 'עוד לא מומש (שלב 3)', items: 0 },
      ],
    },
    changes,
    userState: {
      schemaVersion: SCHEMA_VERSION,
      items: {
        'moodle:1199': { done: true },
        'moodle:1311': { leads: [10080, 2880, 1440] },
      },
      courses: {},
      seen: { 'moodle-api:f1': ago(10) },
    },
  };
}
