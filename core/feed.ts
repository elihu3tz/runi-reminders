import type { NormalizedItem } from './classify.ts';
import { KIND_LABEL } from './format.ts';

function escapeText(s: string): string {
  return s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
}

/** Folds a content line at 75 octets without splitting a UTF-8 character. */
export function foldLine(line: string): string {
  const enc = new TextEncoder();
  const out: string[] = [];
  let cur = '';
  let bytes = 0;
  for (const ch of line) {
    const b = enc.encode(ch).length;
    const limit = out.length ? 74 : 75; // continuation lines start with a space
    if (bytes + b > limit) {
      out.push(cur);
      cur = '';
      bytes = 0;
    }
    cur += ch;
    bytes += b;
  }
  out.push(cur);
  return out.join('\r\n ');
}

const utc = (iso: string) => iso.replace(/[-:]/g, '').replace(/\.\d{3}/, '');
const dateOnly = (iso: string, tz: string) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso)).replace(/-/g, '');

/** Builds an iCalendar feed that Outlook, Google Calendar and the iPhone calendar can subscribe to. */
export function buildIcs(items: NormalizedItem[], opts: { name: string; tz: string; now?: Date }): string {
  const stamp = utc((opts.now ?? new Date()).toISOString());
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//runi-reminders//HE',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    `X-WR-CALNAME:${escapeText(opts.name)}`,
    `X-WR-TIMEZONE:${opts.tz}`,
    'REFRESH-INTERVAL;VALUE=DURATION:PT1H',
    'X-PUBLISHED-TTL:PT1H',
  ];
  for (const i of items) {
    const prefix = i.kind === 'class' ? '' : `[${KIND_LABEL[i.kind]}] `;
    lines.push('BEGIN:VEVENT', `UID:${escapeText(i.uid)}@runi-reminders`, `DTSTAMP:${stamp}`);
    if (i.allDay) {
      const d = dateOnly(i.startsAt, opts.tz);
      lines.push(`DTSTART;VALUE=DATE:${d}`);
    } else {
      lines.push(`DTSTART:${utc(i.startsAt)}`, `DTEND:${utc(i.endsAt ?? i.startsAt)}`);
    }
    lines.push(`SUMMARY:${escapeText(prefix + i.title)}`);
    if (i.location) lines.push(`LOCATION:${escapeText(i.location)}`);
    const desc = [i.course, i.description].filter(Boolean).join('\n');
    if (desc) lines.push(`DESCRIPTION:${escapeText(desc)}`);
    if (i.course) lines.push(`CATEGORIES:${escapeText(i.course)}`);
    if (i.url) lines.push(`URL:${i.url}`);
    lines.push('END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return lines.map(foldLine).join('\r\n') + '\r\n';
}
