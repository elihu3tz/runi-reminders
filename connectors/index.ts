import type { Connector, ConnectorKind } from './types.ts';
import { moodleIcs, yedion } from './ics.ts';
import { moodleApi, piazza } from './planned.ts';

export const CONNECTORS: Record<ConnectorKind, Connector> = {
  yedion,
  'moodle-ics': moodleIcs,
  'moodle-api': moodleApi,
  piazza,
};

export type * from './types.ts';
