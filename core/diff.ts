import type { ItemKind, NormalizedItem } from './classify.ts';

export type ChangeType = 'added' | 'time_changed' | 'location_changed' | 'removed';

export interface Change {
  uid: string;
  type: ChangeType;
  kind: ItemKind;
  title: string;
  course?: string;
  before?: { startsAt: string; location?: string };
  after?: { startsAt: string; location?: string };
}

export interface DiffOptions {
  horizonDays?: number;
  /** Kinds for which a newly appearing item is worth a notification. */
  notifyAddedKinds?: ItemKind[];
}

const norm = (s?: string) => (s ?? '').replace(/\s+/g, ' ').trim();

/**
 * Compares the previous and the new contents of one source and returns the
 * changes worth telling the student about: only future items inside the horizon.
 * An empty new feed is treated as a fetch problem, not as "everything was cancelled".
 */
export function diffItems(prev: NormalizedItem[], next: NormalizedItem[], now: Date, opts: DiffOptions = {}): Change[] {
  if (next.length === 0 && prev.length > 0) return [];
  const horizon = now.getTime() + (opts.horizonDays ?? 60) * 86_400_000;
  const addedKinds = opts.notifyAddedKinds ?? ['deadline', 'exam'];
  const inHorizon = (i: NormalizedItem) => {
    const t = Date.parse(i.startsAt);
    return t > now.getTime() && t <= horizon;
  };
  const snap = (i: NormalizedItem) => ({ startsAt: i.startsAt, location: i.location });
  const base = (i: NormalizedItem) => ({ uid: i.uid, kind: i.kind, title: i.title, course: i.course });

  const prevMap = new Map(prev.map((i) => [i.uid, i]));
  const nextUids = new Set(next.map((i) => i.uid));
  const changes: Change[] = [];

  for (const n of next) {
    const p = prevMap.get(n.uid);
    if (!p) {
      if (inHorizon(n) && addedKinds.includes(n.kind)) changes.push({ ...base(n), type: 'added', after: snap(n) });
      continue;
    }
    const moved = Math.abs(Date.parse(n.startsAt) - Date.parse(p.startsAt)) > 60_000;
    if (moved && (inHorizon(n) || inHorizon(p))) {
      changes.push({ ...base(n), type: 'time_changed', before: snap(p), after: snap(n) });
    } else if (!moved && norm(n.location) !== norm(p.location) && norm(p.location) && inHorizon(n)) {
      changes.push({ ...base(n), type: 'location_changed', before: snap(p), after: snap(n) });
    }
  }
  for (const p of prev) {
    if (!nextUids.has(p.uid) && inHorizon(p)) changes.push({ ...base(p), type: 'removed', before: snap(p) });
  }
  return changes;
}
