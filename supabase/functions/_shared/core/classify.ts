import type { Occurrence } from './ics.ts';

export type SourceKind = 'moodle' | 'yedion' | 'other';
export type ItemKind = 'deadline' | 'exam' | 'class' | 'event';

/** A calendar entry after normalisation; this is what is stored and shown. */
export interface NormalizedItem {
  uid: string;
  kind: ItemKind;
  title: string;
  course?: string;
  location?: string;
  description?: string;
  url?: string;
  startsAt: string; // ISO, UTC
  endsAt?: string;
  allDay: boolean;
}

const EXAM_RE = /(מבחן|בחינה|\bexam\b|\bmidterm\b|\bfinal exam\b|מועד\s*[אבג](?:['׳"]|\s|$))/i;
const QUIZ_RE = /(בוחן|\bquiz\b)/i;
const DEADLINE_RE = /(הגשה|להגיש|\bdue\b|\bdeadline\b|\bsubmission\b)/i;
const MOODLE_OPENS_RE = /\s*(?:\bopens\b|נפתח|נפתחת|פתיחת)\s*$/i;
const MOODLE_SUFFIX_RE = /\s*(?:\bis due\b|\bcloses\b|\bdue\b|\bshould be completed\b|נסגר|נסגרת|תאריך הגשה|יש להגיש)\s*$/i;

export function classify(summary: string, sourceKind: SourceKind, allDay: boolean): { kind: ItemKind; title: string } {
  const title = summary.trim();
  if (sourceKind === 'moodle') {
    if (MOODLE_OPENS_RE.test(title)) return { kind: 'event', title };
    const clean = title.replace(MOODLE_SUFFIX_RE, '').trim() || title;
    return { kind: EXAM_RE.test(title) ? 'exam' : 'deadline', title: clean };
  }
  if (sourceKind === 'yedion') {
    if (EXAM_RE.test(title) || QUIZ_RE.test(title)) return { kind: 'exam', title };
    return { kind: allDay ? 'event' : 'class', title };
  }
  if (EXAM_RE.test(title)) return { kind: 'exam', title };
  if (DEADLINE_RE.test(title)) return { kind: 'deadline', title };
  return { kind: 'event', title };
}

export function toItems(occurrences: Occurrence[], sourceKind: SourceKind): NormalizedItem[] {
  return occurrences.map((o) => {
    const { kind, title } = classify(o.event.summary, sourceKind, o.event.allDay);
    return {
      uid: o.key,
      kind,
      title,
      course: o.event.categories[0],
      location: o.event.location,
      description: o.event.description?.slice(0, 2000),
      url: o.event.url,
      startsAt: o.start.toISOString(),
      endsAt: o.end && o.end.getTime() !== o.start.getTime() ? o.end.toISOString() : undefined,
      allDay: o.event.allDay,
    };
  });
}
