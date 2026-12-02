// Files in the data branch. Everything is plain JSON so the app, the widget and
// Colab can read it straight from GitHub. A file is only rewritten when its
// content changes, so a sync with nothing new makes no commit.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { NormalizedItem } from '../core/classify.ts';
import type { Change } from '../core/diff.ts';

export interface StoredItem extends NormalizedItem {
  sourceId: string;
}

export interface SourceStatus {
  id: string;
  label: string;
  kind: string;
  status: 'ok' | 'skipped' | 'error';
  message?: string;
  items: number;
  /** Last time this source's content changed (not every run, to avoid empty commits). */
  changedAt?: string;
}

export interface StoredChange extends Change {
  id: string;
  sourceId: string;
  createdAt: string;
}

/** Written by the app: things only the student knows. */
export type UserState = Record<string, { done?: boolean; snoozedUntil?: string | null }>;

export interface PushSubscriptionRecord {
  endpoint: string;
  keys: { p256dh: string; auth: string };
  device?: string;
}

export const PATHS = {
  items: 'data/items.json',
  sources: 'data/sources.json',
  changes: 'data/changes.json',
  userState: 'data/user-state.json',
  sent: 'data/sent.json',
  subscriptions: 'data/push-subscriptions.json',
} as const;

export class DataStore {
  readonly root: string;
  constructor(root: string) {
    this.root = root;
  }

  async read<T>(rel: string, fallback: T): Promise<T> {
    try {
      return JSON.parse(await readFile(join(this.root, rel), 'utf8')) as T;
    } catch {
      return fallback;
    }
  }

  /** Returns true when the file changed. */
  async write(rel: string, value: unknown): Promise<boolean> {
    return this.writeText(rel, JSON.stringify(value, null, 2) + '\n');
  }

  async writeText(rel: string, text: string, { overwrite = true } = {}): Promise<boolean> {
    const path = join(this.root, rel);
    let current: string | null = null;
    try {
      current = await readFile(path, 'utf8');
    } catch {
      /* new file */
    }
    if (current !== null && (!overwrite || current === text)) return false;
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, text);
    return true;
  }
}
