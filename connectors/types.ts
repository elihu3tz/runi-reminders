// The contract every source implements. A connector only reads from its source
// and turns what it finds into items (things with a time) and updates (news).
// It never writes anywhere: storing, diffing and routing happen in sync/.
import type { NormalizedItem, SourceKind } from '../core/classify.ts';

export type ConnectorKind = 'yedion' | 'moodle-ics' | 'moodle-api' | 'piazza';

/** One entry of config/sources.yml. Secrets are never here, only the name of the env var that holds them. */
export interface SourceConfig {
  id: string;
  kind: ConnectorKind;
  label: string;
  /** Name of the environment variable (a GitHub Secret) holding the URL or token. */
  secret?: string;
  enabled?: boolean;
}

/** News that has no due time: a grade, an announcement, a Piazza post, a new file. */
export interface Update {
  uid: string;
  type: 'grade' | 'announcement' | 'post' | 'file';
  title: string;
  course?: string;
  body?: string;
  url?: string;
  at: string; // ISO
  /** Piazza: posted by course staff. */
  fromStaff?: boolean;
}

export interface ConnectorResult {
  items: NormalizedItem[];
  updates: Update[];
}

export interface ConnectorContext {
  now: Date;
  env: Record<string, string | undefined>;
  /** Fetches text; errors never include the URL, so secrets stay out of logs. */
  fetchText(url: string): Promise<string>;
  log(message: string): void;
}

export interface Connector {
  kind: ConnectorKind;
  /** Which core classification rules apply to this source's items. */
  sourceKind: SourceKind;
  /** Null when the source can run, otherwise the reason it is skipped (shown in the summary). */
  missing(cfg: SourceConfig, ctx: ConnectorContext): string | null;
  pull(cfg: SourceConfig, ctx: ConnectorContext): Promise<ConnectorResult>;
}
