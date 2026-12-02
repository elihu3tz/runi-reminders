// Connectors that are designed but not built yet. They report themselves as
// skipped so the pipeline, config and summary already know about them.
import type { Connector, ConnectorKind } from './types.ts';
import type { SourceKind } from '../core/classify.ts';

function planned(kind: ConnectorKind, sourceKind: SourceKind, plan: string): Connector {
  return {
    kind,
    sourceKind,
    missing: () => `עוד לא מומש (${plan})`,
    pull: async () => ({ items: [], updates: [] }),
  };
}

/**
 * Moodle Web Services with a personal token (the official Moodle app's API).
 * Planned calls: core_webservice_get_site_info, core_enrol_get_users_courses,
 * mod_assign_get_assignments + mod_assign_get_submission_status (submitted?),
 * gradereport_user_get_grade_items (grades), mod_forum_get_forum_discussions (announcements),
 * core_course_get_contents (new files, downloaded into the homework folder).
 */
export const moodleApi = planned('moodle-api', 'moodle', 'שלב 1: טוקן Moodle');

/**
 * Piazza's unofficial internal API (as used by the piazza-api Python client):
 * user.login, network.get_my_feed, content.get. Read only, at most every 30 minutes.
 */
export const piazza = planned('piazza', 'other', 'שלב 3');
