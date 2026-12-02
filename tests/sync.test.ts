import { describe, expect, it } from 'vitest';
import { mkdtemp, readFile, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runSync, routeFor, type SyncConfig } from '../sync/sync.ts';
import { DEFAULT_SETTINGS } from '../core/reminders.ts';
import { slug } from '../sync/channels.ts';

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
    expect(await readdir(dir)).toEqual(['data']); // no homework folders on a failed run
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
