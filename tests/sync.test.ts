import { describe, expect, it } from 'vitest';
import { mkdir, mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runSync, routeFor, type SyncConfig } from '../sync/sync.ts';
import { DEFAULT_SETTINGS } from '../core/reminders.ts';
import { slug } from '../sync/channels.ts';
import { DATA_FILES, validate, type ItemsFile } from '../core/schema.ts';
import { sampleData } from '../core/sample.ts';
import type { Connector } from '../connectors/types.ts';

const yedion = (room: string) => `BEGIN:VCALENDAR
BEGIN:VEVENT
UID:ml-lecture
SUMMARY:למידת מכונה - הרצאה
LOCATION:${room}
DTSTART;TZID=Asia/Jerusalem:20261130T100000
DTEND;TZID=Asia/Jerusalem:20261130T120000
RRULE:FREQ=WEEKLY;BYDAY=MO;COUNT=10
END:VEVENT
END:VCALENDAR`;

const moodle = (withHw4: boolean) => `BEGIN:VCALENDAR
BEGIN:VEVENT
UID:101@moodle
SUMMARY:תרגיל בית 3 is due
DTSTART:20261203T215900Z
CATEGORIES:למידת מכונה
URL:https://moodle.runi.ac.il/mod/assign/view.php?id=101
END:VEVENT
${withHw4 ? `BEGIN:VEVENT
UID:102@moodle
SUMMARY:תרגיל בית 4 is due
DESCRIPTION:להגיש מחברת אחת
DTSTART:20261210T215900Z
CATEGORIES:למידת מכונה
END:VEVENT
` : ''}END:VCALENDAR`;

const config: SyncConfig = {
  sources: [
    { id: 'yedion', kind: 'yedion', label: 'ידיעון', secret: 'YEDION_ICS_URL' },
    { id: 'moodle', kind: 'moodle-ics', label: 'Moodle', secret: 'MOODLE_ICS_URL' },
    { id: 'piazza', kind: 'piazza', label: 'Piazza', secret: 'PIAZZA_PASSWORD' },
  ],
  routes: {
    homework_new: ['folder', 'push', 'calendar'],
    class_changed: ['push'],
    deadline_changed: ['push'],
    reminder: ['push'],
    digest: ['push'],
  },
  settings: DEFAULT_SETTINGS,
};

const env = { YEDION_ICS_URL: 'https://yedion.example/feed', MOODLE_ICS_URL: 'https://moodle.example/feed', PIAZZA_PASSWORD: 'x' };

function fetcher(feeds: Record<string, string | Error>) {
  return async (url: string) => {
    const f = feeds[url];
    if (f instanceof Error) throw f;
    if (f === undefined) throw new Error('unknown url');
    return f;
  };
}

describe('sync pipeline', () => {
  it('stores, detects changes, routes them and sends reminders', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'runi-'));
    const t0 = new Date('2026-11-30T12:00:00Z');

    // First run: everything is new, so nothing is reported as a change.
    const r1 = await runSync({
      dataDir: dir,
      config,
      env,
      now: t0,
      fetchText: fetcher({ [env.YEDION_ICS_URL]: yedion('C.110'), [env.MOODLE_ICS_URL]: moodle(false) }),
    });
    expect(r1.sources.map((s) => [s.id, s.status])).toEqual([
      ['yedion', 'ok'],
      ['moodle', 'ok'],
      ['piazza', 'skipped'],
    ]);
    expect(r1.changes).toHaveLength(0);
    const stored = JSON.parse(await readFile(join(dir, 'data/items.json'), 'utf8'));
    expect(stored.items.length).toBeGreaterThan(5);
    expect(stored.items.every((i: { uid: string }) => /^(yedion|moodle):/.test(i.uid))).toBe(true);

    // Second run: a room changed and a new homework appeared.
    const t1 = new Date('2026-12-01T12:00:00Z');
    const r2 = await runSync({
      dataDir: dir,
      config,
      env,
      now: t1,
      fetchText: fetcher({ [env.YEDION_ICS_URL]: yedion('L.101'), [env.MOODLE_ICS_URL]: moodle(true) }),
    });
    const kinds = r2.changes.map((c) => `${c.type}:${c.kind}`);
    expect(kinds).toContain('added:deadline');
    expect(kinds.filter((k) => k === 'location_changed:class').length).toBeGreaterThan(0);
    expect(r2.folders).toEqual([`courses/${slug('למידת מכונה')}/${slug('תרגיל בית 4')}`]);
    const readme = await readFile(join(dir, r2.folders[0], 'README.md'), 'utf8');
    expect(readme).toContain('# תרגיל בית 4');
    expect(readme).toContain('להגיש מחברת אחת');
    // No VAPID keys: messages are reported, not sent.
    expect(r2.pushed).toHaveLength(0);
    expect(r2.pending.length).toBeGreaterThan(0);
    expect(r2.planned.some((p) => p.startsWith('calendar: homework_new'))).toBe(true);
    expect(r2.summary).toContain('Piazza');

    // Third run, 3 hours before HW3 is due: a reminder is pending; nothing else changed.
    const t2 = new Date('2026-12-03T18:59:00Z');
    const before = await readFile(join(dir, 'data/sources.json'), 'utf8');
    const r3 = await runSync({
      dataDir: dir,
      config,
      env,
      now: t2,
      fetchText: fetcher({ [env.YEDION_ICS_URL]: yedion('L.101'), [env.MOODLE_ICS_URL]: moodle(true) }),
    });
    expect(r3.changes).toHaveLength(0);
    expect(r3.pending.map((m) => m.title)).toContain('הגשה בעוד 3 שעות');
    expect(await readFile(join(dir, 'data/sources.json'), 'utf8')).toBe(before); // no empty commit
  });

  it('keeps the last good data when a source fails or is not configured', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'runi-'));
    const now = new Date('2026-11-30T12:00:00Z');
    await runSync({ dataDir: dir, config, env, now, fetchText: fetcher({ [env.YEDION_ICS_URL]: yedion('C.110'), [env.MOODLE_ICS_URL]: moodle(false) }) });
    const r = await runSync({
      dataDir: dir,
      config,
      env: { YEDION_ICS_URL: env.YEDION_ICS_URL },
      now,
      fetchText: fetcher({ [env.YEDION_ICS_URL]: new Error('השרת החזיר 500') }),
    });
    expect(r.sources.map((s) => [s.id, s.status])).toEqual([
      ['yedion', 'error'],
      ['moodle', 'skipped'],
      ['piazza', 'skipped'],
    ]);
    expect(r.sources[0].message).toBe('השרת החזיר 500');
    expect(r.sources[1].message).toContain('MOODLE_ICS_URL');
    const stored = JSON.parse(await readFile(join(dir, 'data/items.json'), 'utf8'));
    expect(stored.items.some((i: { sourceId: string }) => i.sourceId === 'yedion')).toBe(true);
    expect(stored.items.some((i: { sourceId: string }) => i.sourceId === 'moodle')).toBe(true);
    // HW3 got its folder on the first (good) run; the failed run added nothing.
    expect((await readdir(dir)).sort()).toEqual(['courses', 'data']);
    expect(await readdir(join(dir, 'courses', slug('למידת מכונה')))).toEqual([slug('תרגיל בית 3')]);
  });

  it('rejects a link that does not return a calendar', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'runi-'));
    const r = await runSync({
      dataDir: dir,
      config: { ...config, sources: [config.sources[0]] },
      env,
      fetchText: fetcher({ [env.YEDION_ICS_URL]: '<html>login</html>' }),
    });
    expect(r.sources[0].status).toBe('error');
    expect(r.sources[0].message).toContain('אינה קובץ יומן');
  });

  it('maps changes to routes', () => {
    const base = { uid: 'u', title: 't' };
    expect(routeFor({ ...base, type: 'added', kind: 'deadline' })).toBe('homework_new');
    expect(routeFor({ ...base, type: 'added', kind: 'exam' })).toBe('exam_new');
    expect(routeFor({ ...base, type: 'time_changed', kind: 'deadline' })).toBe('deadline_changed');
    expect(routeFor({ ...base, type: 'removed', kind: 'class' })).toBe('class_changed');
  });

  it('makes folder names safe on every OS', () => {
    expect(slug('תרגיל 3: חלק א/ב?')).toBe('תרגיל-3-חלק-א-ב');
  });
});


describe('data contract v1', () => {
  it('migrates legacy sync data and respects legacy item state', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'runi-'));
    const feeds = fetcher({ [env.YEDION_ICS_URL]: yedion('C.110'), [env.MOODLE_ICS_URL]: moodle(false) });
    const options = { dataDir: dir, config, env, fetchText: feeds };
    const first = await runSync({ ...options, now: new Date('2026-11-30T12:00:00Z') });
    const items = (JSON.parse(await readFile(join(dir, DATA_FILES.items), 'utf8')) as ItemsFile).items;
    const homework = items.find((i) => i.sourceId === 'moodle')!;
    const legacyChanges = [{ id: 'old', sourceId: 'moodle', uid: homework.uid, title: homework.title, kind: 'deadline', type: 'added', createdAt: '2026-11-30T12:00:00Z' }];
    await writeFile(join(dir, DATA_FILES.items), JSON.stringify({ items }));
    await writeFile(join(dir, DATA_FILES.sources), JSON.stringify(first.sources));
    await writeFile(join(dir, DATA_FILES.changes), JSON.stringify(legacyChanges));
    await writeFile(join(dir, DATA_FILES.userState), JSON.stringify({ [homework.uid]: { done: true } }));

    const report = await runSync({ ...options, now: new Date('2026-12-03T18:59:00Z') });
    expect(report.changes).toEqual([]);
    expect(report.sources[0].changedAt).toBe(first.sources[0].changedAt);
    expect(report.pending.map((m) => m.title)).not.toContain('הגשה בעוד 3 שעות');
    expect(JSON.parse(await readFile(join(dir, DATA_FILES.changes), 'utf8')).changes).toEqual(legacyChanges);
    expect(JSON.parse(await readFile(join(dir, DATA_FILES.userState), 'utf8'))).toEqual({
      schemaVersion: 1, items: { [homework.uid]: { done: true } }, courses: {}, seen: {},
    });
    for (const f of ['items', 'courses', 'updates', 'sources', 'changes', 'userState'] as const) {
      expect(validate(f, JSON.parse(await readFile(join(dir, DATA_FILES[f]), 'utf8'))), f).toEqual([]);
    }

    const second = await runSync({ ...options, now: new Date('2026-12-03T18:59:00Z') });
    expect(second.changes).toEqual([]);
    expect(second.pending.map((m) => m.title)).not.toContain('הגשה בעוד 3 שעות');
  });

  it('migrates legacy source and change arrays from the data branch', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'runi-'));
    await mkdir(join(dir, 'data'));
    const changedAt = '2026-11-30T12:00:00.000Z';
    await writeFile(
      join(dir, DATA_FILES.sources),
      JSON.stringify([{ id: 'yedion', label: 'ידיעון', kind: 'yedion', status: 'ok', items: 0, changedAt }]),
    );
    await writeFile(join(dir, DATA_FILES.changes), '[]');

    const r = await runSync({
      dataDir: dir,
      config: { ...config, sources: [config.sources[0]] },
      env: {},
      now: new Date('2026-12-01T12:00:00Z'),
    });

    expect(r.sources[0]).toMatchObject({ status: 'skipped', changedAt });
    const changes = JSON.parse(await readFile(join(dir, DATA_FILES.changes), 'utf8'));
    expect(changes).toEqual({ schemaVersion: 1, changes: [] });
  });

  it('sample data matches the contract', () => {
    const d = sampleData(new Date('2026-12-02T08:00:00Z'));
    for (const [file, data] of [
      ['items', d.items],
      ['courses', d.courses],
      ['updates', d.updates],
      ['sources', d.sources],
      ['changes', d.changes],
      ['userState', d.userState],
    ] as const) expect(validate(file, data), file).toEqual([]);
    // Every item's course exists, and folders follow the sync's naming.
    const ids = new Set(d.courses.courses.map((c) => c.id));
    expect(d.items.items.filter((i) => i.courseId && !ids.has(i.courseId))).toEqual([]);
    expect(d.items.items.find((i) => i.title === 'תרגיל בית 3')?.folder).toBe(`courses/${slug('למידת מכונה')}/${slug('תרגיל בית 3')}`);
  });

  it('flags bad or too-new data instead of crashing', () => {
    expect(validate('items', { schemaVersion: 99, items: [] })[0]).toContain('newer');
    expect(validate('items', { schemaVersion: 1, items: [{ uid: 'x', kind: 'party', title: 't', startsAt: 'never' }] })).toEqual([
      'items[0]: kind "party"',
      'items[0]: startsAt',
    ]);
    expect(validate('userState', { schemaVersion: 1, items: {}, courses: [] })).toEqual(['userState: "courses" should be an object', 'userState: "seen" should be an object']);
  });

  it('sync writes contract files with courses, updates and user choices applied', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'runi-'));
    const now = new Date('2026-11-30T12:00:00Z');
    let announce = false;
    const fakeApi: Connector = {
      kind: 'moodle-api',
      sourceKind: 'moodle',
      missing: () => null,
      pull: async () => ({
        items: [],
        updates: [
          { uid: 'g1', type: 'grade', title: 'תרגיל בית 1', course: 'למידת מכונה', at: '2026-11-30T10:00:00Z', grade: { value: 92, max: 100 } },
          ...(announce
            ? [
                { uid: 'a1', type: 'announcement' as const, title: 'השיעור בוטל', course: 'אלגוריתמים', at: '2026-11-30T12:30:00Z' },
                { uid: 'a2', type: 'announcement' as const, title: 'שעות קבלה הוזזו', course: 'למידת מכונה', at: '2026-11-30T12:40:00Z' },
              ]
            : []),
        ],
      }),
    };
    const cfg: SyncConfig = {
      ...config,
      sources: [...config.sources.slice(0, 2), { id: 'moodle-api', kind: 'moodle-api', label: 'API' }],
      routes: { ...config.routes, grade: ['push'], announcement: ['push'] },
    };
    const feeds = fetcher({ [env.YEDION_ICS_URL]: yedion('C.110'), [env.MOODLE_ICS_URL]: moodle(true) });
    const first = await runSync({ dataDir: dir, config: cfg, env, now, fetchText: feeds, connectors: { 'moodle-api': fakeApi } });
    expect(first.pending.some((m) => m.title.startsWith('ציון'))).toBe(false); // first pull: recorded, not announced

    for (const f of ['items', 'courses', 'updates', 'sources', 'changes'] as const) {
      const data = JSON.parse(await readFile(join(dir, DATA_FILES[f]), 'utf8'));
      expect(validate(f, data), f).toEqual([]);
    }
    const courses = JSON.parse(await readFile(join(dir, DATA_FILES.courses), 'utf8')).courses;
    expect(courses.map((c: { name: string }) => c.name)).toEqual(['למידת מכונה']);
    const items = (JSON.parse(await readFile(join(dir, DATA_FILES.items), 'utf8')) as ItemsFile).items;
    const hw4 = items.find((i) => i.title === 'תרגיל בית 4')!;
    expect(hw4.courseId).toBe(courses[0].id);
    expect(hw4.folder).toBe(`courses/${slug('למידת מכונה')}/${slug('תרגיל בית 4')}`);

    // The student mutes "algorithms" and asks for a reminder 2 days before HW4.
    await writeFile(
      join(dir, DATA_FILES.userState),
      JSON.stringify({ schemaVersion: 1, items: { [hw4.uid]: { leads: [2880] } }, courses: { 'אלגוריתמים': { muted: true } }, seen: {} }),
    );
    announce = true;
    const r = await runSync({
      dataDir: dir,
      config: cfg,
      env,
      now: new Date('2026-12-08T22:05:00Z'), // 2 days before HW4 (due 10.12 23:59 Israel time)
      fetchText: feeds,
      connectors: { 'moodle-api': fakeApi },
    });
    const titles = r.pending.map((m) => m.title);
    expect(titles).toContain('הגשה בעוד יומיים'); // the custom lead time
    expect(r.pending.some((m) => m.body.includes('השיעור בוטל'))).toBe(false); // muted course
    // An announcement in a course that is not muted does go out.
    expect(titles).toContain('הודעה · למידת מכונה');
    expect(titles.some((t) => t.startsWith('ציון חדש'))).toBe(false); // not new any more
  });
});
