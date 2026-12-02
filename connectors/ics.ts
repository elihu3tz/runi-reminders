// Calendar-feed connectors: the Yedion timetable and Moodle's calendar export.
import { expandEvents, parseIcs } from '../core/ics.ts';
import { toItems, type SourceKind } from '../core/classify.ts';
import type { Connector, ConnectorKind } from './types.ts';

const DAY = 86_400_000;

function icsConnector(kind: ConnectorKind, sourceKind: SourceKind): Connector {
  return {
    kind,
    sourceKind,
    missing(cfg, ctx) {
      if (!cfg.secret) return 'חסר שם ה-secret בהגדרות';
      if (!ctx.env[cfg.secret]) return `ה-secret ${cfg.secret} לא הוגדר ב-GitHub`;
      return null;
    },
    async pull(cfg, ctx) {
      const url = ctx.env[cfg.secret!]!.trim().replace(/^webcals?:\/\//i, 'https://').replace(/^https:\/\/[^/@]+@/i, 'https://');
      const text = await ctx.fetchText(url);
      if (!/BEGIN:VCALENDAR/i.test(text)) {
        throw new Error('התשובה אינה קובץ יומן (ICS). ייתכן שהקישור פג או שהוא דורש התחברות.');
      }
      const events = parseIcs(text);
      const from = new Date(ctx.now.getTime() - 7 * DAY);
      const to = new Date(ctx.now.getTime() + 180 * DAY);
      const seen = new Set<string>();
      const items = toItems(expandEvents(events, from, to), sourceKind)
        .map((i) => ({ ...i, uid: `${cfg.id}:${i.uid}` }))
        .filter((i) => (seen.has(i.uid) ? false : (seen.add(i.uid), true)));
      ctx.log(`${cfg.label}: ${events.length} אירועים בקובץ, ${items.length} פריטים בחלון`);
      return { items, updates: [] };
    },
  };
}

export const yedion = icsConnector('yedion', 'yedion');
export const moodleIcs = icsConnector('moodle-ics', 'moodle');
