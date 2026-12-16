import type { AgentActivity } from '../../src/lib/types';

/**
 * Formats activity as the text people paste into GitAll: a header, then one
 * `<agent> <date> <sessions> <prompts>` line per day. Plain text, so they can
 * see exactly what they are sharing.
 *
 * It goes through the clipboard rather than a link because analytics scripts
 * on the site record the full page address, including the part after `#`.
 *
 * `parseAgentActivityText` in `src/lib/agent-activity.ts` reads this back.
 */
export function formatActivity(activity: AgentActivity[]): string {
  const lines = activity.flatMap(({ source, days }) =>
    days.map(
      ({ date, sessions, messages }) =>
        `${source} ${date} ${sessions} ${messages}`,
    ),
  );
  return ['gitall-activity v1', ...lines, ''].join('\n');
}
