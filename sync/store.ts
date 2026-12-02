// Files in the data branch (contract: core/schema.ts). A file is only rewritten
// when its content changes, so a sync with nothing new makes no commit.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { DATA_FILES } from '../core/schema.ts';

export type {
  Course,
  Item as StoredItem,
  PushSubscriptionRecord,
  SourceStatus,
  StoredChange,
  Update,
  UserState,
} from '../core/schema.ts';

export const PATHS = DATA_FILES;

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
